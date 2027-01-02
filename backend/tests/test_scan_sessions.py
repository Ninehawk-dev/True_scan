"""/api/verify with the phone's scan session: several photos of one scan, one answer, one reason."""
import io
import itertools
import os
from datetime import datetime, timedelta
from unittest import mock

import pytest

import app as app_module
import classic_reader
import cdp_engine
import codes
import config
import scan_attempts
import scan_result
import worker
from tests.test_matrix_verify import _run

SESSION = "sess_ABCDEFGH12345678"


_PHOTOS = itertools.count()


def _post(world, results, session=SESSION, qr_token=None, photo=None):
    """Send one photo per engine result, in order, all in one scan session. Returns the answers.
    Each is a different file, as two photos always are, unless `photo` gives the bytes to send."""
    answers = []
    for result in results:
        data = {"session_id": session} if session else {}
        if qr_token:
            data["qr_token"] = qr_token
        content = photo if photo is not None else b"jpeg-%d" % next(_PHOTOS)
        with mock.patch.object(app_module, "verify_pattern", return_value=result) as engine, \
                mock.patch.object(app_module, "upload_to_cloudinary", return_value={"secure_url": "/x", "public_id": "x"}):
            answer = world.client.post("/api/verify", data=data, files={"captured": ("c.jpg", content, "image/jpeg")})
            answer.engine_ran = engine.called
            answers.append(answer)
    return answers


def _scored(seed, verdict="AUTHENTIC", confidence=0.9):
    return {"verdict": verdict, "confidence": confidence, "seed_recovered": seed, "label_format": "NH-C1",
            "scores": {"moire": .9, "color": .5, "correlation": 1.0, "gradient": .8}, "weights": {},
            "aligned_filename": "a.png", "roi_filename": "r.png", "dm_diagnostic": {},
            "matrix": {"status": "ok", "points": [[1, 0, 3, 2]], "chroma_separation": 0.2}}


def _grey(chroma=0.02):
    return {"verdict": "COUNTERFEIT", "confidence": 0.0, "seed_recovered": None, "label_format": "NH-C1",
            "scores": {"moire": 0.0, "color": 0.0, "correlation": 0.0, "gradient": 0.0}, "weights": {},
            "aligned_filename": None, "dm_diagnostic": {}, "retake_requested": False,
            "matrix": {"status": "colour_missing", "chroma_separation": chroma}}


def _soft(seed):
    result = _scored(seed, confidence=0.4, verdict="COUNTERFEIT")
    result.update(retake_requested=True, retake_reasons=["is_blurry"])
    result["matrix"]["pattern_blur_blocks"] = 0.8
    return result


NO_LABEL = {"verdict": "UNABLE_TO_VERIFY", "error": "No label found", "dm_diagnostic": {"failure_reason": "no_label"}}


def _weak(chroma=0.08):
    """Grids found, colour weak, cells unreadable: a doubt about the label, held for another photo."""
    result = _grey(chroma)
    result["matrix"]["status"] = "grids_unreadable"
    result["retake_requested"] = True
    return result


def test_a_black_and_white_copy_is_answered_on_the_first_photo(world, db):
    (first,) = _post(world, [_grey(0.020)])
    body = first.json()
    assert body["state"] == scan_result.NOT_CONFIRMED and body["reason"] == "colours_missing"
    assert body["pattern_id"] is None and body["shape"] is None
    stored = db.verifications.find_one({"id": body["id"]})
    assert stored["reason"] == "colours_missing" and stored["session_try"] == 1
    tries = list(db.scan_attempts.find({"session_id": SESSION}).sort("id", 1))
    assert [t["outcome"] for t in tries] == ["answered"]
    assert tries[0]["verification_id"] == body["id"] and tries[0]["measures"]["chroma_separation"] == 0.02


def test_a_colour_copy_is_answered_on_its_second_photo(world, db):
    """One photo of an original can read its reference colours as wrong as a copy's (27 Dec 11:58:59),
    so a copy is asked for a second photo, which reads the same. The next photo is a new scan."""
    row = _run(world, db)[0]
    copy = _weak(0.055)
    copy["matrix"].update(pilot_mismatch=4, unread=32)
    held, first, second = _post(world, [copy, copy, _scored(codes.seed_of(row))])
    assert held.json()["retake_requested"] is True and held.json()["reason"] == "colours_unreadable"
    body = first.json()
    assert body["state"] == scan_result.NOT_CONFIRMED and body["reason"] == "colours_unreadable"
    assert second.json()["state"] == scan_result.REGISTERED                 # the original: a new scan
    assert db.verifications.find_one({"id": body["id"]})["session_try"] == 2


def test_no_colour_on_a_dark_photo_asks_for_another_photo(world, db):
    dark = _grey(0.02)
    dark.update(retake_requested=True, retake_reasons=["is_very_dark"])
    (first,) = _post(world, [dark])
    assert first.json()["retake_requested"] is True and first.json()["reason"] == "photo_dark"


def test_weak_colour_that_repeats_ends_on_the_second_photo(world, db):
    first, second = _post(world, [_weak(0.08), _weak(0.09)])
    assert first.json() == {"retake_requested": True, "retake_reasons": [], "reason": "colours_unreadable",
                            "try": 1, "max_tries": 3}
    body = second.json()
    assert body["state"] == scan_result.NOT_CONFIRMED and body["reason"] == "colours_unreadable"
    assert db.verifications.find_one({"id": body["id"]})["session_try"] == 2


def test_the_same_photo_sent_again_is_not_a_second_look_at_the_label(world, db):
    """28 Dec: the app's "Try this photo again" re-sent the file. Its doubt "repeated", and one photo
    of an original ended as "Copy suspected". The same file gets the same answer and uses no try."""
    row = _run(world, db)[0]
    first, again, once_more = _post(world, [_weak(0.08)] * 3, photo=b"the very same file")
    asked = {"retake_requested": True, "retake_reasons": [], "reason": "colours_unreadable", "try": 1, "max_tries": 3}
    assert first.json() == asked and again.json() == asked and once_more.json() == asked
    assert first.engine_ran and not again.engine_ran
    assert db.scan_attempts.count_documents({}) == 1 and db.verifications.count_documents({}) == 0
    # A new photo is still judged: a clean one of the original registers.
    (fresh,) = _post(world, [_scored(codes.seed_of(row))])
    assert fresh.json()["state"] == scan_result.REGISTERED


def test_two_photos_in_the_same_second_are_two_files(world, db, monkeypatch):
    """The capture was named by the second, so a scan could be judged on another shopper's photo."""
    seen = []
    monkeypatch.setattr(app_module, "cleanup_old_uploads", lambda: None)

    def engine(path, **_):
        with open(path, "rb") as f:
            seen.append((path, f.read()))
        return _grey(0.020)

    for content in (b"photo one", b"photo two"):
        with mock.patch.object(app_module, "verify_pattern", side_effect=engine), \
                mock.patch.object(app_module, "upload_to_cloudinary", return_value={"secure_url": "/x", "public_id": "x"}), \
                mock.patch.object(app_module, "datetime") as clock:
            clock.now.return_value = datetime(2026, 12, 28, 10, 0, 0)
            clock.utcnow.side_effect = datetime.utcnow
            world.client.post("/api/verify", files={"captured": ("c.jpg", content, "image/jpeg")})
    assert [content for _, content in seen] == [b"photo one", b"photo two"]
    assert seen[0][0] != seen[1][0]


def test_a_photo_over_the_size_limit_is_refused_before_the_engine_opens_it(world, db, monkeypatch):
    monkeypatch.setattr(app_module, "MAX_SCAN_BYTES", 1000)
    (answer,) = _post(world, [_grey(0.020)], photo=b"x" * 1001)
    assert answer.status_code == 413 and not answer.engine_ran
    assert os.listdir(config.UPLOADS_DIR) == [] and db.scan_attempts.count_documents({}) == 0


def test_an_image_with_more_pixels_than_any_phone_sends_is_refused(world, db, monkeypatch):
    import cv2
    import numpy as np
    ok, png = cv2.imencode(".png", np.zeros((300, 400, 3), np.uint8))
    monkeypatch.setattr(app_module, "MAX_SCAN_PIXELS", 300 * 400 - 1)
    (answer,) = _post(world, [_grey(0.020)], photo=png.tobytes())
    assert answer.status_code == 413 and not answer.engine_ran
    monkeypatch.setattr(app_module, "MAX_SCAN_PIXELS", 300 * 400)
    (answer,) = _post(world, [_grey(0.020)], photo=png.tobytes())
    assert answer.status_code == 200 and answer.engine_ran


def test_a_colour_labels_number_read_from_the_older_format_names_no_code(world, db):
    """A colour-matrix label's number is printed in its grids, readable by anyone. A print in the
    older two-code format carrying that number scored against a pattern made from the number
    alone, with no server key, and was answered Registered for the colour label."""
    row = _run(world, db)[0]
    forged = _scored(codes.seed_of(row))
    forged.update(label_format="classic", matrix=None)
    (answer,) = _post(world, [forged])
    body = answer.json()
    assert body["state"] == scan_result.NOT_REGISTERED and body["pattern_id"] is None
    assert db.patterns.find_one({"id": row["id"]})["status"] == row["status"]      # the real label is untouched
    # The same number read from the label's own grids still registers.
    (real,) = _post(world, [_scored(codes.seed_of(row))])
    assert real.json()["state"] == scan_result.REGISTERED


def test_an_unissued_code_is_not_stored_against_the_label_an_earlier_photo_named(world, db):
    """A soft photo of label A, then a photo that reads cleanly as a code nobody issued: the
    "Unregistered" answer belongs to no label, not to A."""
    row = _run(world, db)[0]
    never_issued = {"verdict": "COUNTERFEIT", "confidence": 0.0, "seed_recovered": None, "label_format": "NH-C1",
                    "scores": {}, "weights": {}, "aligned_filename": None, "dm_diagnostic": {},
                    "matrix": {"status": "unknown_id", "chroma_separation": 0.2}}
    soft, answer = _post(world, [_soft(codes.seed_of(row)), never_issued])
    assert soft.json()["retake_requested"] is True
    body = answer.json()
    assert body["state"] == scan_result.NOT_REGISTERED
    assert body["pattern_id"] is None and body["product"] is None
    assert db.verifications.find_one({"id": body["id"]})["pattern_id"] is None


# A photo that can't be decoded, after a photo that named a label: whose is it?

def _cells(row, right=1.0, read=130):
    """What an undecodable photo of this label shows: `read` cells read, this share of them right."""
    import matrix_keys
    shown = [{-1: "R", 0: "G", 1: "B"}[value] for grid in matrix_keys.grids(codes.seed_of(row), row["matrix_key_version"])
             for line in grid for value in line]
    return "".join("?" if i >= read else c if (i * 0.6180339887) % 1 < right else {"R": "G", "G": "B", "B": "R"}[c]
                   for i, c in enumerate(shown))


def _unread_copy(cells):
    result = _weak(0.06)
    result["matrix"].update(pilot_mismatch=4, unread=60)
    return dict(result, read_cells=cells)


def test_an_unread_copy_of_a_second_label_is_not_held_against_the_first(world, db):
    """28 Dec 12:51: a photo of one label was stored against the label photographed before it. Here label 1 is an
    original; the copy is of label 2."""
    one, two = _run(world, db, quantity=2)
    _post(world, [_scored(codes.seed_of(one))], session="sess_earlier_buyer")
    copy = _unread_copy(_cells(two, 0.9))
    soft, first, second = _post(world, [_soft(codes.seed_of(one)), copy, copy])
    assert soft.json()["try"] == 1
    assert first.json()["retake_requested"] is True and first.json()["try"] == 1       # a scan of its own
    body = second.json()
    assert (body["state"], body["reason"]) == (scan_result.NOT_CONFIRMED, "colours_unreadable")
    assert body["pattern_id"] is None and body["product"] is None and body["pattern_serial"] is None
    assert db.verifications.find_one({"id": body["id"]})["pattern_id"] is None
    assert db.patterns.find_one({"id": one["id"]})["status"] == codes.IN_MARKET        # the original stays clean


def test_a_doubt_about_one_label_is_not_repeated_by_an_unread_photo_of_another(world, db):
    one, two = _run(world, db, quantity=2)
    weak = _scored(codes.seed_of(one))
    weak["matrix"].update(unread=37, pilot_mismatch=1, chroma_separation=0.07)
    doubt, other = _post(world, [weak, _unread_copy(_cells(two, 0.9))])
    assert doubt.json()["reason"] == other.json()["reason"] == "colours_unreadable"
    assert other.json()["retake_requested"] is True                     # it used to end as "Copy suspected" here


def test_an_unread_copy_of_the_same_label_is_still_stored_against_it(world, db):
    row = _run(world, db)[0]
    _, answer = _post(world, [_soft(codes.seed_of(row)), _unread_copy(_cells(row, 0.7))])
    (final,) = _post(world, [_unread_copy(_cells(row, 0.7))])
    body = final.json()
    assert answer.json()["retake_requested"] is True
    assert body["reason"] == "colours_unreadable" and body["pattern_id"] == row["id"]
    stored = db.verifications.find_one({"id": body["id"]})
    assert "read_cells" not in stored and "read_cells" not in stored["matrix"] and "read_cells" not in str(body)


def test_a_copy_answer_names_no_label_when_the_photo_cannot_tell_which(world, db):
    row = _run(world, db)[0]
    _, grey = _post(world, [_soft(codes.seed_of(row)), _grey(0.02)])              # black and white: no cells to compare
    assert grey.json()["reason"] == "colours_missing" and grey.json()["pattern_id"] is None
    # A poor photo makes no claim about a label: it still belongs to the scan of the label named before.
    *_, last = _post(world, [_soft(codes.seed_of(row)), NO_LABEL, NO_LABEL], session="sess_poor_photos_1")
    assert last.json()["reason"] == "no_clear_photo" and last.json()["pattern_id"] == row["id"]


@pytest.mark.parametrize("right, read, same", [(1.0, 192, True), (0.66, 150, True), (0.56, 150, True), (0.42, 150, False), (0.33, 190, False), (1.0, 30, None)])
def test_the_cells_of_an_unread_photo_say_whether_it_shows_this_label(world, db, right, read, same):
    import matrix_keys
    row = _run(world, db)[0]
    assert matrix_keys.shows_label(_cells(row, right, read), codes.seed_of(row), row["matrix_key_version"]) is same
    assert matrix_keys.shows_label(None, codes.seed_of(row), row["matrix_key_version"]) is None


def test_soft_photos_of_a_real_label_end_as_could_not_verify_never_as_a_copy(world, db):
    row = _run(world, db)[0]
    seed = codes.seed_of(row)
    answers = _post(world, [_soft(seed), _soft(seed), _soft(seed)])
    assert [a.json().get("try") for a in answers[:2]] == [1, 2]
    last = answers[2].json()
    assert last["state"] == scan_result.NOT_CONFIRMED and last["reason"] == "no_clear_photo"
    assert last["pattern_id"] == row["id"]                       # the code was named, its print not judged
    assert db.patterns.find_one({"id": row["id"]})["status"] == codes.PRINTED_OK


def test_a_soft_photo_then_a_good_one_is_registered(world, db):
    row = _run(world, db)[0]
    seed = codes.seed_of(row)
    soft, good = _post(world, [_soft(seed), _scored(seed)])
    assert soft.json()["retake_requested"] is True and soft.json()["reason"] == "photo_soft"
    assert good.json()["state"] == scan_result.REGISTERED and good.json()["reason"] is None
    assert db.patterns.find_one({"id": row["id"]})["status"] == codes.IN_MARKET


def test_after_a_final_answer_the_next_photo_starts_a_new_scan(world, db):
    row = _run(world, db)[0]
    seed = codes.seed_of(row)
    answers = _post(world, [_weak(), _weak(), _scored(seed)])
    assert answers[1].json()["reason"] == "colours_unreadable"
    assert answers[2].json()["state"] == scan_result.REGISTERED   # no doubt carried over


def _doubted(seed, score=0.5):
    """A decoded label whose print did not match: a doubt about that label, held for another photo."""
    return _scored(seed, verdict="SUSPICIOUS", confidence=score)


def test_a_doubt_about_one_label_is_not_held_against_the_next_label(world, db):
    """22 Dec 12:11: a copy of one label, then another label, in one phone session. The second
    label is a scan of its own: a pass just over the line counts, and it starts at try 1."""
    first_row, second_row = _run(world, db, quantity=2)
    just_over = _scored(codes.seed_of(second_row), confidence=0.66)      # passes, but not "clearly good"
    doubt, answer = _post(world, [_doubted(codes.seed_of(first_row)), just_over])
    assert doubt.json()["retake_requested"] is True and doubt.json()["reason"] == "print_mismatch"
    body = answer.json()
    assert body["state"] == scan_result.REGISTERED and body["pattern_id"] == second_row["id"]
    assert db.verifications.find_one({"id": body["id"]})["session_try"] == 1
    # The first label's photo is still kept, against its own label.
    kept = db.scan_attempts.find_one({"session_id": SESSION, "outcome": "retake"})
    assert kept["pattern_id"] == first_row["id"]


def test_a_doubt_about_the_same_label_still_needs_a_clearly_good_photo(world, db):
    row = _run(world, db)[0]
    seed = codes.seed_of(row)
    doubt, answer = _post(world, [_doubted(seed), _scored(seed, confidence=0.66)])
    assert doubt.json()["retake_requested"] is True
    # The pass just over the line is not taken: the doubt stands and another photo is asked for.
    assert answer.json() == {"retake_requested": True, "retake_reasons": [], "reason": "print_mismatch",
                             "try": 2, "max_tries": 3}


def test_another_label_gets_its_own_three_tries(world, db):
    first_row, second_row = _run(world, db, quantity=2)
    a, b = codes.seed_of(first_row), codes.seed_of(second_row)
    answers = _post(world, [_soft(a), _soft(a), _soft(b), _soft(b)])
    assert [x.json().get("try") for x in answers] == [1, 2, 1, 2]          # not ended at the third photo


# ── One mark: the QR a scan was started from, and the SecureCode in the photo ──

def test_a_scan_started_from_the_labels_own_qr_is_answered_as_usual(world, db):
    row = _run(world, db)[0]
    (answer,) = _post(world, [_scored(codes.seed_of(row))], qr_token=codes.token_of(row))
    body = answer.json()
    assert body["state"] == scan_result.REGISTERED and body["reason"] is None
    stored = db.verifications.find_one({"id": body["id"]})
    assert stored["via_qr"] is True and stored["qr_pattern_id"] is None


def test_a_qr_from_one_label_and_a_securecode_from_another_are_not_confirmed(world, db):
    qr_row, code_row = _run(world, db, quantity=2)
    (answer,) = _post(world, [_scored(codes.seed_of(code_row))], qr_token=codes.token_of(qr_row).lower())
    body = answer.json()
    assert body["state"] == scan_result.NOT_CONFIRMED and body["reason"] == "codes_differ"
    assert body["pattern_id"] == code_row["id"]
    stored = db.verifications.find_one({"id": body["id"]})
    assert stored["via_qr"] is False and stored["qr_pattern_id"] == qr_row["id"]
    # Neither label is marked as reaching a shopper, and neither is flagged as copied for it.
    assert {r["status"] for r in db.patterns.find({"id": {"$in": [qr_row["id"], code_row["id"]]}})} == {codes.PRINTED_OK}


def test_codes_that_differ_end_the_scan_even_on_a_photo_that_would_be_a_retake(world, db):
    qr_row, code_row = _run(world, db, quantity=2)
    (answer,) = _post(world, [_soft(codes.seed_of(code_row))], qr_token=codes.token_of(qr_row))
    assert answer.json()["state"] == scan_result.NOT_CONFIRMED and answer.json()["reason"] == "codes_differ"


def test_a_token_that_names_no_label_changes_nothing(world, db):
    row = _run(world, db)[0]
    seed = codes.seed_of(row)
    for token in ("AAAAAAAAAAAAAAAAAAAA", "<script>", "x" * 64):
        (answer,) = _post(world, [_scored(seed)], session=None, qr_token=token)
        assert answer.json()["state"] == scan_result.REGISTERED, token
        assert db.verifications.find_one({"id": answer.json()["id"]})["via_qr"] is None


def test_a_withdrawn_code_stays_withdrawn_whatever_qr_started_the_scan(world, db):
    qr_row, code_row = _run(world, db, quantity=2)
    db.patterns.update_one({"id": code_row["id"]}, {"$set": {"status": codes.BLOCKED}})
    (answer,) = _post(world, [_scored(codes.seed_of(code_row))], qr_token=codes.token_of(qr_row))
    assert answer.json()["state"] == scan_result.WITHDRAWN and answer.json()["reason"] == "withdrawn"


def test_a_photo_that_names_no_label_is_not_judged_against_the_qr(world, db):
    row = _run(world, db)[0]
    (answer,) = _post(world, [NO_LABEL], qr_token=codes.token_of(row))
    assert answer.json()["retake_requested"] is True and answer.json()["reason"] == "label_not_found"


def test_photos_with_no_label_are_retakes_in_a_session_and_end_after_three(world, db):
    answers = _post(world, [NO_LABEL, NO_LABEL, NO_LABEL])
    assert [a.status_code for a in answers] == [200, 200, 200]
    assert answers[0].json()["reason"] == "label_not_found" and answers[0].json()["try"] == 1
    last = answers[2].json()
    assert last["state"] == scan_result.NOT_CONFIRMED and last["reason"] == "label_not_found"
    assert last["pattern_id"] is None
    assert db.verifications.find_one({"id": last["id"]})["label_format"] is None


def test_an_app_without_sessions_is_answered_as_before(world, db):
    (unread,) = _post(world, [NO_LABEL], session=None)
    assert unread.status_code == 422
    assert db.scan_attempts.find_one({})["outcome"] == "unreadable"       # still counted
    (grey,) = _post(world, [_grey()], session=None)
    assert grey.json()["state"] == scan_result.NOT_CONFIRMED and grey.json()["reason"] == "colours_missing"


def test_a_file_that_is_not_a_photo_is_refused_and_not_counted(world, db):
    bad = {"verdict": "UNABLE_TO_VERIFY", "error": "Cannot load image: x", "dm_diagnostic": {}}
    (answer,) = _post(world, [bad])
    assert answer.status_code == 422 and db.scan_attempts.count_documents({}) == 0


def test_a_malformed_session_id_is_ignored(world, db):
    (answer,) = _post(world, [_grey()], session="<script>")
    assert answer.json()["state"] == scan_result.NOT_CONFIRMED            # judged alone, as an old app
    assert db.scan_attempts.find_one({})["session_id"] is None


def test_the_public_answer_never_carries_scores_or_measures(world, db):
    row = _run(world, db)[0]
    answers = _post(world, [_soft(codes.seed_of(row)), _scored(codes.seed_of(row))])
    for a in answers:
        for leaked in ("measures", "score", "scores", "chroma_separation", "seed_recovered", "confidence"):
            assert leaked not in a.json()


def test_photos_far_apart_in_time_are_separate_scans(world, db):
    _post(world, [_weak()])
    db.scan_attempts.update_many({}, {"$set": {"created_at": datetime.utcnow() - timedelta(minutes=30)}})
    (second,) = _post(world, [_weak()])
    assert second.json()["retake_requested"] is True and second.json()["try"] == 1


def test_old_attempts_are_removed_by_the_worker(world, db):
    _post(world, [_grey()])
    db.scan_attempts.update_many({}, {"$set": {"created_at": datetime.utcnow() - timedelta(days=scan_attempts.KEEP_DAYS + 1)}})
    _post(world, [_grey()], session="another_session_1")
    assert worker.HANDLERS["scans.clear_old_attempts"]({}) == {"removed": 1}
    assert db.scan_attempts.count_documents({}) == 1


# ── The picture of a photo that was sent back ────────────────────────────────

def _phone_jpeg(turn=6):
    """A photo as a phone writes it: rotated by a flag, with a colour profile, the place it was taken, and
    a second picture after the first."""
    import numpy as np
    from PIL import Image
    picture = Image.fromarray(np.random.default_rng(1).integers(0, 255, (48, 64, 3), np.uint8))
    exif = Image.Exif()
    exif[0x0112] = turn
    exif[0x010F] = "PhoneMaker"
    exif.get_ifd(0x8825)[2] = (19.0, 4.0, 30.0)
    out = io.BytesIO()
    picture.save(out, "JPEG", quality=90, exif=exif, icc_profile=b"a display profile", comment=b"at home")
    return out.getvalue() + b"\xff\xd8second picture, its own place\xff\xd9"


def _stored(row):
    with open(scan_attempts.private_file_path(row["photo"]), "rb") as f:
        return f.read()


def test_the_picture_of_a_photo_that_was_sent_back_is_kept_privately(world, db, monkeypatch):
    """2 Jan: 20 of 72 live photos were gone, all of them photos the shopper was asked to take again."""
    monkeypatch.setattr(scan_attempts, "MIN_FREE_BYTES", 0)
    row = _run(world, db)[0]
    (asked,) = _post(world, [_weak()], photo=_phone_jpeg())
    (answered,) = _post(world, [_scored(codes.seed_of(row))], photo=_phone_jpeg(1))
    assert asked.json() == {"retake_requested": True, "retake_reasons": [], "reason": "colours_unreadable",
                            "try": 1, "max_tries": 3}                     # the shopper's answer is unchanged
    assert answered.json()["state"] == scan_result.REGISTERED
    kept, final = list(db.scan_attempts.find({}).sort("id", 1))
    name = f"retakes/retake_{kept['id']}.jpg"
    assert kept["photo"] == f"local-private://{name}" and _stored(kept) and "photo" not in final
    assert os.listdir(config.UPLOADS_DIR) == []                           # nothing left in the working folder
    for url in (f"/local-cdn/{name}", f"/{name}", f"/private_files/{name}", f"/local-cdn/../private_files/{name}"):
        assert world.client.get(url).content != _stored(kept), url


@pytest.mark.parametrize("turn", [1, 6])
def test_a_kept_picture_measures_the_same_and_says_nothing_about_the_place(tmp_path, turn):
    import cv2
    import numpy as np
    from PIL import Image
    sent = _phone_jpeg(turn)
    plain, ext = scan_attempts.plain_photo(sent)
    assert ext == ".jpg"
    for name, data in (("sent.jpg", sent), ("plain.jpg", plain)):
        (tmp_path / name).write_bytes(data)
    # The engine opens photos with cv2: the same pixels, turned the same way.
    assert np.array_equal(cv2.imread(str(tmp_path / "sent.jpg")), cv2.imread(str(tmp_path / "plain.jpg")))
    with Image.open(io.BytesIO(plain)) as photo:
        assert photo.info["icc_profile"] == b"a display profile"
        assert photo.getexif().get(0x0112, 1) == turn and not photo.getexif().get_ifd(0x8825)
    for told in (b"PhoneMaker", b"at home", b"its own place"):
        assert told in sent and told not in plain


def test_a_picture_that_is_not_a_jpeg_is_kept_without_its_details():
    from PIL import Image, PngImagePlugin
    note = PngImagePlugin.PngInfo()
    note.add_text("Location", "at home")
    out = io.BytesIO()
    Image.new("RGB", (8, 6), (200, 30, 40)).save(out, "PNG", pnginfo=note)
    plain, ext = scan_attempts.plain_photo(out.getvalue())
    assert ext == ".png" and b"at home" in out.getvalue() and b"at home" not in plain
    with Image.open(io.BytesIO(plain)) as photo:
        assert photo.size == (8, 6) and photo.getpixel((3, 3)) == (200, 30, 40)


@pytest.mark.parametrize("trouble", ["full disk", "not a picture", "cut short"])
def test_a_picture_that_cannot_be_kept_never_changes_the_answer(world, db, monkeypatch, trouble):
    monkeypatch.setattr(scan_attempts, "MIN_FREE_BYTES", 2 ** 62 if trouble == "full disk" else 0)
    whole = _phone_jpeg()
    sent = {"full disk": whole, "not a picture": b"no picture at all", "cut short": whole[:900]}[trouble]
    (asked,) = _post(world, [_weak()], photo=sent)
    assert asked.status_code == 200 and asked.json()["reason"] == "colours_unreadable"
    assert "photo" not in db.scan_attempts.find_one({})
    assert not os.path.exists(os.path.join(config.DATA_DIR, "private_files", "retakes"))
    assert os.listdir(config.UPLOADS_DIR) == []


def test_kept_pictures_are_removed_with_their_rows(world, db, monkeypatch):
    monkeypatch.setattr(scan_attempts, "MIN_FREE_BYTES", 0)
    for session in ("session_old_1", "session_old_2", "session_old_3", "session_new_1"):
        _post(world, [_weak()], session=session, photo=_phone_jpeg())
    db.scan_attempts.update_many({"session_id": {"$ne": "session_new_1"}}, {
        "$set": {"created_at": datetime.utcnow() - timedelta(days=scan_attempts.KEEP_DAYS + 1)}})
    first, second, third, recent = [scan_attempts.private_file_path(r["photo"])
                                    for r in db.scan_attempts.find({}).sort("id", 1)]
    os.remove(second)                                                     # already gone: its row still goes
    real = os.remove

    def busy(path):
        if path == third:
            raise PermissionError("in use")
        real(path)

    with mock.patch.object(scan_attempts.os, "remove", side_effect=busy):
        assert worker.HANDLERS["scans.clear_old_attempts"]({}) == {"removed": 2}
    assert not os.path.exists(first) and os.path.exists(third) and os.path.exists(recent)
    assert worker.HANDLERS["scans.clear_old_attempts"]({}) == {"removed": 1}      # the next run tries again
    assert not os.path.exists(third) and os.path.exists(recent)
    assert [r["session_id"] for r in db.scan_attempts.find({})] == ["session_new_1"]


# ── The classic reader switch ────────────────────────────────────────────────

def test_the_classic_reader_runs_only_while_a_classic_label_is_active(world, db, monkeypatch):
    monkeypatch.setattr(config, "CLASSIC_LABELS", "auto")
    _run(world, db)                                                       # colour labels only
    assert classic_reader.apply() is False and cdp_engine.CLASSIC_READER is False
    db.patterns.insert_one({"id": 999, "label_format": "classic", "status": codes.IN_MARKET})
    classic_reader.forget()
    assert classic_reader.apply() is True
    db.patterns.update_one({"id": 999}, {"$set": {"status": codes.VOIDED}})
    classic_reader.forget()
    assert classic_reader.apply() is False
    db.patterns.insert_one({"id": 1000, "seed_hash": "x"})               # an old code: no format, no status
    classic_reader.forget()
    assert classic_reader.apply() is True


@pytest.mark.parametrize("mode, expected", [("on", True), ("off", False)])
def test_the_classic_reader_can_be_forced(world, db, monkeypatch, mode, expected):
    monkeypatch.setattr(config, "CLASSIC_LABELS", mode)
    assert classic_reader.apply() is expected


def test_with_the_classic_reader_off_a_photo_without_grids_is_answered_at_once(tmp_path, monkeypatch):
    import cv2
    import numpy as np
    path = str(tmp_path / "blank.png")
    cv2.imwrite(path, np.full((600, 600, 3), 235, np.uint8))
    monkeypatch.setattr(cdp_engine, "CLASSIC_READER", False)
    monkeypatch.setattr(cdp_engine, "extract_seed_from_image",
                        lambda *a, **k: (_ for _ in ()).throw(AssertionError("classic sweep ran")))
    result = cdp_engine.verify_pattern(path, uploads_dir=str(tmp_path))
    assert result["verdict"] == "UNABLE_TO_VERIFY" and result["dm_diagnostic"]["failure_reason"] == "no_label"


# ── The bench ────────────────────────────────────────────────────────────────

def test_every_bench_photo_is_kept_with_its_truth_even_when_refused(world, db, bench, monkeypatch):
    from tests.test_matrix_verify import _bench, _engine
    row = _run(world, db)[0]
    ok = _bench(world, monkeypatch, _engine(codes.seed_of(row), matrix={"status": "ok", "points": [[1, 0, 3, 2]]}),
                data={"truth": "original", "phone": "Moto Edge 60", "light": "daylight"})
    assert ok.status_code == 200, ok.text
    assert ok.json()["scan"]["truth_type"] == "original" and ok.json()["engine"]["correct"] is True
    grey = _bench(world, monkeypatch, _engine(None, verdict="COUNTERFEIT", matrix={"status": "colour_missing",
                                                                                 "chroma_separation": 0.02}),
                  data={"truth": "copy_bw", "phone": "Moto Edge 60"})
    assert grey.status_code == 422                                        # not fitted, but kept
    reprint = _bench(world, monkeypatch, _engine(codes.seed_of(row), matrix={"status": "ok"}), data={"truth": "reprint"})
    assert reprint.json()["engine"]["correct"] is None                    # neither right nor wrong to pass
    kept = bench.all("bench_photos")
    assert [k["bench"]["truth"] for k in kept] == ["original", "copy_bw", "reprint"]
    assert kept[0]["bench"]["phone"] == "Moto Edge 60" and kept[0]["pattern_id"] == row["id"]
    assert kept[1]["reason"] == "colours_missing" and kept[1]["bench"]["photo"].startswith("local-private://")
    assert [s["truth"] for s in bench.all("calibration_scans") if s["truth_type"] == "reprint"] == ["reprint"]
    # None of it is in the live MongoDB: the bench has a database of its own.
    assert db.scan_attempts.count_documents({}) == 0
    assert not {"calibration_scans", "calibration_grid_reads", "calibration_models"} & set(db.list_collection_names())

    summary = world.client.get("/api/calibration/bench", headers={"x-calibration-passcode": "pw"}).json()
    assert summary["total"] == 3
    assert summary["by_truth"]["copy_bw"]["kinds"] == {"label": 1}
    assert summary["by_truth"]["copy_bw"]["reasons"] == {"colours_missing": 1}
    assert summary["by_truth"]["original"]["kinds"] == {"pass": 1}
    assert summary["by_truth"]["original"]["measures"]["score"]["median"] == 0.9


def test_an_unknown_bench_truth_is_refused(world, db, bench, monkeypatch):
    from tests.test_matrix_verify import _bench, _engine
    answer = _bench(world, monkeypatch, _engine(None), data={"truth": "maybe"})
    assert answer.status_code == 422 and bench.all("bench_photos") == []


def test_without_a_bench_database_production_switches_calibration_off(world, db, monkeypatch):
    import bench_store
    monkeypatch.setattr(config, "CALIBRATION_PASSCODE", "pw")
    monkeypatch.setattr(config, "BENCH_DATABASE_URL", "")
    monkeypatch.setattr(config, "IS_PRODUCTION", True)
    bench_store.use(None)
    answer = world.client.get("/api/calibration/summary", headers={"x-calibration-passcode": "pw"})
    assert answer.status_code == 503 and "BENCH_DATABASE_URL" in answer.json()["detail"]
    # Publishing reads its model from the bench database, so it is off too.
    assert world.client.get("/api/publish/status", headers={"x-calibration-passcode": "pw"}).status_code == 503


def test_the_bench_store_keeps_documents_and_times(bench):
    from datetime import datetime as dt
    when = dt(2026, 12, 22, 9, 30)
    ident = bench.insert("calibration_checks", {"scores": {"moire": 0.5}, "created_at": when})
    assert bench.get("calibration_checks", ident) == {"id": ident, "scores": {"moire": 0.5}, "created_at": when}
    assert bench.update("calibration_checks", ident, {"serial": "S-1"}) is True
    assert bench.get("calibration_checks", ident)["serial"] == "S-1"
    bench.put("calibration_models", 1, {"kind": "threshold", "updated_at": when})
    bench.put("calibration_models", 1, {"kind": "weights", "updated_at": when})
    assert [m["kind"] for m in bench.all("calibration_models")] == ["weights"]
    assert bench.delete("calibration_checks", ident) is True and bench.get("calibration_checks", ident) is None
    with pytest.raises(ValueError):
        bench.all("patterns")                       # only its own tables, never anything else

def test_the_brand_sees_why_a_scan_was_not_confirmed(world, db):
    brand = world.brand()
    admin = world.account("brand_admin", brand_id=brand)
    now = datetime.utcnow()
    db.verifications.insert_many([
        {"id": 901, "brand_id": brand, "pattern_id": None, "verdict": "COUNTERFEIT", "confidence": 0.0,
         "created_at": now, "reason": "colours_missing", "session_try": 2},
        {"id": 902, "brand_id": brand, "pattern_id": None, "verdict": "SUSPICIOUS", "confidence": 0.5,
         "created_at": now - timedelta(minutes=1)},
    ])
    rows = world.client.get("/api/brand/scans", headers=admin).json()["scans"]
    assert [(r["id"], r["reason"], r["session_try"]) for r in rows] == [(901, "colours_missing", 2), (902, None, None)]
    detail = world.client.get("/api/brand/scans/901", headers=admin).json()
    assert detail["reason"] == "colours_missing" and detail["session_try"] == 2
    assert detail["cells"] is None                                   # no grid read on this scan
    # A decoded colour label carries the map of which cells misread; a malformed one is not passed on.
    cells = "." * 100 + "x?" + ":" * 90
    db.verifications.update_one({"id": 901}, {"$set": {"matrix": {"status": "ok", "cells": cells}}})
    assert world.client.get("/api/brand/scans/901", headers=admin).json()["cells"] == cells
    db.verifications.update_one({"id": 901}, {"$set": {"matrix": {"status": "ok", "cells": "..x"}}})
    assert world.client.get("/api/brand/scans/901", headers=admin).json()["cells"] is None
