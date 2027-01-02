"""What a brand sees of its scans: the list and its filters, the alerts, and where a label stands."""
from datetime import datetime, timedelta

import pytest

import audit
import codes
from database import get_next_id

DELHI, MUMBAI = {"lat": 28.61, "lng": 77.21}, {"lat": 19.08, "lng": 72.88}


def _label(db, brand, serial, status=codes.IN_MARKET, product="Honey", batch="B1", **extra):
    row = {"id": get_next_id("patterns"), "brand_id": brand, "serial_number": serial, "status": status,
           "product": {"name": product, "batch_no": batch}, "created_at": datetime.utcnow(), **extra}
    db.patterns.insert_one(dict(row))
    return row


def _scan(db, brand, label=None, verdict="AUTHENTIC", reason=None, at=None, location=None):
    row = {"id": get_next_id("verifications"), "brand_id": brand, "pattern_id": label["id"] if label else None,
           "verdict": verdict, "reason": reason, "location": location, "created_at": at or datetime.utcnow()}
    db.verifications.insert_one(dict(row))
    return row


def _fail(db, brand, label, reason="print_mismatch", at=None):
    return _scan(db, brand, label, verdict="SUSPICIOUS", reason=reason, at=at)


@pytest.fixture()
def brand(world):
    return world.brand("Acme")


@pytest.fixture()
def admin(world, brand):
    return world.account("brand_admin", brand_id=brand, username="boss")


def _alerts(world, admin):
    return world.client.get("/api/brand/alerts", headers=admin).json()


def _close(world, admin, label):
    assert world.client.patch(f"/api/brand/alerts/{label['id']}", headers=admin, json={"status": "closed"}).status_code == 200


# ── Alerts ────────────────────────────────────────────────────────────────

def test_an_alert_names_the_batch_and_the_serious_and_latest_come_first(world, db, brand, admin):
    now = datetime.utcnow()
    old, new, far = (_label(db, brand, s) for s in ("A1", "A2", "A3"))
    for hours in (30, 29, 28):
        _fail(db, brand, old, at=now - timedelta(hours=hours))
    for minutes in (30, 20, 10):
        _fail(db, brand, new, at=now - timedelta(minutes=minutes))
    _scan(db, brand, far, location=DELHI, at=now - timedelta(minutes=5))
    _scan(db, brand, far, location=MUMBAI, at=now)
    alerts = _alerts(world, admin)
    assert [a["serial"] for a in alerts] == ["A2", "A1", "A3"]
    assert [a["severity"] for a in alerts] == ["high", "high", "medium"]
    assert alerts[0]["batch_no"] == "B1" and alerts[0]["reasons"] == ["3 scans did not match within 24 h"]


def test_poor_photos_are_no_alarm(world, db, brand, admin):
    label = _label(db, brand, "A1")
    for reason in ("no_clear_photo", "label_not_found", "photo_dark", "no_clear_photo"):
        _fail(db, brand, label, reason=reason)
    assert _alerts(world, admin) == []
    # A label scanned before it was declared printed is no poor photo: three in a day still are.
    for _ in range(3):
        _fail(db, brand, label, reason="not_active")
    assert _alerts(world, admin)[0]["reasons"] == ["3 scans did not match within 24 h"]


def test_the_same_distance_is_said_once(world, db, brand, admin):
    now = datetime.utcnow()
    label = _label(db, brand, "A1", status=codes.FLAGGED, flag_reasons=["Scanned 1,150 km apart within 2 h", "Some other sign"])
    _scan(db, brand, label, location=DELHI, at=now - timedelta(hours=2))
    _scan(db, brand, label, location=MUMBAI, at=now)
    (alert,) = _alerts(world, admin)
    assert sum(r.startswith("Scanned ") for r in alert["reasons"]) == 1 and "Some other sign" in alert["reasons"]


def test_a_closed_alert_comes_back_when_the_label_fails_again(world, db, brand, admin):
    label = _label(db, brand, "A1")
    for _ in range(3):
        _fail(db, brand, label, at=datetime.utcnow() - timedelta(hours=1))
    _close(world, admin, label)
    (alert,) = _alerts(world, admin)
    assert alert["status"] == "closed" and alert["closed_before"] is None

    # A dark or shaky photo says nothing about the label, and neither does a scan that matched.
    _fail(db, brand, label, reason="photo_dark", at=datetime.utcnow() + timedelta(seconds=5))
    _scan(db, brand, label, at=datetime.utcnow() + timedelta(seconds=5))
    assert _alerts(world, admin)[0]["status"] == "closed"

    _fail(db, brand, label, reason="colours_unreadable", at=datetime.utcnow() + timedelta(seconds=9))
    (alert,) = _alerts(world, admin)
    assert alert["status"] == "new" and alert["closed_before"]
    assert world.client.get("/api/brand/overview", headers=admin).json()["attention"][0]["serial"] == "A1"

    # Closing it again settles it until the next one.
    db.alert_statuses.update_one({"pattern_id": label["id"]}, {"$set": {"updated_at": datetime.utcnow() + timedelta(seconds=20)}})
    assert _alerts(world, admin)[0]["status"] == "closed"


def test_a_new_flag_brings_a_closed_alert_back(world, db, brand, admin):
    label = _label(db, brand, "A1", status=codes.FLAGGED, flag_reasons=["A sign"], flagged_at=datetime.utcnow() - timedelta(hours=1))
    _scan(db, brand, label)
    _close(world, admin, label)
    assert _alerts(world, admin)[0]["status"] == "closed"
    db.patterns.update_one({"id": label["id"]}, {"$set": {"flagged_at": datetime.utcnow() + timedelta(seconds=5)}})
    assert _alerts(world, admin)[0]["status"] == "new"


@pytest.mark.parametrize("status", [codes.BLOCKED, codes.REJECTED])
def test_a_label_out_of_use_stays_closed_and_asks_for_nothing(world, db, brand, admin, status):
    label = _label(db, brand, "A1", status=status, status_before_block=codes.IN_MARKET)
    for _ in range(3):
        _fail(db, brand, label)
    overview = world.client.get("/api/brand/overview", headers=admin).json()
    assert overview["attention"] == [] and overview["attention_total"] == 0
    _close(world, admin, label)
    _fail(db, brand, label, at=datetime.utcnow() + timedelta(seconds=5))
    assert _alerts(world, admin)[0]["status"] == "closed"


def test_the_overview_shows_five_and_says_how_many_there_are(world, db, brand, admin):
    for n in range(7):
        label = _label(db, brand, f"A{n}")
        for _ in range(3):
            _fail(db, brand, label)
    overview = world.client.get("/api/brand/overview", headers=admin).json()
    assert len(overview["attention"]) == 5 and overview["attention_total"] == 7


@pytest.mark.parametrize("status, shown", [
    (codes.IN_MARKET, "active"), (codes.PRINTED_OK, "active"), (codes.FLAGGED, "flagged"), (codes.BLOCKED, "blocked"),
    (codes.REJECTED, "withdrawn"), (codes.VOIDED, "withdrawn"), (codes.UNACCOUNTED, "withdrawn"),
    (codes.ALLOCATED, "not_active"), (codes.RELEASED, "not_active")])
def test_a_scan_says_where_its_label_stands(world, db, brand, admin, status, shown):
    """A label that was spoiled, or never declared printed, was shown as "In use"."""
    scan = _scan(db, brand, _label(db, brand, "A1", status=status))
    assert world.client.get(f"/api/brand/scans/{scan['id']}", headers=admin).json()["label_status"] == shown


def test_marking_an_alert_or_a_report_is_recorded(world, db, brand, admin):
    label = _label(db, brand, "A1")
    _close(world, admin, label)
    db.reports.insert_one({"id": 4, "brand_id": brand, "ref": "RP-4", "created_at": datetime.utcnow()})
    assert world.client.patch("/api/brand/reports/4", headers=admin, json={"status": "investigating"}).status_code == 200
    seen = {e["action"]: e for e in audit.recent(5)}
    assert (seen["alert.status"]["before"], seen["alert.status"]["after"]) == ({"status": "new"}, {"status": "closed"})
    assert seen["report.status"]["target"] == f"brand:{brand}/report:4" and seen["report.status"]["before"] == {"status": "new"}


# ── The list of scans ─────────────────────────────────────────────────────

def _list(world, admin, **params):
    answer = world.client.get("/api/brand/scans", headers=admin, params=params)
    assert answer.status_code == 200, answer.text
    return answer.json()


def test_scans_can_be_found_by_batch_product_and_serial(world, db, brand, admin):
    _scan(db, brand, _label(db, brand, "A1", product="Forest Honey", batch="FH-302"))
    _scan(db, brand, _label(db, brand, "C9", product="Cumin", batch="CU-7"))
    _scan(db, brand)                                                    # no label of this brand was read
    assert [r["batch_no"] for r in _list(world, admin, q="fh-302")["scans"]] == ["FH-302"]
    assert _list(world, admin, q="cumin")["total"] == 1 and _list(world, admin, q="c9")["total"] == 1
    assert _list(world, admin)["total"] == 3 and _list(world, admin, q="nothing")["total"] == 0


def test_the_kinds_of_not_matched_can_be_told_apart_and_add_up(world, db, brand, admin):
    label = _label(db, brand, "A1")
    for verdict, reason, times in (("AUTHENTIC", None, 3), ("SUSPICIOUS", "print_mismatch", 4), ("COUNTERFEIT", "colours_missing", 1),
                                   ("SUSPICIOUS", "no_clear_photo", 2), ("COUNTERFEIT", "not_issued", 1)):
        for _ in range(times):
            _scan(db, brand, label, verdict=verdict, reason=reason)
    kinds = ("all", "genuine", "not_verified", "copy_suspected", "not_confirmed", "not_registered")
    assert {r: _list(world, admin, result=r)["total"] for r in kinds} == {
        "all": 11, "genuine": 3, "not_verified": 8, "copy_suspected": 5, "not_confirmed": 2, "not_registered": 1}
    kpis = world.client.get("/api/brand/overview", headers=admin).json()["kpis"]
    assert (kpis["copy_suspected"], kpis["suspicious"], kpis["counterfeit"], kpis["not_verified"]) == (5, 2, 1, 8)


def test_the_overview_and_the_list_it_opens_count_the_same_days(world, db, brand, admin):
    """A tile said 12 and the list it opened said 13: one counted hours, the other whole days."""
    label = _label(db, brand, "A1")
    now = datetime.utcnow()
    for hours in range(0, 24 * 9, 5):
        _scan(db, brand, label, at=now - timedelta(hours=hours))
    for offset in (0, 330, -300):
        seen = world.client.get("/api/brand/overview", headers=admin, params={"days": 7, "tz_offset_minutes": offset}).json()
        first = ((now + timedelta(minutes=offset)).date() - timedelta(days=6)).isoformat()
        assert seen["series"][0]["date"] == first and len(seen["series"]) == 7
        assert seen["kpis"]["scans"] == sum(d["genuine"] for d in seen["series"])
        assert seen["kpis"]["scans"] == _list(world, admin, since=first, tz_offset_minutes=offset)["total"]


def test_scans_by_day_follow_the_viewers_own_calendar(world, db, brand, admin):
    label = _label(db, brand, "A1")
    # 19:00 UTC on 1 March is already 2 March in India (+5:30).
    _scan(db, brand, label, at=datetime(2026, 3, 1, 19, 0))
    _scan(db, brand, label, at=datetime(2026, 3, 1, 9, 0))
    _scan(db, brand, label, at=datetime(2026, 3, 4, 9, 0))
    india = {"tz_offset_minutes": 330}
    assert _list(world, admin, since="2026-03-02", until="2026-03-02", **india)["total"] == 1
    assert _list(world, admin, since="2026-03-01", until="2026-03-01", **india)["total"] == 1
    assert _list(world, admin, since="2026-03-01", until="2026-03-01")["total"] == 2
    assert _list(world, admin, since="2026-03-02", **india)["total"] == 2
    assert _list(world, admin, until="2026-03-03", **india)["total"] == 2
