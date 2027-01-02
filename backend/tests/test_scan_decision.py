"""The scan ladder: how each photo is sorted, and how the photos of one scan become one answer."""
import pytest

import codes
import scan_attempts
import scan_decision as sd
import scan_result

ACTIVE = {"id": 7, "status": codes.IN_MARKET}


def _engine(verdict="AUTHENTIC", confidence=0.9, matrix=None, **extra):
    return {"verdict": verdict, "confidence": confidence, "seed_recovered": extra.pop("seed", 123),
            "scores": {"moire": .9, "color": .5, "correlation": 1.0, "gradient": .8}, "matrix": matrix, **extra}


# ── Sorting one photo ────────────────────────────────────────────────────────

def test_a_photo_with_no_label_is_a_photo_problem():
    a = sd.assess({"verdict": "UNABLE_TO_VERIFY", "error": "No label found"})
    assert (a.kind, a.reason, a.label_id) == ("photo", sd.LABEL_NOT_FOUND, None)
    assert "score" not in a.measures


@pytest.mark.parametrize("status, chroma, kind, reason", [
    ("colour_missing", 0.02, "label", sd.COLOURS_MISSING),
    ("grids_unreadable", 0.07, "label", sd.COLOURS_UNREADABLE),   # weak colour: the print
    ("uncorrectable", 0.079, "label", sd.COLOURS_UNREADABLE),
    ("grids_unreadable", 0.20, "photo", sd.GRIDS_UNCLEAR),        # good colour: the photo
    ("grids_unreadable", None, "photo", sd.GRIDS_UNCLEAR),
    ("align_failed", 0.20, "photo", sd.GRIDS_UNCLEAR),
    ("bad_tag", 0.20, "no_code", sd.NOT_ISSUED),                 # clean read, wrong key
    ("bad_tag", 0.05, "label", sd.COLOURS_UNREADABLE),           # weak colour: a misread, not a forgery
    ("unknown_id", None, "no_code", sd.NOT_ISSUED),
    ("seed_mismatch", None, "no_code", sd.NOT_ISSUED),
])
def test_grids_that_stop_the_check_are_sorted_by_what_was_seen(status, chroma, kind, reason):
    matrix = {"status": status}
    if chroma is not None:
        matrix["chroma_separation"] = chroma
    a = sd.assess(_engine("COUNTERFEIT", 0.0, matrix, seed=None, retake_requested=status != "colour_missing"))
    assert (a.kind, a.reason) == (kind, reason)
    assert a.measures.get("grid_status") == status and "score" not in a.measures


@pytest.mark.parametrize("flags, reason", [
    (["is_blurry"], sd.PHOTO_SOFT), (["is_very_dark", "is_blurry"], sd.PHOTO_DARK), (["is_low_light"], sd.PHOTO_DARK),
    (["is_overexposed"], sd.PHOTO_GLARE), (["is_too_far"], sd.PHOTO_FAR), ([], sd.PHOTO_SOFT),
])
def test_a_retake_from_the_engine_names_the_photo_problem(flags, reason):
    a = sd.assess(_engine(retake_requested=True, retake_reasons=flags, matrix={"status": "ok", "pattern_blur_blocks": 0.6}))
    assert (a.kind, a.reason, a.label_id) == ("photo", reason, 123)
    assert a.measures["pattern_blur_blocks"] == 0.6


def test_a_scored_photo_passes_or_doubts_the_print():
    assert sd.assess(_engine("AUTHENTIC")).kind == "pass"
    doubt = sd.assess(_engine("SUSPICIOUS", 0.5))
    assert (doubt.kind, doubt.reason, doubt.measures["score"]) == ("label", sd.PRINT_MISMATCH, 0.5)
    # A published calibration model's verdict on the score wins over the engine's.
    assert sd.assess(_engine("AUTHENTIC"), score_verdict="SUSPICIOUS").reason == sd.PRINT_MISMATCH


# The copy that was answered Registered on 22 Dec, and the sharp originals of that day.
COPY_22_DEC = {"status": "ok", "chroma_separation": 0.113, "unread": 37, "weak": 28, "pilot_mismatch": 1,
               "pattern_blur_blocks": 0.3, "pattern_fit": 0.834}


def test_a_decoded_label_with_copy_like_colours_is_a_doubt_not_a_pass():
    a = sd.assess(_engine("AUTHENTIC", 0.7512, COPY_22_DEC))
    assert (a.kind, a.reason, a.label_id) == ("label", sd.COLOURS_UNREADABLE, 123)
    assert a.measures["score"] == 0.7512 and a.measures["unread"] == 37
    # Many unread cells alone is enough; a misread pilot only with weak colour.
    assert sd.assess(_engine(matrix={"status": "ok", "pilot_mismatch": 0, "unread": 30})).kind == "label"
    weak = {"status": "ok", "pilot_mismatch": 1, "unread": 0, "chroma_separation": 0.11}
    assert sd.assess(_engine(matrix=weak)).kind == "label"
    # A tilted photo with strong colour can misread one pilot cell: still a pass.
    strong = {"status": "ok", "pilot_mismatch": 1, "unread": 1, "chroma_separation": 0.416}
    assert sd.assess(_engine(matrix=strong)).kind == "pass"


# Live, 26 Dec: a colour copy of BN7-009 whose colours read cleanly, and the original BN7-004.
COPY_26_DEC = {"status": "ok", "chroma_separation": 0.095, "unread": 22, "pilot_mismatch": 0,
               "pattern_blur_blocks": 0.325, "tc_4": 0.528, "tone_light": 0.137, "pm_red_C": 27.78}
ORIGINAL_26_DEC = {"status": "ok", "chroma_separation": 0.194, "unread": 0, "pilot_mismatch": 0,
                   "pattern_blur_blocks": 0.325, "tc_4": 0.650, "tone_light": 0.378, "pm_red_C": 42.16}


def test_a_print_with_the_signs_of_a_copy_but_no_second_measurement_waits_for_a_second_photo():
    a = sd.assess(_engine("AUTHENTIC", 0.824, COPY_26_DEC))
    assert (a.kind, a.reason, a.label_id) == ("label", sd.PRINT_PALE, 123)
    a.pattern_id = 7
    first = sd.decide(a, ACTIVE, [])
    assert not first.final and first.reason == sd.PRINT_PALE               # one sign alone never calls it a copy
    d = sd.decide(a, ACTIVE, [a])
    assert d.final and d.state == scan_result.NOT_CONFIRMED and d.reason == sd.PRINT_PALE
    assert d.verdict == "SUSPICIOUS" and d.try_no == 2
    # An original photographed again in better light registers.
    better = sd.assess(_engine("AUTHENTIC", 0.925, ORIGINAL_26_DEC))
    better.pattern_id = 7
    assert sd.decide(better, ACTIVE, [a]).state == scan_result.REGISTERED
    assert sd.PRINT_PALE in sd.LABEL_REASONS
    assert sd.assess(_engine("AUTHENTIC", 0.925, ORIGINAL_26_DEC)).kind == "pass"


def _print(tc_4, red, green, blur, chroma=0.15, pilots=0, unread=5):
    return {"status": "ok", "chroma_separation": chroma, "pilot_mismatch": pilots, "unread": unread, "tc_4": tc_4,
            "pm_red_C": red, "pm_green_L": green, "pattern_blur_blocks": blur}


# Kept bench photos, by number (the ones nearest each limit), and live photos.
@pytest.mark.parametrize("matrix, copied", [
    (_print(0.664, 41.67, 38.43, 0.300), False),                        # 7, Android original: weak red alone
    (_print(0.689, 40.22, 33.47, 0.350, 0.136, 1, 7), False),           # 21, Android original
    (_print(0.569, 51.87, 37.50, 0.175, 0.126, 2, 16), False),          # 35, iPhone original, sharp
    (_print(0.571, 54.71, 37.87, 0.200, 0.139, 0, 8), False),           # 36, iPhone original: pale alone
    (_print(0.572, 53.29, 40.72, 0.250, 0.159, 0, 0), False),           # iPhone camera, live 18:19:12: strong red
    (_print(0.549, 50.70, 44.28, 0.200, 0.162, 0, 0), False),           # iPhone camera, live 18:19:40: strong red
    (_print(0.600, 33.33, 37.73, 0.200, 0.130, 0, 1), False),           # original in dim, cool light, live 19:04:57
    (_print(0.520, 42.01, 40.28, 0.250, 0.205, 0, 9), True),            # 23, colour copy
    (_print(0.640, 32.92, 41.27, 0.325, 0.132, 0, 21), True),           # 26, colour copy: pattern not pale
    (_print(0.528, 37.44, 43.99, 0.350, 0.143, 0, 8), True),            # 32, colour copy
    (_print(0.480, 43.25, 47.90, 0.225, 0.167, 0, 8), True),            # live copies of 22 Dec with more red left
    (_print(0.492, 46.24, 48.56, 0.250, 0.170, 0, 6), True),
    (_print(0.449, 44.30, 49.26, 0.250, 0.205, 0, 0), True),
    (_print(0.480, 54.00, 47.90, 0.225, 0.167, 0, 0), False),           # as pale, but strong red
])
def test_a_copy_needs_weak_red_and_a_second_sign_or_two_very_pale_ones(matrix, copied):
    a = sd.assess(_engine("AUTHENTIC", 0.8, matrix))
    assert sd.copied_print(a.measures) is copied
    assert (a.kind, a.reason) == (("label", sd.PRINT_PALE) if copied else ("pass", ""))


def test_a_number_the_engine_did_not_measure_is_not_a_sign():
    assert not sd.copied_print({})
    assert not sd.copied_print({"tc_4": 0.5, "pattern_blur_blocks": 0.3, "pm_green_L": 45.0})   # no red
    assert not sd.copied_print({"tc_4": 0.5, "pm_red_C": 30.0})                                  # no blur
    assert not sd.copied_print({"tc_4": 0.5, "pattern_blur_blocks": 0.1, "pm_red_C": 30.0})      # too sharp for tone


# ── One photo is enough when two separate measurements agree ──────────────────

# print_measures.copy_signs of kept bench photos (tint, red, green), and what the photo was doubted for.
SURE = {"pm_copy_tint": 0.0190, "pm_copy_red": 19.0, "pm_copy_green": 0.868}          # a clear colour copy
WEAKEST_COPY = {"pm_copy_tint": 0.0279, "pm_copy_red": 24.6, "pm_copy_green": 0.885}  # about the least clear one
MEAN_ORIGINAL = {"pm_copy_tint": 0.0375, "pm_copy_red": 33.8, "pm_copy_green": 0.904}
UNREAD = {"status": "grids_unreadable", "chroma_separation": 0.056, "pilot_mismatch": 5, "unread": 40, "border_edge": 0.37}


def _doubt(matrix, path="still"):
    decoded = matrix["status"] == "ok"
    a = sd.assess(_engine("AUTHENTIC" if decoded else "COUNTERFEIT", 0.824 if decoded else 0.0, matrix,
                          seed=123 if decoded else None, retake_requested=not decoded,
                          retake_reasons=[] if decoded else ["grid_unreadable"]), capture_path=path)
    a.pattern_id = 7 if decoded else None
    return a


@pytest.mark.parametrize("signs", [SURE, WEAKEST_COPY])
@pytest.mark.parametrize("matrix, reason", [(COPY_26_DEC, sd.PRINT_PALE), (UNREAD, sd.COLOURS_UNREADABLE)])
def test_a_colour_copy_is_answered_on_its_first_photo(signs, matrix, reason):
    a = _doubt({**matrix, **signs})
    d = sd.decide(a, ACTIVE if a.label_id else None, [])
    assert d.final and d.try_no == 1 and d.state == scan_result.NOT_CONFIRMED and d.reason == reason


def test_an_original_that_is_doubted_or_scores_low_is_not_called_a_copy_from_one_photo():
    # Doubted, but the copy score is an original's (the bench original of 26 Dec 18:22:28 scores +0.6).
    held = sd.decide(_doubt({**UNREAD, **MEAN_ORIGINAL}), None, [])
    assert not held.final and held.reason == sd.COLOURS_UNREADABLE
    # Not doubted: the copy score alone decides nothing, however low.
    alone = _doubt({**ORIGINAL_26_DEC, **SURE})
    assert alone.kind == "pass" and sd.decide(alone, ACTIVE, []).state == scan_result.REGISTERED


# Live copies of 28 Dec, 18:16:11 (its score failed by a published model) and 18:20:58 (grids unread, colours not weak).
def test_a_copy_whose_pattern_score_also_fails_is_answered_on_its_first_photo():
    a = sd.assess(_engine("AUTHENTIC", 0.8148, {**COPY_26_DEC, **SURE}), score_verdict="COUNTERFEIT")
    a.pattern_id = 7
    d = sd.decide(a, ACTIVE, [])
    assert d.final and d.try_no == 1 and d.reason == sd.PRINT_PALE and d.state == scan_result.NOT_CONFIRMED
    # An original whose score fails has no sign of a copy: a mismatch, and another photo, as before.
    original = sd.assess(_engine("SUSPICIOUS", 0.62, {**ORIGINAL_26_DEC, **MEAN_ORIGINAL}))
    assert original.reason == sd.PRINT_MISMATCH and not sd.decide(original, ACTIVE, []).final


def test_a_copy_whose_grids_do_not_read_though_its_colours_are_not_weak_is_a_copy_not_a_poor_photo():
    unread = {"status": "uncorrectable", "chroma_separation": 0.13, "pilot_mismatch": 3, "unread": 60, "border_edge": 0.31}
    d = sd.decide(_doubt({**unread, **SURE}), None, [])
    assert d.final and d.reason == sd.COLOURS_UNREADABLE
    # Without the copy score, or out of focus, or with few cells unread, it is still the photo's fault.
    for matrix in (unread, {**unread, **MEAN_ORIGINAL}, {**unread, **SURE, "unread": 12}):
        held = _doubt(matrix)
        assert (held.kind, held.reason) == ("photo", sd.GRIDS_UNCLEAR) and not sd.decide(held, None, []).final
    assert _doubt({**unread, **SURE, "border_edge": 0.9}).reason == sd.PHOTO_SOFT
    assert _doubt({**unread, **SURE}, path="frame").reason == sd.PHOTO_VIDEO


def test_the_copy_score_needs_all_three_signs_and_a_real_photo_in_focus():
    assert sd.copy_score(MEAN_ORIGINAL) == pytest.approx(0)
    for name in SURE:
        part = {k: v for k, v in SURE.items() if k != name}
        assert sd.copy_score(part) is None and not sd.decide(_doubt({**UNREAD, **part}), None, []).final
    assert not sd.decide(_doubt({**UNREAD, **SURE}, path="frame"), None, []).final          # video washes colour out
    assert not sd.decide(_doubt({**UNREAD, **SURE, "border_edge": 0.9}), None, []).final    # out of focus


# ── The keyed tint of the pattern ──────────────────────────────────────────────

# A colour copy of BN7-038 (bench 50) with its colours made 10 % stronger by computer. The engine read 0.67 and no other
# sign of a copy: it was answered Registered. The tint of its blocks is as far from the design as in the plain copy.
STRONG_COPY = {"status": "ok", "chroma_separation": 0.161, "unread": 27, "pilot_mismatch": 2, "border_edge": 0.353,
               "pattern_fit": 0.879, "pattern_blur_blocks": 0.3, "tc_4": 0.355, "pm_red_C": 53.97, "pm_green_L": 49.84,
               "pm_copy_red": 40.44, "pm_copy_green": 0.8553, "pm_copy_tint": 0.0259}


def test_a_copy_with_strong_colours_is_stopped_by_its_lost_tint_alone():
    assert _doubt(STRONG_COPY).kind == "pass"                                   # what the other signs say
    copy = _doubt({**STRONG_COPY, "pm_key_tint": 0.192})
    assert (copy.kind, copy.reason, copy.label_id) == ("label", sd.PRINT_PALE, 123)
    first = sd.decide(copy, ACTIVE, [])
    assert not first.final and first.reason == sd.PRINT_PALE                     # one sign: a second photo
    second = sd.decide(copy, ACTIVE, [copy])
    assert second.final and second.state == scan_result.NOT_CONFIRMED and second.reason == sd.PRINT_PALE
    assert sd.decide(copy, ACTIVE, [], single=True).state == scan_result.NOT_CONFIRMED


@pytest.mark.parametrize("tint, kind", [(0.394, "pass"), (0.36, "pass"), (0.3599, "label"), (0.277, "label"), (None, "pass")])
def test_the_weakest_original_passes_and_the_strongest_copy_does_not(tint, kind):
    assert _doubt({**ORIGINAL_26_DEC, "pattern_fit": 0.9, "pm_key_tint": tint}).kind == kind


def test_a_lost_tint_is_the_second_sign_for_a_doubted_print_but_never_two_signs_by_itself():
    doubted = _doubt({**COPY_26_DEC, "pattern_fit": 0.9, "pm_key_tint": 0.16})            # no copy score measured
    assert sd.decide(doubted, ACTIVE, []).final
    kept = _doubt({**COPY_26_DEC, "pattern_fit": 0.9, "pm_key_tint": 0.60})
    assert kept.reason == sd.PRINT_PALE and not sd.decide(kept, ACTIVE, []).final         # the doubt itself stays
    # The copy score counts the pattern's tint as well, so a pattern printed in black alone must not count twice.
    black_pattern = _doubt({**ORIGINAL_26_DEC, **SURE, "pattern_fit": 0.9, "pm_key_tint": 0.07})
    assert black_pattern.reason == sd.PRINT_PALE and not sd.decide(black_pattern, ACTIVE, []).final


def test_a_low_tint_on_a_badly_fitted_pattern_or_a_poor_photo_blames_the_photo_and_still_never_passes():
    bent = _doubt({**ORIGINAL_26_DEC, "pattern_fit": 0.55, "pm_key_tint": 0.12})
    assert (bent.kind, bent.reason) == ("photo", sd.GRIDS_UNCLEAR)
    ended = sd.decide(bent, ACTIVE, [bent, bent])
    assert ended.state == scan_result.NOT_CONFIRMED and ended.reason == sd.NO_CLEAR_PHOTO
    low = {**ORIGINAL_26_DEC, "pattern_fit": 0.9, "pm_key_tint": 0.12}
    assert _doubt({**low, "border_edge": 0.9}).reason == sd.PHOTO_SOFT
    assert _doubt(low, path="frame").reason == sd.PHOTO_VIDEO


# ── An out-of-focus photo ──────────────────────────────────────────────────────

# 26 Dec: the blurred photos that were answered "Copy suspected" (17:32:00 was of a label that registered
# 16 s later; 19:06:08 and 19:07:50 came from a lens that can't focus), and a copy photographed in focus.
@pytest.mark.parametrize("edge, chroma, pilots, unread, soft", [
    (1.017, 0.093, 6, 34, True), (0.933, 0.045, 2, 52, True), (0.911, 0.116, 3, 54, True),
    (0.428, 0.067, 4, 43, False), (None, 0.067, 4, 43, False)])
def test_an_out_of_focus_photo_is_never_a_sign_of_a_copy(edge, chroma, pilots, unread, soft):
    matrix = {"status": "grids_unreadable", "chroma_separation": chroma, "pilot_mismatch": pilots, "unread": unread}
    if edge is not None:
        matrix["border_edge"] = edge
    a = sd.assess(_engine("COUNTERFEIT", 0.0, matrix, seed=None, retake_requested=True, retake_reasons=["grid_unreadable"]))
    if not soft:
        assert (a.kind, a.reason) == ("label", sd.COLOURS_UNREADABLE) and sd.decide(a, None, [a]).final
        return
    assert (a.kind, a.reason, a.measures["border_edge"]) == ("photo", sd.PHOTO_SOFT, edge)
    assert not sd.decide(a, None, []).final
    ended = sd.decide(a, None, [a, a])
    assert ended.state == scan_result.NOT_CONFIRMED and ended.reason == sd.NO_CLEAR_PHOTO


def test_focus_never_helps_a_photo_pass_and_a_blurred_misread_is_not_an_unknown_code():
    assert sd.assess(_engine(matrix=dict(COPY_26_DEC, border_edge=0.9))).reason == sd.PHOTO_SOFT
    misread = {"status": "bad_tag", "chroma_separation": 0.2, "border_edge": 0.9}
    assert sd.assess(_engine("COUNTERFEIT", 0.0, misread, seed=None)).kind == "photo"
    unknown = {"status": "unknown_id", "border_edge": 0.9}                   # it decoded: a fact, not a misread
    assert sd.assess(_engine("COUNTERFEIT", 0.0, unknown, seed=None)).kind == "no_code"


# ── A label too small in the photo ───────────────────────────────────────────

# 2 Jan 14:39-14:40, photos of a whole sheet of labels: each was answered "Copy suspected" on its first photo.
FAR_TODAY = [
    {"status": "uncorrectable", "px_per_cell": 9.24, "chroma_separation": 0.1, "unread": 36, "pilot_mismatch": 2, "border_edge": 0.349,
     "pm_copy_tint": 0.021, "pm_copy_red": 29.98, "pm_copy_green": 0.8921},          # BN7-037, an original
    {"status": "colour_missing", "px_per_cell": 7.82, "chroma_separation": 0.018, "unread": 75, "pilot_mismatch": 7, "border_edge": 0.316},
    {"status": "colour_missing", "px_per_cell": 6.58, "chroma_separation": 0.015, "unread": 70, "pilot_mismatch": 7, "border_edge": 0.49},
    {"status": "grids_unreadable", "px_per_cell": 4.62, "chroma_separation": 0.096, "unread": 44, "pilot_mismatch": 4, "border_edge": 0.372,
     "pm_copy_tint": 0.0397, "pm_copy_red": 25.48, "pm_copy_green": 0.7871}]


@pytest.mark.parametrize("matrix", FAR_TODAY)
def test_a_label_too_far_away_to_decode_is_asked_closer_and_never_called_a_copy(matrix):
    a = _doubt(matrix)
    assert (a.kind, a.reason, a.measures["px_per_cell"]) == ("photo", sd.PHOTO_FAR, matrix["px_per_cell"])
    assert not sd.decide(a, None, []).final
    ended = sd.decide(a, None, [a, a])
    assert ended.final and ended.state == scan_result.NOT_CONFIRMED and ended.reason == sd.NO_CLEAR_PHOTO
    # The same print from close enough is judged as before.
    near = _doubt({**matrix, "px_per_cell": 10.4})
    assert near.kind == "label" and sd.decide(near, None, []).final


def test_distance_is_asked_only_of_a_label_that_did_not_decode():
    assert _doubt({**COPY_26_DEC, **SURE, "px_per_cell": 9.0}).reason == sd.PRINT_PALE       # the engine's own line decides here
    far = {"px_per_cell": 7.0, "chroma_separation": 0.2}
    assert _doubt({**far, "status": "grids_unreadable"}).reason == sd.PHOTO_FAR              # "move closer" rather than "not clear"
    assert _doubt({**far, "status": "bad_tag"}).reason == sd.PHOTO_FAR                       # a misread, not an unknown code
    assert _doubt({**far, "status": "unknown_id"}).kind == "no_code"                         # it decoded: a fact
    assert _doubt({**far, "status": "grids_unreadable", "border_edge": 0.9}).reason == sd.PHOTO_FAR
    assert _doubt({"status": "colour_missing", "chroma_separation": 0.02}).reason == sd.COLOURS_MISSING      # size not measured


# ── A frame of the live video ────────────────────────────────────────────────

# Originals on an iPhone's video, live on 26 Dec: 18:25:44 (decoded) and 18:18:41 (not decoded).
VIDEO_ORIGINAL = {"status": "ok", "chroma_separation": 0.110, "pilot_mismatch": 3, "unread": 20,
                  "pattern_blur_blocks": 0.175, "tc_4": 0.585, "pm_red_C": 43.85}
VIDEO_UNREAD = {"status": "grids_unreadable", "chroma_separation": 0.084, "pilot_mismatch": 4, "unread": 43}


def _video(matrix, verdict="AUTHENTIC", score=0.9, path="frame"):
    a = sd.assess(_engine(verdict, score, matrix, seed=123 if matrix["status"] == "ok" else None), capture_path=path)
    a.pattern_id = 7 if matrix["status"] == "ok" else None
    return a


@pytest.mark.parametrize("matrix, reason", [
    (VIDEO_ORIGINAL, sd.COLOURS_UNREADABLE), (VIDEO_UNREAD, sd.COLOURS_UNREADABLE), (COPY_26_DEC, sd.PRINT_PALE)])
def test_a_colour_doubt_about_a_video_frame_asks_for_a_photo_and_never_ends_as_a_copy(matrix, reason):
    video = _video(matrix)
    assert (video.kind, video.reason) == ("photo", sd.PHOTO_VIDEO)
    assert not sd.decide(video, ACTIVE, []).final
    ended = sd.decide(video, ACTIVE, [video, video])
    assert ended.final and ended.state == scan_result.NOT_CONFIRMED and ended.reason == sd.NO_CLEAR_PHOTO
    # The same numbers from a real photo are still a doubt about the label.
    for path in ("still", "app", "upload", None):
        assert _video(matrix, path=path).reason == reason


def test_a_clean_video_frame_still_registers_and_no_colour_is_still_an_answer():
    assert sd.decide(_video(ORIGINAL_26_DEC), ACTIVE, []).state == scan_result.REGISTERED
    assert _video({"status": "colour_missing", "chroma_separation": 0.02}).reason == sd.COLOURS_MISSING


def test_after_a_doubtful_video_frame_only_a_clearly_good_photo_registers():
    doubt = _video(VIDEO_ORIGINAL)
    clear, barely = (_video(ORIGINAL_26_DEC, score=n, path="app") for n in (0.90, 0.67))
    assert sd.decide(clear, ACTIVE, [doubt]).state == scan_result.REGISTERED
    again = sd.decide(barely, ACTIVE, [doubt])
    assert not again.final and again.attempt.kind == "photo"
    assert sd.decide(barely, ACTIVE, [doubt, doubt]).reason == sd.NO_CLEAR_PHOTO


@pytest.mark.parametrize("note, path", [
    ("path=still auto base(0.97,7.6px) torch=back", "still"), ("path=frame tap", "frame"), ("path=app", "app"),
    ("path=still auto still=failed", "frame"), ("path=upload", "upload"), ("path=other", None), ("", None), (None, None)])
def test_the_capture_path_is_read_from_the_phones_note(note, path):
    assert scan_attempts.capture_path(note) == path


def test_a_soft_photo_of_a_pale_print_asks_for_another_photo_first():
    # The blur gate comes first: a retake, never a copy answer from a soft photo.
    soft = dict(COPY_26_DEC, pattern_blur_blocks=0.6)
    a = sd.assess(_engine("AUTHENTIC", 0.8, soft, retake_requested=True, retake_reasons=["is_blurry"]))
    assert (a.kind, a.reason) == ("photo", sd.PHOTO_SOFT)


@pytest.mark.parametrize("unread, chroma", [(0, 0.236), (1, 0.193), (13, 0.116), (23, 0.097), (7, 0.161)])
def test_sharp_originals_of_22_dec_still_pass(unread, chroma):
    matrix = {"status": "ok", "pilot_mismatch": 0, "unread": unread, "chroma_separation": chroma}
    assert sd.assess(_engine("AUTHENTIC", 0.9, matrix)).kind == "pass"


def test_two_photos_of_that_copy_end_as_could_not_verify():
    first = sd.assess(_engine("AUTHENTIC", 0.7512, COPY_22_DEC))
    first.pattern_id = 7
    held = sd.decide(first, ACTIVE, [])
    assert not held.final and held.reason == sd.COLOURS_UNREADABLE
    second = sd.assess(_engine("AUTHENTIC", 0.74, dict(COPY_22_DEC, chroma_separation=0.12, unread=35)))
    second.pattern_id = 7
    ended = sd.decide(second, ACTIVE, [first])
    assert ended.final and ended.state == scan_result.NOT_CONFIRMED and ended.reason == sd.COLOURS_UNREADABLE


def test_after_a_colour_doubt_a_clean_clear_photo_still_registers():
    doubt = sd.assess(_engine("AUTHENTIC", 0.75, COPY_22_DEC))
    clean = sd.assess(_engine("AUTHENTIC", 0.86, {"status": "ok", "pilot_mismatch": 0, "unread": 2}))
    clean.pattern_id = 7
    assert sd.decide(clean, ACTIVE, [doubt]).state == scan_result.REGISTERED


# Colour copies of 22 Dec whose reference colours read wrong (11:24, 11:28, 10:34): held on the first
# photo, because an original can read the same once (below), and answered when the second repeats it.
@pytest.mark.parametrize("status, chroma, pilots, unread", [
    ("grids_unreadable", 0.072, 4, 56), ("grids_unreadable", 0.055, 4, 32), ("uncorrectable", 0.087, 3, 45)])
def test_a_colour_copy_with_its_reference_colours_wrong_is_answered_on_its_second_photo(status, chroma, pilots, unread):
    matrix = {"status": status, "chroma_separation": chroma, "pilot_mismatch": pilots, "unread": unread}
    a = sd.assess(_engine("COUNTERFEIT", 0.0, matrix, seed=None, retake_requested=True, retake_reasons=["grid_unreadable"]))
    assert (a.kind, a.reason) == ("label", sd.COLOURS_UNREADABLE)
    assert not sd.decide(a, None, []).final
    d = sd.decide(a, None, [a])
    assert d.final and d.try_no == 2 and d.state == scan_result.NOT_CONFIRMED and d.reason == sd.COLOURS_UNREADABLE


def test_a_decoded_label_with_its_reference_colours_wrong_is_answered_on_its_second_photo():
    a = sd.assess(_engine("AUTHENTIC", 0.78, dict(COPY_22_DEC, pilot_mismatch=2)))
    a.pattern_id = 7
    assert not sd.decide(a, ACTIVE, []).final
    d = sd.decide(a, ACTIVE, [a])
    assert d.final and d.state == scan_result.NOT_CONFIRMED and d.reason == sd.COLOURS_UNREADABLE


def test_an_original_whose_colours_read_wrong_once_gets_a_second_photo_and_registers():
    # 27 Dec, one original label on an iPhone's own camera: 11:58:59, then 11:59:17.
    poor = {"status": "uncorrectable", "chroma_separation": 0.065, "pilot_mismatch": 3, "unread": 36, "border_edge": 0.577}
    first = sd.assess(_engine("COUNTERFEIT", 0.0, poor, seed=None, retake_requested=True,
                              retake_reasons=["grid_unreadable"]), capture_path="app")
    held = sd.decide(first, None, [])
    assert not held.final and held.reason == sd.COLOURS_UNREADABLE
    good = sd.assess(_engine("AUTHENTIC", 0.8711, {
        "status": "ok", "chroma_separation": 0.179, "pilot_mismatch": 0, "unread": 0, "border_edge": 0.467,
        "pattern_blur_blocks": 0.25, "tc_4": 0.622, "pm_red_C": 58.92, "pm_green_L": 37.6}), capture_path="app")
    good.pattern_id = 7
    assert sd.decide(good, ACTIVE, [first]).state == scan_result.REGISTERED


def test_one_wrong_reference_colour_or_strong_colour_is_still_only_a_doubt():
    one = sd.assess(_engine("AUTHENTIC", 0.75, COPY_22_DEC))                       # pilot 1: held, asked again
    one.pattern_id = 7
    assert not sd.decide(one, ACTIVE, []).final
    strong = _label(sd.COLOURS_UNREADABLE, chroma_separation=0.20, pilot_mismatch=3)   # glare on the pilots, say
    assert not sd.decide(strong, None, []).final


# Every original answered Registered from 18 to 22 Dec, at its weakest: never answered as a copy.
@pytest.mark.parametrize("chroma, pilots, unread", [
    (0.137, 1, 21), (0.116, 0, 2), (0.127, 0, 2), (0.131, 0, 14), (0.141, 0, 15), (0.159, 0, 5), (0.12, 0, 0)])
def test_originals_of_18_to_22_dec_are_never_answered_as_copies(chroma, pilots, unread):
    a = sd.assess(_engine("AUTHENTIC", 0.74, {"status": "ok", "chroma_separation": chroma,
                                              "pilot_mismatch": pilots, "unread": unread}))
    a.pattern_id = 7
    assert sd.decide(a, ACTIVE, []).state == scan_result.REGISTERED


def test_cells_read_as_another_colour_are_counted_and_kept_but_decide_nothing():
    # The copy of 22 Dec 10:36: 26 red cells unread, and 7 cells read as another colour.
    confusion = {"R": {"R": 37, "G": 0, "B": 0, "none": 26}, "G": {"R": 0, "G": 47, "B": 5, "none": 5},
                 "B": {"R": 0, "G": 2, "B": 51, "none": 7}}
    assert sd.colour_swaps(confusion) == 7
    assert sd.colour_swaps(None) is None and sd.colour_swaps({"R": "x"}) is None
    matrix = {"status": "ok", "pilot_mismatch": 0, "unread": 2, "cells_wrong": 9, "corrected": 4, "erasures": 3,
              "confusion": confusion}
    a = sd.assess(_engine("AUTHENTIC", 0.9, matrix))
    assert a.kind == "pass"                                             # recorded only: no rule reads it yet
    assert (a.measures["colour_swaps"], a.measures["cells_wrong"], a.measures["corrected"]) == (7, 9, 4)
    assert "confusion" not in a.measures


def test_no_seed_location_or_photo_is_kept_in_the_measures():
    a = sd.assess(_engine(matrix={"status": "ok", "px_per_cell": 12.0, "points": [[1, 2, 3, 4]]},
                          capture_quality={"mean_brightness": 120.0, "hints": ["x"]}))
    assert "seed" not in str(a.measures) and "points" not in a.measures and "hints" not in a.measures
    assert a.measures["px_per_cell"] == 12.0 and a.measures["mean_brightness"] == 120.0


# ── The ladder ───────────────────────────────────────────────────────────────

def _photo(reason=sd.PHOTO_SOFT, **m):
    return sd.Attempt("photo", reason, m)


def _label(reason=sd.COLOURS_MISSING, pattern_id=None, **m):
    return sd.Attempt("label", reason, m, pattern_id=pattern_id)


def _pass(score=0.9):
    return sd.Attempt("pass", "", {"score": score}, label_id=123, pattern_id=7)


def test_a_good_first_photo_is_registered():
    d = sd.decide(_pass(), ACTIVE, [])
    assert d.final and d.state == scan_result.REGISTERED and d.reason is None and d.try_no == 1


def test_a_photo_problem_asks_again_then_ends_with_a_reason_on_the_last_try():
    first = sd.decide(_photo(), None, [])
    assert not first.final and first.reason == sd.PHOTO_SOFT and first.try_no == 1
    second = sd.decide(_photo(sd.PHOTO_DARK), None, [_photo()])
    assert not second.final and second.try_no == 2
    last = sd.decide(_photo(), None, [_photo(), _photo(sd.PHOTO_DARK)])
    assert last.final and last.try_no == sd.MAX_TRIES
    assert last.state == scan_result.NOT_CONFIRMED and last.reason == sd.NO_CLEAR_PHOTO


def test_three_photos_with_no_label_say_so():
    nf = sd.LABEL_NOT_FOUND
    last = sd.decide(_photo(nf), None, [_photo(nf), _photo(nf)])
    assert last.final and last.reason == sd.LABEL_NOT_FOUND


def test_a_label_problem_is_final_when_it_repeats():
    weak = sd.COLOURS_UNREADABLE
    first = sd.decide(_label(weak, chroma_separation=0.08), None, [])
    assert not first.final and first.reason == weak
    again = sd.decide(_label(weak, chroma_separation=0.09), None, [_label(weak, chroma_separation=0.08)])
    assert again.final and again.try_no == 2
    assert again.state == scan_result.NOT_CONFIRMED and again.reason == weak


def test_no_colour_at_all_is_final_on_the_first_photo():
    first = sd.decide(_label(sd.COLOURS_MISSING, chroma_separation=0.02), None, [])
    assert first.final and first.try_no == 1
    assert first.state == scan_result.NOT_CONFIRMED and first.reason == sd.COLOURS_MISSING


@pytest.mark.parametrize("flag, reason", [("is_very_dark", sd.PHOTO_DARK), ("is_low_light", sd.PHOTO_DARK),
                                          ("is_overexposed", sd.PHOTO_GLARE)])
def test_no_colour_in_the_dark_or_under_glare_is_a_photo_problem(flag, reason):
    a = sd.assess(_engine("COUNTERFEIT", 0.0, {"status": "colour_missing", "chroma_separation": 0.02},
                          seed=None, retake_requested=True, retake_reasons=[flag]))
    assert (a.kind, a.reason) == ("photo", reason)


def test_a_label_problem_that_changes_between_photos_waits_for_the_last_try():
    a, b = _label(sd.COLOURS_UNREADABLE, chroma_separation=0.03), _label(sd.COLOURS_UNREADABLE, chroma_separation=0.10)
    assert not sd.decide(b, None, [a]).final                                     # 0.07 apart: not the same print
    last = sd.decide(_photo(), None, [a, b])
    assert last.final and last.reason == sd.COLOURS_UNREADABLE                     # the most telling reason seen


def test_a_print_mismatch_repeats_only_on_the_same_code_with_a_similar_score():
    one = _label(sd.PRINT_MISMATCH, pattern_id=7, score=0.50, engine_verdict="SUSPICIOUS")
    same = _label(sd.PRINT_MISMATCH, pattern_id=7, score=0.55, engine_verdict="COUNTERFEIT")
    other = _label(sd.PRINT_MISMATCH, pattern_id=8, score=0.52)
    final = sd.decide(same, ACTIVE, [one])
    assert final.final and final.reason == sd.PRINT_MISMATCH and final.verdict == "COUNTERFEIT"
    assert not sd.decide(other, ACTIVE, [one]).final


def test_after_a_doubt_only_a_clearly_good_photo_passes():
    doubt = [_label(sd.PRINT_MISMATCH, pattern_id=7, score=0.45)]
    near = sd.decide(_pass(0.67), ACTIVE, doubt, line=0.65)
    assert not near.final and near.attempt.kind == "label"                          # held, asked again
    assert near.attempt.reason == sd.PRINT_MISMATCH
    clear = sd.decide(_pass(0.80), ACTIVE, doubt, line=0.65)
    assert clear.final and clear.state == scan_result.REGISTERED
    # Just over the line, close to a doubt just under it: the same borderline print, so final.
    close = sd.decide(_pass(0.67), ACTIVE, [_label(sd.PRINT_MISMATCH, pattern_id=7, score=0.60)], line=0.65)
    assert close.final and close.state == scan_result.NOT_CONFIRMED and close.attempt.kind == "label"
    # A photo problem earlier is no doubt about the label.
    assert sd.decide(_pass(0.67), ACTIVE, [_photo()], line=0.65).state == scan_result.REGISTERED


def test_nothing_ever_moves_a_doubt_up_on_the_last_try():
    doubt = [_label(sd.PRINT_MISMATCH, pattern_id=7, score=0.60), _photo()]
    last = sd.decide(_pass(0.68), ACTIVE, doubt, line=0.65)
    assert last.final and last.state == scan_result.NOT_CONFIRMED and last.reason == sd.PRINT_MISMATCH


@pytest.mark.parametrize("reason", [sd.COLOURS_UNREADABLE, sd.PRINT_PALE, sd.PRINT_MISMATCH])
def test_one_doubtful_photo_among_poor_ones_is_never_a_copy_answer(reason):
    """28 Dec: a doubt on one photo, with the other two only dark or empty, ended as "Copy suspected"
    on that single photo. Wherever the doubtful photo falls among the three, the scan ends as
    "couldn't get a clear photo"."""
    doubt = _label(reason, pattern_id=7, chroma_separation=0.08, score=0.5)
    dark, empty = _photo(sd.PHOTO_DARK), _photo(sd.LABEL_NOT_FOUND)
    for history, last in (([doubt, dark], empty), ([dark, doubt], empty), ([dark, empty], doubt)):
        d = sd.decide(last, ACTIVE, history)
        assert d.final and d.try_no == sd.MAX_TRIES
        assert d.state == scan_result.NOT_CONFIRMED and d.reason == sd.NO_CLEAR_PHOTO


def test_two_doubtful_photos_with_a_poor_one_between_still_end_as_the_doubt():
    first = _label(sd.COLOURS_UNREADABLE, chroma_separation=0.08)
    last = sd.decide(_label(sd.PRINT_PALE), ACTIVE, [first, _photo(sd.PHOTO_DARK)])
    assert last.final and last.state == scan_result.NOT_CONFIRMED and last.reason == sd.PRINT_PALE


def test_a_score_exactly_on_the_margin_counts_as_clearly_good():
    doubt = [_label(sd.PRINT_MISMATCH, pattern_id=7, score=0.45)]
    on_it = sd.decide(_pass(0.7000), ACTIVE, doubt, line=0.65)            # 0.65 + 0.05, as stored to 4 places
    assert on_it.final and on_it.state == scan_result.REGISTERED
    assert not sd.decide(_pass(0.6999), ACTIVE, doubt, line=0.65).final


def test_registry_facts_are_final_at_once_even_on_a_poor_photo():
    for status, state, reason in ((codes.VOIDED, scan_result.WITHDRAWN, sd.WITHDRAWN),
                                  (codes.RELEASED, scan_result.NOT_ACTIVE, sd.NOT_ACTIVE)):
        d = sd.decide(sd.Attempt("photo", sd.PHOTO_SOFT, {}, label_id=123, pattern_id=7),
                      {"id": 7, "status": status}, [])
        assert d.final and d.state == state and d.reason == reason
    no_code = sd.decide(sd.Attempt("no_code", sd.NOT_ISSUED, {}), None, [])
    assert no_code.final and no_code.state == scan_result.NOT_REGISTERED
    unknown_seed = sd.decide(sd.Attempt("pass", "", {"score": 0.9}, label_id=999), None, [])
    assert unknown_seed.final and unknown_seed.state == scan_result.NOT_REGISTERED


def test_an_app_without_sessions_gets_the_old_answers():
    assert sd.decide(_label(), None, [], single=True).final                       # a label problem: final at once
    assert not sd.decide(_photo(), None, [], single=True).final                   # a photo problem: retake, always
    many = [_photo(), _photo(), _photo()]
    assert not sd.decide(_photo(), None, many[:0], single=True).final


def test_many_checks_still_comes_through():
    d = sd.decide(_pass(), ACTIVE, [], prior_scans=scan_result.MANY_CHECKS)
    assert d.many_checks is True
