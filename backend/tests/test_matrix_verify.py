"""Checking a colour-matrix label (NH-C1) photo: the engine's matrix path and the scan answer."""
import os
from unittest import mock

import cv2
import numpy as np
import pytest

import app as app_module
import cdp_engine
import codes
import matrix_keys
import matrix_label
import scan_result


def _run(world, db, quantity=1):
    brand = world.brand()
    cfg = world.artwork(brand)
    staff = world.account("godmode")
    job = world.job(staff, cfg, brand_id=brand, quantity=quantity, label_format="NH-C1").json()
    rows = list(db.patterns.find({"print_job_id": job["id"]}))
    for row in rows:
        db.patterns.update_one({"id": row["id"]}, {"$set": {"status": codes.PRINTED_OK}})
    return [db.patterns.find_one({"id": r["id"]}) for r in rows]


def _label_photo(row, tmp_path, name="photo.png", grey=False, angle=12.0, drawn=None):
    """A photo of the label. `drawn` changes the pattern before it is printed; the grids stay as issued."""
    label_id = codes.seed_of(row)
    m1, m2 = matrix_keys.grids(label_id, row["matrix_key_version"])
    pattern_rgb, _ = cdp_engine.regenerate_reference(
        matrix_keys.pattern_seed(label_id, row["matrix_key_version"]),
        block_size=int(row.get("block_size", cdp_engine.BLOCK_SIZE)),
        pattern_size=int(row["pattern_size"]) if row.get("pattern_size") else None)
    if drawn is not None:
        pattern_rgb = drawn(pattern_rgb)
    img = cv2.cvtColor(matrix_label.render_auth_block(m1, m2, pattern_rgb, margin_px=80), cv2.COLOR_RGB2BGR)
    h = img.shape[0]
    rot = cv2.getRotationMatrix2D((h / 2, h / 2), angle, 1.4)
    rot[:, 2] += 0.2 * h
    photo = cv2.warpAffine(img, rot, (int(1.4 * h), int(1.4 * h)), flags=cv2.INTER_CUBIC, borderValue=(240, 240, 240))
    if grey:
        photo = cv2.cvtColor(cv2.cvtColor(photo, cv2.COLOR_BGR2GRAY), cv2.COLOR_GRAY2BGR)
    path = str(tmp_path / name)
    cv2.imwrite(path, photo)
    return path


# ── Engine ───────────────────────────────────────────────────────────────────

def test_a_colour_matrix_photo_is_checked_by_its_grids(world, db, tmp_path):
    row = _run(world, db)[0]
    result = cdp_engine.verify_pattern(_label_photo(row, tmp_path), uploads_dir=str(tmp_path))
    assert result["label_format"] == "NH-C1" and result["align_method"] == "matrix_corners"
    assert result["seed_recovered"] == codes.seed_of(row)
    assert result["matrix"]["status"] == "ok" and result["matrix"]["key_version"] == 1
    assert result["matrix"]["points"] and all(len(p) == 4 for p in result["matrix"]["points"])
    assert result["verdict"] == "AUTHENTIC", result["scores"]
    assert os.path.exists(tmp_path / result["aligned_filename"])


def test_a_black_and_white_copy_stops_at_the_grids(world, db, tmp_path):
    row = _run(world, db)[0]
    result = cdp_engine.verify_pattern(_label_photo(row, tmp_path, grey=True), uploads_dir=str(tmp_path))
    assert result["matrix"]["status"] == "colour_missing"
    assert result["seed_recovered"] is None and result["verdict"] != "AUTHENTIC"


def test_an_undecodable_photo_still_says_which_cells_it_read(world, db, tmp_path, monkeypatch):
    import matrix_code
    row, other = _run(world, db, quantity=2)

    def too_many_wrong(*_args, **_kwargs):
        raise matrix_code.MatrixReadError("uncorrectable", "too many wrong bytes")
    monkeypatch.setattr(matrix_code, "decode_grids", too_many_wrong)
    result = cdp_engine.verify_pattern(_label_photo(row, tmp_path), uploads_dir=str(tmp_path))
    assert result["matrix"]["status"] == "uncorrectable" and "read_cells" not in result["matrix"]
    shows = lambda label: matrix_keys.shows_label(result["read_cells"], codes.seed_of(label), label["matrix_key_version"])
    assert shows(row) is True and shows(other) is False


def test_grids_that_do_not_match_the_stored_seed_name_no_code(world, db, tmp_path):
    row = _run(world, db)[0]
    db.patterns.update_one({"id": row["id"]}, {"$set": {"matrix_seed_hash": "not-this-one"}})
    result = cdp_engine.verify_pattern(_label_photo(row, tmp_path), uploads_dir=str(tmp_path))
    assert result["matrix"]["status"] == "seed_mismatch" and result["seed_recovered"] is None


def test_grids_made_under_another_key_are_refused(world, db, tmp_path, monkeypatch):
    row = _run(world, db)[0]
    path = _label_photo(row, tmp_path)
    monkeypatch.setattr(cdp_engine, "MATRIX_KEY_LOOKUP", lambda version: bytes(32))
    result = cdp_engine.verify_pattern(path, uploads_dir=str(tmp_path))
    assert result["matrix"]["status"] == "bad_tag" and result["seed_recovered"] is None


def _no_classic_sweep(*_args, **_kwargs):
    raise AssertionError("a colour-matrix photo must never reach the classic Data Matrix sweep")


def test_unreadable_colour_grids_ask_for_a_retake_without_the_classic_sweep(world, db, tmp_path, monkeypatch):
    import matrix_reader
    row = _run(world, db)[0]
    monkeypatch.setattr(matrix_reader, "BORDER_PASS", 1.01)          # the border never passes
    monkeypatch.setattr(cdp_engine, "extract_seed_from_image", _no_classic_sweep)
    result = cdp_engine.verify_pattern(_label_photo(row, tmp_path), uploads_dir=str(tmp_path))
    assert result["retake_requested"] is True and result["matrix"]["status"] == "grids_unreadable"
    assert result["seed_recovered"] is None


def test_a_misread_of_weak_colour_is_a_retake_not_unregistered(world, db, tmp_path, monkeypatch):
    import matrix_code
    import matrix_reader
    row = _run(world, db)[0]
    path = _label_photo(row, tmp_path)

    def bad_tag(*_args, **_kwargs):
        raise matrix_code.MatrixReadError("bad_tag")
    monkeypatch.setattr(matrix_code, "decode_grids", bad_tag)
    strong = cdp_engine.verify_pattern(path, uploads_dir=str(tmp_path))
    assert strong["matrix"]["status"] == "bad_tag" and not strong["retake_requested"]
    monkeypatch.setattr(matrix_reader, "LOW_CHROMA_SEPARATION", 10.0)   # every colour counts as weak
    weak = cdp_engine.verify_pattern(path, uploads_dir=str(tmp_path))
    assert weak["retake_requested"] is True and weak["seed_recovered"] is None


def test_the_classic_sweeps_stop_at_their_time_budget(monkeypatch):
    calls = []
    monkeypatch.setattr(cdp_engine.zxingcpp, "read_barcodes", lambda *a, **k: calls.append("zxing") or [])
    monkeypatch.setattr(cdp_engine, "_decode_dm_corners_pylibdmtx",
                        lambda *a, **k: calls.append(("dmtx", k.get("timeout_ms"))) or [])
    img = np.full((300, 300, 3), 235, np.uint8)
    monkeypatch.setattr(cdp_engine, "DM_SWEEP_BUDGET_S", 0.0)
    monkeypatch.setattr(cdp_engine, "PYLIBDMTX_BUDGET_S", 0.0)
    assert cdp_engine.decode_dm_zxing(img) == ([], False)
    assert cdp_engine._pylibdmtx_sweep(img) == ([], False)
    assert calls == []
    monkeypatch.setattr(cdp_engine, "PYLIBDMTX_BUDGET_S", 30.0)
    cdp_engine._pylibdmtx_sweep(img)
    timeouts = [t for name, t in (c for c in calls if isinstance(c, tuple))]
    assert len(timeouts) == 4 and all(0 < t <= 30_000 for t in timeouts)


def test_a_sharp_colour_photo_is_judged_sharp_by_its_own_pattern(world, db, tmp_path):
    row = _run(world, db)[0]
    result = cdp_engine.verify_pattern(_label_photo(row, tmp_path), uploads_dir=str(tmp_path))
    quality = result["capture_quality"]
    assert not quality["is_blurry"] and not result["retake_requested"]
    assert quality["pattern_fit"] >= cdp_engine.MIN_PATTERN_FIT
    assert quality["pattern_blur_blocks"] <= cdp_engine.MAX_PATTERN_BLUR_BLOCKS
    assert result["matrix"]["pattern_blur_blocks"] == quality["pattern_blur_blocks"]


def test_an_out_of_focus_colour_photo_is_a_retake_never_a_score(world, db, tmp_path):
    row = _run(world, db)[0]
    path = _label_photo(row, tmp_path)
    img = cv2.imread(path)
    # Out of focus: the grids still read (large cells), the fine pattern is gone. Sigma 14 px is about
    # 0.6 pattern blocks here, like the soft photos of 2026-12-22 (0.575-0.975); a slightly soft
    # photo (sigma 9, about 0.375 blocks) is scored, as real originals at that blur scored 0.82-0.92.
    cv2.imwrite(path, cv2.GaussianBlur(img, (0, 0), 14))
    result = cdp_engine.verify_pattern(path, uploads_dir=str(tmp_path))
    assert result["matrix"]["status"] == "ok"
    assert result["capture_quality"]["is_blurry"] is True
    assert result["retake_requested"] is True and "is_blurry" in result["retake_reasons"]


@pytest.mark.parametrize("native", [220, 400])
def test_the_pattern_blur_fit_measures_blur_in_blocks_whatever_the_size(native):
    _, ref = cdp_engine.regenerate_reference(424242, block_size=16, pattern_size=512)
    # A sharp photo of the pattern `native` px wide, rectified up to 512 as the engine does.
    small = cv2.resize(ref, (native, native), interpolation=cv2.INTER_AREA)
    sharp = cv2.resize(small, (512, 512), interpolation=cv2.INTER_LINEAR)
    fit = cdp_engine.pattern_blur_fit(sharp, ref, 16)
    assert not fit["pattern_unclear"] and fit["pattern_fit"] > 0.8
    # The same photo, blurred by half a block: a retake.
    blurred = cv2.GaussianBlur(sharp, (0, 0), 8)
    soft = cdp_engine.pattern_blur_fit(blurred, ref, 16)
    assert soft["pattern_unclear"] and 0.4 <= soft["pattern_blur_blocks"] <= 0.7


def _printed(ref, paper=235.0, ink=40.0):
    """The reference as a phone sees a print of it: paper is not pure white, ink is not pure black."""
    return (ink + (paper - ink) * ref.astype(np.float32) / 255.0).astype(np.float32), paper


def test_the_tone_measure_reads_a_faithful_print_as_its_reference():
    _, ref = cdp_engine.regenerate_reference(424242, block_size=16, pattern_size=512)
    photo, paper = _printed(cv2.GaussianBlur(ref, (0, 0), 2))
    tone = cdp_engine.tone_transfer(photo, ref, paper)
    assert 1 >= tone["tone_dark"] > tone["tone_mid"] > tone["tone_light"] >= 0
    # Brightness and exposure change the photo and its paper alike: the measure stays put.
    lit = cdp_engine.tone_transfer(photo * 0.8 + 20, ref, paper * 0.8 + 20)
    assert abs(lit["tone_mid"] - tone["tone_mid"]) < 0.01


def test_a_copy_that_drops_the_pale_texture_reads_lighter_in_the_middle_tones():
    _, ref = cdp_engine.regenerate_reference(424242, block_size=16, pattern_size=512)
    photo, paper = _printed(cv2.GaussianBlur(ref, (0, 0), 2))
    # An office copier's background removal: everything paler than a mid grey goes to paper white.
    level = np.percentile(photo, 45)
    copy = np.where(photo > level, paper, photo).astype(np.float32)
    original = cdp_engine.tone_transfer(photo, ref, paper)
    copied = cdp_engine.tone_transfer(cv2.GaussianBlur(copy, (0, 0), 1), ref, paper)
    assert copied["tone_mid"] < original["tone_mid"] - 0.1
    # The overall score is blind to the same change, which is why this measure is kept.
    assert cdp_engine.test_prng_correlation(copy.astype(np.uint8), ref, 16)[0] > 0.9


def test_the_whole_tone_curve_runs_from_bars_to_paper_and_stays_put_under_exposure():
    _, ref = cdp_engine.regenerate_reference(424242, block_size=16, pattern_size=512)
    photo, paper = _printed(cv2.GaussianBlur(ref, (0, 0), 2))
    tone = cdp_engine.tone_transfer(photo, ref, paper)
    curve = [tone[f"tc_{k}"] for k in range(8)]
    assert curve[0] == 1.0 and all(a >= b for a, b in zip(curve, curve[1:])) and curve[-1] >= 0
    # The named bins are the same numbers as before.
    assert (tone["tc_3"], tone["tc_5"], tone["tc_7"]) == (tone["tone_dark"], tone["tone_mid"], tone["tone_light"])
    assert 0 <= tone["tc_shape_2"] < tone["tc_shape_4"] < tone["tc_shape_6"] <= 1
    assert all(0 <= tone[f"tc_iqr_{k}"] < 1 for k in range(8)) and tone["tc_n"] > 1000
    lit = cdp_engine.tone_transfer(photo * 0.8 + 20, ref, paper * 0.8 + 20)
    assert all(abs(lit[f"tc_{k}"] - tone[f"tc_{k}"]) < 0.01 for k in range(8))
    # The shape needs no paper white: a wrong one leaves it where it was.
    off = cdp_engine.tone_transfer(photo, ref, paper - 30)
    assert all(abs(off[f"tc_shape_{k}"] - tone[f"tc_shape_{k}"]) < 1e-6 for k in (2, 4, 6))


def test_a_copy_that_drops_the_pale_texture_reads_lower_in_the_middle_of_the_curve():
    _, ref = cdp_engine.regenerate_reference(424242, block_size=16, pattern_size=512)
    photo, paper = _printed(cv2.GaussianBlur(ref, (0, 0), 2))
    level = np.percentile(photo, 45)
    copy = np.where(photo > level, paper, photo).astype(np.float32)
    original = cdp_engine.tone_transfer(photo, ref, paper)
    copied = cdp_engine.tone_transfer(cv2.GaussianBlur(copy, (0, 0), 1), ref, paper)
    assert copied["tc_4"] < original["tc_4"] - 0.1


def test_the_tone_curve_is_kept_on_the_scan_record_and_changes_no_answer(world, db, tmp_path):
    import scan_decision
    row = _run(world, db)[0]
    result = cdp_engine.verify_pattern(_label_photo(row, tmp_path), uploads_dir=str(tmp_path))
    m = result["matrix"]
    keys = [f"tc_{k}" for k in range(8)] + [f"tc_iqr_{k}" for k in range(8)] + \
        [f"tc_shape_{k}" for k in (2, 4, 6)] + ["tc_n"]
    measures = scan_decision.measures_of(result)
    for key in keys:
        assert isinstance(m.get(key), (int, float)), key
        assert measures[key] == scan_decision._round(m[key]), key
    assert result["verdict"] == "AUTHENTIC"
    assert scan_decision.assess(result).kind == "pass"


def test_the_tone_measure_is_kept_on_the_scan_record(world, db, tmp_path):
    import scan_decision
    row = _run(world, db)[0]
    result = cdp_engine.verify_pattern(_label_photo(row, tmp_path), uploads_dir=str(tmp_path))
    for key in ("tone_dark", "tone_mid", "tone_light", "tone_paper", "tone_bar"):
        assert isinstance(result["matrix"][key], float), key
    measures = scan_decision.measures_of(result)
    assert measures["tone_mid"] == result["matrix"]["tone_mid"]
    assert result["verdict"] == "AUTHENTIC"                       # recorded only: the answer is unchanged
    # The same measure against the paper white found beside the grids (the label's own white, 255;
    # the desk round it in this photo is 240).
    assert abs(result["matrix"]["tone_paper_grid"] - 255) < 6
    assert abs(measures["tone_light_grid"] - measures["tone_light"]) < 0.1


def test_print_measures_are_kept_on_the_scan_record_and_change_no_answer(world, db, tmp_path):
    import scan_decision
    row = _run(world, db)[0]
    result = cdp_engine.verify_pattern(_label_photo(row, tmp_path), uploads_dir=str(tmp_path))
    m = result["matrix"]
    for key in ("pm_red_L", "pm_red_C", "pm_red_S", "pm_red_dE", "pm_green_C", "pm_blue_C", "pm_edge_border",
                "pm_edge_cell", "pm_edge_ratio", "pm_bleed", "pm_tone_shadow", "pm_tone_highlight", "pm_tone_contrast"):
        assert isinstance(m.get(key), float), key
    measures = scan_decision.measures_of(result)
    assert all(measures[k] == m[k] for k in m if k.startswith("pm_"))
    assert result["verdict"] == "AUTHENTIC" and m["status"] == "ok"           # observation only


def test_the_signs_of_a_copy_are_measured_even_when_the_label_cannot_be_decoded(world, db, tmp_path):
    """A colour copy often reads too badly to name its label: its print is measured all the same."""
    import scan_decision
    path = _label_photo(_run(world, db)[0], tmp_path)
    signs = ("pm_copy_tint", "pm_copy_red", "pm_copy_green")
    good = cdp_engine.verify_pattern(path, uploads_dir=str(tmp_path))["matrix"]
    assert good["status"] == "ok" and all(isinstance(good[k], float) for k in signs)

    img = cv2.imread(path).astype(np.float32)
    grey = img @ np.array([0.114, 0.587, 0.299], np.float32)
    washed = grey[..., None] + 0.16 * (img - grey[..., None])                  # most of the colour gone
    rng = np.random.default_rng(3)                                             # and what is left is blotchy
    h, w = grey.shape
    blotches = cv2.resize(rng.normal(0, 16, (h // 24, w // 24, 3)).astype(np.float32), (w, h), interpolation=cv2.INTER_NEAREST)
    washed += blotches * (grey < 200)[..., None]
    copy = str(tmp_path / "washed.png")
    cv2.imwrite(copy, np.clip(washed, 0, 255).astype(np.uint8))
    result = cdp_engine.verify_pattern(copy, uploads_dir=str(tmp_path))
    m = result["matrix"]
    assert m["status"] != "ok" and all(isinstance(m[k], float) for k in signs), m
    assert m["pm_copy_red"] < good["pm_copy_red"] and m["pm_copy_green"] < good["pm_copy_green"]
    assert scan_decision.measures_of(result)["pm_copy_red"] == m["pm_copy_red"]


def _measure_photo(img):
    """The grid measures of a photo of a rendered label, through the reader's own homography."""
    import matrix_reader
    import print_measures
    read = matrix_reader.read_grids(img)
    import matrix_code
    import matrix_keys
    dec = matrix_code.decode_grids(read.m1, read.m2, matrix_keys.key, read.weak)
    return print_measures.grid_measures(img, read.homography, dec.m1, dec.m2)


def test_camera_blur_widens_border_and_cell_edges_alike(world, db, tmp_path):
    row = _run(world, db)[0]
    sharp = cv2.imread(_label_photo(row, tmp_path, angle=4.0))
    soft = cv2.GaussianBlur(sharp, (0, 0), 3)
    a, b = _measure_photo(sharp), _measure_photo(soft)
    assert b["pm_edge_border"] > a["pm_edge_border"] and b["pm_edge_cell"] > a["pm_edge_cell"]
    assert abs(b["pm_edge_ratio"] - a["pm_edge_ratio"]) < 0.35 * a["pm_edge_ratio"]


def test_colour_misregistration_widens_colour_edges_more_than_the_black_border(world, db, tmp_path):
    """A copier lays cyan, magenta and yellow down separately; when they slip, colour edges widen
    while the black border (one ink) does not."""
    row = _run(world, db)[0]
    img = cv2.imread(_label_photo(row, tmp_path, angle=4.0))
    shifted = img.copy()
    shifted[..., 2] = np.roll(img[..., 2], 6, axis=1)          # one colour ink slips 6 px (about 0.15 module)
    shifted[..., 0] = np.roll(img[..., 0], -6, axis=0)
    # The border is black ink only and the paper has no ink: neither slips.
    keep = (img.max(axis=2) < 60) | (img.min(axis=2) > 200)
    shifted[keep] = img[keep]
    a, b = _measure_photo(img), _measure_photo(shifted)
    assert abs(b["pm_edge_border"] - a["pm_edge_border"]) < 0.02
    assert b["pm_edge_ratio"] > a["pm_edge_ratio"] * 1.3, (a, b)


def test_washed_red_shows_in_the_per_colour_measures(world, db, tmp_path):
    row = _run(world, db)[0]
    img = cv2.imread(_label_photo(row, tmp_path, angle=4.0))
    hsv = cv2.cvtColor(img, cv2.COLOR_BGR2HSV)
    red = ((hsv[..., 0] < 10) | (hsv[..., 0] > 170)) & (hsv[..., 1] > 120)
    washed = img.astype(np.float32)
    grey = washed.mean(axis=2, keepdims=True)
    washed[red] = (grey + 0.55 * (washed - grey))[red]
    a, b = _measure_photo(img), _measure_photo(np.clip(washed, 0, 255).astype(np.uint8))
    assert b["pm_red_C"] < a["pm_red_C"] - 5 and b["pm_red_S"] < a["pm_red_S"]
    assert abs(b["pm_green_C"] - a["pm_green_C"]) < 3                       # the other inks untouched
    # The distances between the reference colours say the same: red moves in, green and blue stay apart.
    import matrix_reader
    before, after = (matrix_reader.read_grids(i).stats for i in (img, np.clip(washed, 0, 255).astype(np.uint8)))
    assert after["sep_rg"] < 0.8 * before["sep_rg"] and after["sep_rb"] < 0.8 * before["sep_rb"]
    assert abs(after["sep_gb"] - before["sep_gb"]) < 0.03


def test_the_three_colour_distances_are_kept_on_the_scan_record(world, db, tmp_path):
    import scan_decision
    row = _run(world, db)[0]
    result = cdp_engine.verify_pattern(_label_photo(row, tmp_path), uploads_dir=str(tmp_path))
    kept = scan_decision.measures_of(result)
    distances = [kept[k] for k in ("sep_rg", "sep_rb", "sep_gb")]
    assert kept["chroma_separation"] <= min(distances) + 0.001             # it is the smallest, over both grids


def test_dropped_highlights_lower_highlight_ink_but_not_shadow_ink():
    import print_measures
    _, ref = cdp_engine.regenerate_reference(424242, block_size=16, pattern_size=512)
    photo = (40 + (235 - 40) * cv2.GaussianBlur(ref, (0, 0), 2).astype(np.float32) / 255.0)
    level = np.percentile(photo, 55)
    copy = np.where(photo > level, 235.0, photo).astype(np.float32)          # pale tones go to paper
    a = print_measures.tone_distribution(photo, ref, 235.0, 40.0)
    b = print_measures.tone_distribution(copy, ref, 235.0, 40.0)
    assert b["pm_tone_highlight"] < a["pm_tone_highlight"] - 0.05
    assert abs(b["pm_tone_shadow"] - a["pm_tone_shadow"]) < 0.05


# The pattern's third layer: the tint the key gives every block (print_measures.key_tint).

def _greys(rgb):
    return np.repeat((rgb.astype(np.float32) @ np.array([0.299, 0.587, 0.114], np.float32))[..., None], 3, axis=2)


def _no_tint(rgb):
    """What a copier leaves of the pattern: every grey, none of the faint tints."""
    return _greys(rgb).round().astype(np.uint8)


def _others_tint(rgb):
    """As much tint as the design has, but each block carries another block's."""
    grey = _greys(rgb)
    tint = (rgb.astype(np.float32) - grey).reshape(32, 16, 32, 16, 3)
    order = np.random.default_rng(5).permutation(32)
    return np.clip(grey + tint[order][:, :, order[::-1]].reshape(512, 512, 3), 0, 255).round().astype(np.uint8)


@pytest.mark.parametrize("drawn", [_no_tint, _others_tint])
def test_a_pattern_without_its_keyed_tint_never_passes_though_it_scores_like_an_original(world, db, tmp_path, drawn):
    import scan_decision
    row = _run(world, db)[0]
    good = cdp_engine.verify_pattern(_label_photo(row, tmp_path), uploads_dir=str(tmp_path))
    assert good["matrix"]["pm_key_tint"] > 0.9
    assert scan_decision.assess(good).kind == "pass"

    copy = cdp_engine.verify_pattern(_label_photo(row, tmp_path, name="copy.png", drawn=drawn), uploads_dir=str(tmp_path))
    assert copy["verdict"] == "AUTHENTIC" and copy["scores"]["correlation"] > 0.9      # the grey layers are all there
    assert copy["matrix"]["pm_key_tint"] < 0.25
    attempt = scan_decision.assess(copy)
    assert (attempt.kind, attempt.reason) == ("label", scan_decision.PRINT_PALE)
    assert attempt.measures["pm_key_tint"] == copy["matrix"]["pm_key_tint"]            # kept on the scan record


def test_the_keyed_tint_is_a_match_and_not_an_amount_of_colour(world, db, tmp_path):
    """A phone that strengthens or weakens colour, or a dim or warm light, leaves it where it was; no amount of
    colour brings a lost tint back."""
    row = _run(world, db)[0]

    def measured(img, name):
        path = str(tmp_path / name)
        cv2.imwrite(path, np.clip(img, 0, 255).astype(np.uint8))
        return cdp_engine.verify_pattern(path, uploads_dir=str(tmp_path))["matrix"]["pm_key_tint"]

    original = cv2.imread(_label_photo(row, tmp_path)).astype(np.float32)
    copy = cv2.imread(_label_photo(row, tmp_path, name="copy.png", drawn=_no_tint)).astype(np.float32)
    for name, change in (("strong", lambda i: _greys(i) + 1.3 * (i - _greys(i))), ("pale", lambda i: _greys(i) + 0.7 * (i - _greys(i))),
                         ("dim", lambda i: 0.6 * i), ("warm", lambda i: i * np.array([0.8, 0.95, 1.0], np.float32))):
        assert measured(change(original), name + ".png") > 0.85, name
        if name == "strong":
            assert measured(change(copy), name + "-copy.png") < 0.25


def test_the_keyed_tint_is_not_measured_on_another_pattern_size_and_a_failure_stops_no_check(world, db, tmp_path, monkeypatch):
    import print_measures
    import scan_decision
    small = np.zeros((256, 256, 3), np.uint8)
    assert print_measures.key_tint(small, np.eye(3), small, small, 16) == {}
    path = _label_photo(_run(world, db)[0], tmp_path)
    monkeypatch.setattr(print_measures, "key_tint", mock.Mock(side_effect=ValueError("no")))
    result = cdp_engine.verify_pattern(path, uploads_dir=str(tmp_path))
    assert result["verdict"] == "AUTHENTIC" and "pm_key_tint" not in result["matrix"]
    assert scan_decision.assess(result).kind == "pass"


def test_the_scan_record_shows_which_cells_were_misread(world, db, tmp_path):
    import matrix_keys
    import scan_decision
    row = _run(world, db)[0]
    path = _label_photo(row, tmp_path)
    clean = cdp_engine.verify_pattern(path, uploads_dir=str(tmp_path))
    cells = clean["matrix"]["cells"]
    assert len(cells) == 192 and set(cells) <= {".", ":"}         # every cell right on a clean photo
    assert scan_decision.measures_of(clean)["cells"] == cells

    # Repaint the top grid's cell (row 2, column 5) in a colour it is not: that cell, and only that
    # one, is marked. The photo is the label turned 12 degrees, so find the cell through the read.
    import matrix_label
    import matrix_reader
    img = cv2.imread(path)
    read = matrix_reader.read_grids(img)
    issued = matrix_keys.grids(codes.seed_of(row), row["matrix_key_version"])[0][2][5]
    other = next(v for v in (-1, 0, 1) if v != issued)
    m = matrix_label.MODULE_PX
    x, y = (5 + 1) * m, (2 + 1) * m                                # in label pixels; +1 for the border
    corners = np.float32([[x, y], [x + m, y], [x + m, y + m], [x, y + m]]).reshape(-1, 1, 2)
    quad = cv2.perspectiveTransform(corners, read.homography).reshape(-1, 2)
    r, g, b = matrix_label.SRGB[matrix_label.INK[other]]
    cv2.fillConvexPoly(img, np.round(quad).astype(np.int32), (b, g, r))
    cv2.imwrite(path, img)
    marked = cdp_engine.verify_pattern(path, uploads_dir=str(tmp_path))["matrix"]["cells"]
    assert marked[2 * 16 + 5] == "x" and marked.count("x") == 1 and "?" not in marked


def test_a_photo_that_shows_no_pattern_is_unclear():
    _, ref = cdp_engine.regenerate_reference(424242, block_size=16, pattern_size=512)
    noise = np.random.default_rng(1).integers(0, 255, (512, 512), dtype=np.uint8)
    assert cdp_engine.pattern_blur_fit(noise, ref, 16)["pattern_unclear"] is True


def test_a_photo_without_colour_grids_goes_the_classic_way(tmp_path):
    path = str(tmp_path / "blank.png")
    cv2.imwrite(path, np.full((600, 600, 3), 235, np.uint8))
    result = cdp_engine.verify_pattern(path, uploads_dir=str(tmp_path))
    assert result["verdict"] == "UNABLE_TO_VERIFY" and "matrix" not in result


# ── Scan answer ──────────────────────────────────────────────────────────────

def _scan(world, result):
    with mock.patch.object(app_module, "verify_pattern", return_value=result), \
            mock.patch.object(app_module, "upload_to_cloudinary", return_value={"secure_url": "/x", "public_id": "x"}):
        return world.client.post("/api/verify", files={"captured": ("c.jpg", b"jpeg", "image/jpeg")})


def _engine(seed, verdict="AUTHENTIC", matrix=None, label_format="NH-C1"):
    return {"verdict": verdict, "confidence": 0.9, "scores": {"moire": .9, "color": .9, "correlation": .9, "gradient": .9},
            "weights": {}, "seed_recovered": seed, "aligned_filename": "a.png", "roi_filename": "r.png",
            "dm_diagnostic": {}, "label_format": label_format, "matrix": matrix}


POINTS = [[1, 0, 3, 2], [4, 2, 7, 5]]


def test_a_registered_colour_label_carries_its_3d_shape(world, db):
    row = _run(world, db)[0]
    answer = _scan(world, _engine(codes.seed_of(row), matrix={"status": "ok", "points": POINTS, "weak": 2}))
    assert answer.status_code == 200
    body = answer.json()
    assert body["state"] == "registered" and body["shape"] == POINTS
    stored = db.verifications.find_one({"id": body["id"]})
    assert stored["label_format"] == "NH-C1" and stored["matrix"] == {"status": "ok", "weak": 2}
    assert "matrix" not in body                                   # read details stay with staff


def test_no_shape_unless_registered(world, db):
    row = _run(world, db)[0]
    weak = _scan(world, _engine(codes.seed_of(row), verdict="SUSPICIOUS", matrix={"status": "ok", "points": POINTS}))
    assert weak.json()["state"] == "not_confirmed" and weak.json()["shape"] is None
    db.patterns.update_one({"id": row["id"]}, {"$set": {"status": codes.PENDING[0]}})
    pending = _scan(world, _engine(codes.seed_of(row), matrix={"status": "ok", "points": POINTS}))
    assert pending.json()["state"] == "not_active" and pending.json()["shape"] is None


def test_missing_colour_reads_as_not_confirmed_and_names_no_code(world, db):
    result = _engine(None, verdict="COUNTERFEIT", matrix={"status": "colour_missing"})
    result["aligned_filename"] = None
    body = _scan(world, result).json()
    assert body["state"] == scan_result.NOT_CONFIRMED and body["pattern_id"] is None and body["shape"] is None
    assert "genuine" not in str(body).lower()


@pytest.mark.parametrize("status", ["bad_tag", "unknown_key", "seed_mismatch", "format_mismatch"])
def test_grids_that_match_no_issued_label_read_as_not_registered(world, db, status):
    body = _scan(world, _engine(None, verdict="COUNTERFEIT", matrix={"status": status})).json()
    assert body["state"] == scan_result.NOT_REGISTERED and body["shape"] is None


def test_unreadable_grids_ask_for_a_retake(world, db):
    result = _engine(None, verdict="SUSPICIOUS", matrix={"status": "uncorrectable"})
    result.update(retake_requested=True, retake_reasons=["grid_unreadable"], aligned_filename=None)
    body = _scan(world, result).json()
    assert body == {"retake_requested": True, "retake_reasons": ["grid_unreadable"], "reason": "grids_unclear"}
    assert db.verifications.count_documents({}) == 0


def test_classic_labels_never_carry_a_shape(world, db):
    row = _run(world, db)[0]
    body = _scan(world, _engine(codes.seed_of(row), matrix=None, label_format="classic")).json()
    assert body["shape"] is None


def test_end_to_end_a_photo_of_a_colour_label(world, db, tmp_path):
    row = _run(world, db)[0]
    with open(_label_photo(row, tmp_path, angle=-25), "rb") as f:
        data = f.read()
    with mock.patch.object(app_module, "upload_to_cloudinary", return_value={"secure_url": "/x", "public_id": "x"}):
        answer = world.client.post("/api/verify", files={"captured": ("c.png", data, "image/png")})
    assert answer.status_code == 200, answer.text
    body = answer.json()
    assert body["state"] == "registered" and body["pattern_id"] == row["id"]
    assert body["shape"] and all(len(p) == 4 for p in body["shape"])


def test_end_to_end_a_copy_that_keeps_only_the_greys_is_never_registered(world, db, tmp_path):
    row = _run(world, db)[0]

    def scan(path, session):
        with open(path, "rb") as f, mock.patch.object(app_module, "upload_to_cloudinary", return_value={"secure_url": "/x", "public_id": "x"}):
            return world.client.post("/api/verify", data={"session_id": session}, files={"captured": ("c.png", f.read(), "image/png")}).json()

    first = scan(_label_photo(row, tmp_path, name="copy1.png", drawn=_no_tint), "tint-scan-1")
    assert (first["retake_requested"], first["reason"], first["try"]) == (True, "print_pale", 1)
    second = scan(_label_photo(row, tmp_path, name="copy2.png", drawn=_no_tint, angle=-20), "tint-scan-1")
    assert (second["state"], second["reason"], second["shape"]) == ("not_confirmed", "print_pale", None)
    assert "pm_key_tint" not in str(first) + str(second)                              # the number stays on the server
    assert db.scan_attempts.find_one({})["measures"]["pm_key_tint"] < 0.25
    # The real label in the customer's hand still registers.
    assert scan(_label_photo(row, tmp_path), "tint-scan-2")["state"] == "registered"


# ── Calibration bench ────────────────────────────────────────────────────────

def _bench(world, monkeypatch, result, path="/api/calibration/scans", data=None):
    from api import calibration_api
    import config
    monkeypatch.setattr(config, "CALIBRATION_PASSCODE", "pw")
    with mock.patch.object(calibration_api, "verify_pattern", return_value=result), \
            mock.patch.object(calibration_api, "upload_to_cloudinary", return_value={"secure_url": "/x", "public_id": "x"}), \
            mock.patch.object(calibration_api, "keep_private_file", return_value={"secure_url": "local-private://b", "public_id": "b"}):
        return world.client.post(path, headers={"x-calibration-passcode": "pw"}, data=data or {},
                                  files={"captured": ("c.jpg", b"jpeg", "image/jpeg")})


def test_the_bench_keeps_each_grid_read_and_its_accuracy(world, db, bench, monkeypatch):
    row = _run(world, db)[0]
    confusion = {"R": {"R": 59, "G": 1, "B": 0, "none": 0}, "G": {"R": 0, "G": 60, "B": 0, "none": 0},
                 "B": {"R": 0, "G": 0, "B": 59, "none": 1}}
    grids = {"status": "ok", "points": POINTS, "cells_wrong": 2, "confusion": confusion}
    answer = _bench(world, monkeypatch, _engine(codes.seed_of(row), matrix=grids), data={"truth": "original"})
    assert answer.status_code == 200, answer.text
    assert answer.json()["grids"]["cells_wrong"] == 2 and "points" not in answer.json()["grids"]
    assert len(bench.all("calibration_scans")) == 1
    kept = bench.all("calibration_grid_reads")[0]
    assert kept["truth"] == "original" and kept["grids"]["confusion"] == confusion


def test_grids_that_stop_the_check_never_join_the_calibration_data(world, db, bench, monkeypatch):
    result = _engine(None, verdict="COUNTERFEIT", matrix={"status": "colour_missing"})
    answer = _bench(world, monkeypatch, result, data={"truth": "counterfeit"})
    assert answer.status_code == 422 and "no colour" in answer.json()["detail"]
    assert bench.all("calibration_scans") == []
    assert bench.all("calibration_grid_reads")[0]["grids"]["status"] == "colour_missing"


def test_a_colour_doubt_is_told_apart_by_how_the_photo_was_taken(world, db, bench, monkeypatch):
    """The same weak colours: from the live video a photo to take again, from a photo a doubt."""
    seed = codes.seed_of(_run(world, db)[0])
    weak = {"status": "ok", "points": POINTS, "chroma_separation": 0.11, "pilot_mismatch": 3, "unread": 20}
    for note in ("path=frame auto torch=on(1.17)", "path=app"):
        _bench(world, monkeypatch, _engine(seed, matrix=weak), data={"truth": "original", "phone": "iPhone", "capture": note})
        # Live: the note arrives as `notes`, and the scan log keeps the path.
        with mock.patch.object(app_module, "verify_pattern", return_value=_engine(seed, matrix=weak)), \
                mock.patch.object(app_module, "upload_to_cloudinary", return_value={"secure_url": "/x", "public_id": "x"}):
            for shot in range(1 if "frame" in note else 2):    # a doubt is answered when a second photo repeats it
                world.client.post("/api/verify", data={"session_id": "session-" + note[5:8], "notes": note},
                                  files={"captured": ("c.jpg", b"jpeg-%d" % shot, "image/jpeg")})
    assert [r["reason"] for r in bench.all("bench_photos")] == ["photo_video", "colours_unreadable"]
    assert bench.all("bench_photos")[0]["bench"]["capture"] == "path=frame auto torch=on(1.17)"
    live = list(db.scan_attempts.find({}).sort("id", 1))
    assert [(r["capture_path"], r["outcome"], r["reason"]) for r in live] == [
        ("frame", "retake", "photo_video"), ("app", "retake", "colours_unreadable"),
        ("app", "answered", "colours_unreadable")]
    assert db.verifications.find_one({})["capture_path"] == "app"


def test_the_demo_scan_words_colour_labels_like_a_live_scan(world, db, monkeypatch):
    row = _run(world, db)[0]
    good = _bench(world, monkeypatch, _engine(codes.seed_of(row), matrix={"status": "ok", "points": POINTS}),
                  path="/api/calibration/verify").json()
    assert good["state"] == "registered" and good["shape"] == POINTS
    grey = _bench(world, monkeypatch, _engine(None, verdict="COUNTERFEIT", matrix={"status": "colour_missing"}),
                  path="/api/calibration/verify").json()
    assert grey["state"] == "not_confirmed" and grey["shape"] is None and grey["pattern_id"] is None


def test_the_demo_scan_catches_a_colour_copy_as_a_live_scan_does(world, db, monkeypatch):
    """28 Dec, 18:10: a colour copy was answered Registered by the calibrated scanner, which looked at the pattern
    score alone. The copy's own numbers from that scan; red, green and mid-tone are a bench copy's."""
    row = _run(world, db)[0]
    doubt = {"status": "ok", "points": POINTS, "chroma_separation": 0.129, "pilot_mismatch": 0, "unread": 13,
             "border_edge": 0.486, "pattern_blur_blocks": 0.275, "tc_4": 0.54, "pm_red_C": 36.0, "pm_green_L": 43.0}
    sure = {**doubt, "pm_copy_tint": 0.0155, "pm_copy_red": 22.39, "pm_copy_green": 0.8578}

    def scan(matrix, **data):
        return _bench(world, monkeypatch, _engine(codes.seed_of(row), matrix=matrix), data=data,
                      path="/api/calibration/verify").json()

    copy = scan(sure, session_id="demo-scan-1", notes="path=still auto")
    assert (copy["state"], copy["reason"], copy["offer"], copy["shape"]) == ("not_confirmed", "print_pale", None, None)
    assert not copy["retake_requested"] and copy["pattern_id"] == row["id"]
    # An app that sends no session is told at once too.
    assert scan(sure)["state"] == "not_confirmed"

    # One sign alone: another photo first, then the answer, exactly as on a live scan.
    first = scan(doubt, session_id="demo-scan-2", notes="path=still auto")
    assert (first["retake_requested"], first["reason"], first["try"], first["max_tries"]) == (True, "print_pale", 1, 3)
    assert scan(doubt, session_id="demo-scan-2", notes="path=still auto")["state"] == "not_confirmed"
    good = {"status": "ok", "points": POINTS}
    scan(doubt, session_id="demo-scan-3")
    assert scan(good, session_id="demo-scan-3")["state"] == "registered"
    # Still read-only.
    assert db.verifications.count_documents({}) == 0 and db.scan_attempts.count_documents({}) == 0
