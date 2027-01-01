"""Scan history: a label whose scans, taken together, point at copies is flagged, and the brand can act."""
from datetime import datetime, timedelta

import cv2
import numpy as np

import audit
import codes
import scan_attempts
import scan_history
import scan_result
from database import get_next_id
from tests.test_matrix_verify import _run
from tests.test_scan_sessions import NO_LABEL, _post, _scored


def _copy(seed):
    """A colour copy of a real label: its number still reads, its colours read like a copy's (22 Dec)."""
    result = _scored(seed, confidence=0.75)
    result["matrix"].update(unread=37, pilot_mismatch=1, chroma_separation=0.113)
    return result


def _label(world, db):
    row = _run(world, db)[0]
    admin = world.account("brand_admin", brand_id=row["brand_id"], username="boss")
    return row, codes.seed_of(row), admin


def _status(db, row):
    return db.patterns.find_one({"id": row["id"]})["status"]


def _scan(db, row, state, reason=None, at=None, location=None):
    """One stored answer for a label, as run_verify keeps it."""
    db.verifications.insert_one({"id": get_next_id("verifications"), "pattern_id": row["id"], "brand_id": row["brand_id"],
                                 "state": state, "reason": reason, "retake_requested": False, "location": location,
                                 "created_at": at or datetime.utcnow()})


def test_a_label_answered_registered_and_copy_suspected_is_flagged(world, db):
    row, seed, _ = _label(world, db)
    (original,) = _post(world, [_scored(seed)], session="sess_original_0001")
    assert original.json()["state"] == scan_result.REGISTERED and original.json()["flagged"] is False

    first, second = _post(world, [_copy(seed), _copy(seed)], session="sess_copy_00000001")
    assert first.json()["retake_requested"] is True
    copy = second.json()
    assert copy["state"] == scan_result.NOT_CONFIRMED and copy["reason"] == "colours_unreadable"
    assert copy["pattern_id"] == row["id"] and copy["flagged"] is True
    assert _status(db, row) == codes.FLAGGED
    stored = db.patterns.find_one({"id": row["id"]})
    assert stored["status_before_flag"] == codes.IN_MARKET and stored["flag_reasons"]
    assert "label.flag" in {e["action"] for e in audit.recent(20)}

    # The next shopper with the original is still answered Registered, with the warning and no offer.
    (later,) = _post(world, [_scored(seed)], session="sess_original_0002")
    body = later.json()
    assert body["state"] == scan_result.REGISTERED and body["flagged"] is True and body["offer"] is None


def test_clearing_a_flag_forgets_the_scans_before_it(world, db):
    row, seed, admin = _label(world, db)
    _post(world, [_scored(seed)], session="sess_original_0001")
    _post(world, [_copy(seed), _copy(seed)], session="sess_copy_00000001")
    assert _status(db, row) == codes.FLAGGED

    done = world.client.post(f"/api/brand/labels/{row['id']}/action", headers=admin, json={"action": "clear_flag"})
    assert done.status_code == 200 and done.json()["label_status"] == "active"
    assert _status(db, row) == codes.IN_MARKET
    (again,) = _post(world, [_scored(seed)], session="sess_original_0002")
    assert again.json()["flagged"] is False and _status(db, row) == codes.IN_MARKET

    # A new copy after the clear flags it again.
    _post(world, [_copy(seed), _copy(seed)], session="sess_copy_00000002")
    assert _status(db, row) == codes.FLAGGED


def test_a_blocked_label_is_answered_withdrawn_until_unblocked(world, db):
    row, seed, admin = _label(world, db)
    _post(world, [_scored(seed)], session="sess_original_0001")
    url = f"/api/brand/labels/{row['id']}/action"
    assert world.client.post(url, headers=admin, json={"action": "block"}).json()["label_status"] == "blocked"

    (scan,) = _post(world, [_scored(seed)], session="sess_after_block_1")
    assert scan.json()["state"] == scan_result.WITHDRAWN and scan.json()["reason"] == "withdrawn"
    alert = next(a for a in world.client.get("/api/brand/alerts", headers=admin).json() if a["pattern_id"] == row["id"])
    assert alert["label_status"] == "blocked"

    assert world.client.post(url, headers=admin, json={"action": "unblock"}).json()["label_status"] == "active"
    assert _status(db, row) == codes.IN_MARKET
    assert {"label.block", "label.unblock"} <= {e["action"] for e in audit.recent(20)}


def test_only_the_brands_admins_act_on_its_labels(world, db):
    row, _, admin = _label(world, db)
    member = world.account("brand_member", brand_id=row["brand_id"], username="kim", permissions=["scans"])
    stranger = world.account("brand_admin", brand_id=world.brand("Other"), username="out")
    url = f"/api/brand/labels/{row['id']}/action"
    assert world.client.post(url, headers=member, json={"action": "block"}).status_code == 403
    assert world.client.post(url, headers=stranger, json={"action": "block"}).status_code == 404
    # Actions that don't fit the label's status are refused, not guessed at.
    assert world.client.post(url, headers=admin, json={"action": "clear_flag"}).status_code == 409
    assert world.client.post(url, headers=admin, json={"action": "unblock"}).status_code == 409
    assert world.client.post(url, headers=admin, json={"action": "delete"}).status_code == 422
    assert _status(db, row) == codes.PRINTED_OK


def test_three_copy_answers_in_a_day_flag_a_label(world, db):
    row, _, admin = _label(world, db)
    now = datetime.utcnow()
    for hours in (20, 10, 1):
        _scan(db, row, scan_result.NOT_CONFIRMED, "print_mismatch", at=now - timedelta(hours=hours))
    assert scan_history.check(row["id"]) == codes.FLAGGED
    alert = next(a for a in world.client.get("/api/brand/alerts", headers=admin).json() if a["pattern_id"] == row["id"])
    assert alert["label_status"] == "flagged" and alert["severity"] == "high"
    assert any("copy-suspected" in why for why in alert["reasons"])


def test_copy_answers_spread_over_days_do_not_flag(world, db):
    row, _, _ = _label(world, db)
    now = datetime.utcnow()
    for days in (9, 5, 1):
        _scan(db, row, scan_result.NOT_CONFIRMED, "print_mismatch", at=now - timedelta(days=days))
    assert scan_history.check(row["id"]) == codes.PRINTED_OK


def test_poor_photos_never_flag_a_label(world, db):
    row, _, _ = _label(world, db)
    for _ in range(4):
        _scan(db, row, scan_result.NOT_CONFIRMED, "no_clear_photo")
        _scan(db, row, scan_result.NOT_CONFIRMED, "label_not_found")
        _scan(db, row, scan_result.REGISTERED)
    assert scan_history.check(row["id"]) == codes.PRINTED_OK


def test_one_label_scanned_far_apart_within_hours_is_flagged(world, db):
    row, _, _ = _label(world, db)
    now = datetime.utcnow()
    _scan(db, row, scan_result.REGISTERED, at=now - timedelta(hours=2), location={"lat": 28.61, "lng": 77.21})
    _scan(db, row, scan_result.REGISTERED, at=now, location={"lat": 19.08, "lng": 72.88})
    assert scan_history.check(row["id"]) == codes.FLAGGED
    assert any("km apart" in why for why in db.patterns.find_one({"id": row["id"]})["flag_reasons"])


def test_a_withdrawn_label_is_never_flagged(world, db):
    row, _, _ = _label(world, db)
    db.patterns.update_one({"id": row["id"]}, {"$set": {"status": codes.VOIDED}})
    _scan(db, row, scan_result.REGISTERED)
    _scan(db, row, scan_result.NOT_CONFIRMED, "colours_unreadable")
    assert scan_history.check(row["id"]) == codes.VOIDED


def test_a_photo_with_no_label_keeps_its_light_and_sharpness(world, db, tmp_path):
    dark = np.full((600, 800, 3), 12, np.uint8)
    ok, jpeg = cv2.imencode(".jpg", dark)
    assert ok
    path = tmp_path / "dark.jpg"
    path.write_bytes(jpeg.tobytes())
    measures = scan_attempts.photo_measures(str(path))
    assert measures["photo_px"] == 800 and measures["photo_brightness"] < 20 and measures["photo_dark"] > 0.9
    assert scan_attempts.photo_measures(str(tmp_path / "missing.jpg")) == {}

    from unittest import mock
    import app as app_module
    with mock.patch.object(app_module, "verify_pattern", return_value=dict(NO_LABEL)):
        r = world.client.post("/api/verify", data={"session_id": "sess_no_label_0001"},
                              files={"captured": ("c.jpg", jpeg.tobytes(), "image/jpeg")})
    assert r.json()["reason"] == "label_not_found"
    row = db.scan_attempts.find_one({"session_id": "sess_no_label_0001"})
    assert row["measures"]["photo_brightness"] < 20 and row["measures"]["photo_px"] == 800


def _alert(world, admin, row):
    return next((a for a in world.client.get("/api/brand/alerts", headers=admin).json() if a["pattern_id"] == row["id"]), None)


def test_scans_refused_because_of_a_block_raise_no_alert_of_their_own(world, db):
    row, _, admin = _label(world, db)
    url = f"/api/brand/labels/{row['id']}/action"
    assert world.client.post(url, headers=admin, json={"action": "block"}).status_code == 200
    for _ in range(4):
        _scan(db, row, scan_result.WITHDRAWN, "withdrawn")
    alert = _alert(world, admin, row)
    assert alert["reasons"] == ["Blocked from the dashboard"] and alert["failed"] == 0
    assert alert["status"] == "closed"                                  # the brand did it: nothing waits for them
    assert world.client.post(url, headers=admin, json={"action": "unblock"}).status_code == 200
    assert _alert(world, admin, row) is None


def test_a_label_switched_off_at_the_printer_that_is_scanned_again_and_again_is_an_alert(world, db):
    row, _, admin = _label(world, db)
    db.patterns.update_one({"id": row["id"]}, {"$set": {"status": codes.REJECTED}})
    for _ in range(3):
        _scan(db, row, scan_result.WITHDRAWN, "withdrawn")
    alert = _alert(world, admin, row)
    assert alert["failed"] == 3 and alert["status"] == "new" and alert["label_status"] == "withdrawn"


def test_the_flag_in_the_audit_log_names_its_brand(world, db):
    row, seed, _ = _label(world, db)
    _post(world, [_scored(seed)], session="sess_original_0001")
    _post(world, [_copy(seed), _copy(seed)], session="sess_copy_00000001")
    flag = next(e for e in audit.recent(20) if e["action"] == "label.flag")
    assert flag["target"] == f"brand:{row['brand_id']}/pattern:{row['id']}"


def test_a_recalled_label_is_not_shown_to_the_brand_as_answered_normally(world, db):
    row, _, admin = _label(world, db)
    now = datetime.utcnow()
    for hours in (20, 10, 1):
        _scan(db, row, scan_result.NOT_CONFIRMED, "print_mismatch", at=now - timedelta(hours=hours))
    serial = db.patterns.find_one({"id": row["id"]})["serial_number"]
    scan = db.verifications.find_one({"pattern_id": row["id"]})["id"]

    def told():
        label = next(l for l in world.client.get("/api/brand/labels", headers=admin).json() if l["id"] == row["id"])
        return [_alert(world, admin, row)["recalled"], label["recalled"],
                world.client.get(f"/api/brand/scans/{scan}", headers=admin).json()["recalled"]]

    assert told() == [False] * 3
    made = world.client.post("/api/brand/recalls", headers=admin, json={
        "severity": "safety", "scope": {"kind": "serials", "from_serial": serial, "to_serial": serial},
        "reason": "Filled with the wrong product", "action": "return_refund"})
    assert made.status_code == 200, made.text
    assert told() == [True] * 3
    world.client.patch(f"/api/brand/recalls/{made.json()['id']}", headers=admin, json={"status": "closed"})
    assert told() == [False] * 3
