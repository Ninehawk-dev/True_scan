"""The page behind a printed QR: facts about the label, never a verdict, and every look is recorded."""
import pytest

import auth
import codes


def _label(world, db):
    """One issued label: its plain token and its record."""
    brand = world.brand()
    cfg = world.artwork(brand)
    admin = world.account("brand_admin", brand_id=brand)
    assert world.job(admin, cfg, quantity=3).status_code == 200
    db.patterns.update_many({}, {"$set": {"status": codes.PRINTED_OK}})      # declared printed, as a label in a shop is
    pattern = db.patterns.find_one({"serial_number": "AC0001"})
    return admin, pattern, codes.token_of(pattern)


def _check(world, token, **body):
    return world.client.post(f"/api/q/{token}", json=body)


def test_an_issued_label_shows_its_facts_and_is_not_called_genuine(world, db):
    _, pattern, token = _label(world, db)
    out = _check(world, token, location_status="declined").json()
    assert out["state"] == "registered"
    assert out["serial"] == "AC0001" and out["brand_name"] == "Acme"
    assert out["product"]["name"] and out["product"]["batch_no"]
    assert out["first_check"] is True and out["times_checked"] == 1
    assert "verdict" not in out and "genuine" not in str(out).lower()
    again = _check(world, token).json()
    assert again["first_check"] is False and again["times_checked"] == 2


def test_the_printed_upper_case_address_and_a_typed_lower_case_one_both_work(world, db):
    _, _, token = _label(world, db)
    assert _check(world, token.lower()).json()["state"] == "registered"
    assert _check(world, token.upper()).json()["state"] == "registered"


def test_a_token_we_never_issued_is_not_registered_and_leaves_no_trace(world, db):
    assert _check(world, "A" * 20).json() == {"state": "not_registered"}
    assert _check(world, "not-a-token").json() == {"state": "not_registered"}
    assert db.qr_scans.count_documents({}) == 0


def test_a_withdrawn_label_is_reported_as_withdrawn(world, db):
    _, pattern, token = _label(world, db)
    db.patterns.update_one({"id": pattern["id"]}, {"$set": {"status": codes.VOIDED}})
    assert _check(world, token).json()["state"] == "withdrawn"


@pytest.mark.parametrize("status", codes.PENDING)
def test_a_label_not_yet_declared_printed_is_not_active_like_in_the_camera_check(world, db, status):
    _, pattern, token = _label(world, db)
    db.patterns.update_one({"id": pattern["id"]}, {"$set": {"status": status}})
    assert _check(world, token).json()["state"] == "not_active"


def test_each_look_is_recorded_with_where_it_happened_or_why_not(world, db):
    _, pattern, token = _label(world, db)
    _check(world, token, lat=22.719568, lng=75.857727, accuracy_m=9, location_status="shared")
    _check(world, token, location_status="timeout")
    rows = sorted(db.qr_scans.find({"pattern_id": pattern["id"]}), key=lambda r: r["id"])
    assert [r["location_status"] for r in rows] == ["shared", "timeout"]
    assert rows[0]["location"] == {"lat": 22.719568, "lng": 75.857727, "accuracy_m": 9} and rows[1]["location"] is None


def test_qr_looks_do_not_count_as_pattern_scans_in_the_brand_numbers(world, db):
    admin, _, token = _label(world, db)
    _check(world, token)
    overview = world.client.get("/api/brand/overview", headers=admin).json()
    assert overview["kpis"]["scans"] == 0 and overview["kpis"]["not_verified"] == 0


def test_one_address_cannot_hammer_the_page(world, db):
    _, _, token = _label(world, db)
    codes_seen = [_check(world, token).status_code for _ in range(auth._QR_CHECK_LIMIT + 2)]
    assert codes_seen[: auth._QR_CHECK_LIMIT] == [200] * auth._QR_CHECK_LIMIT
    assert codes_seen[auth._QR_CHECK_LIMIT :] == [429, 429]


def test_the_brand_sees_its_own_qr_looks_apart_from_camera_scans(world, db):
    admin, pattern, token = _label(world, db)
    _check(world, token, lat=22.719568, lng=75.857727, accuracy_m=9, location_status="shared")
    _check(world, token, location_status="declined")
    out = world.client.get("/api/brand/qr-checks", headers=admin).json()
    assert out["total"] == 2
    newest, oldest = out["checks"]
    assert newest["serial"] == "AC0001" and newest["state"] == "registered" and newest["location_status"] == "declined"
    assert oldest["location"] == {"lat": 22.719568, "lng": 75.857727, "accuracy_m": 9}
    assert world.client.get("/api/brand/scans", headers=admin).json()["total"] == 0


def test_another_brand_cannot_see_those_qr_looks(world, db):
    _, _, token = _label(world, db)
    _check(world, token)
    other = world.account("brand_admin", brand_id=world.brand("Other"))
    assert world.client.get("/api/brand/qr-checks", headers=other).json() == {"total": 0, "checks": []}


def test_godmode_sees_qr_page_checks_in_the_totals_and_per_brand(world, db):
    _, pattern, token = _label(world, db)
    _check(world, token)
    _check(world, token)
    gm = world.account("godmode")
    assert world.client.get("/api/godmode/overview", headers=gm).json()["totals"]["qr_checks_30d"] == 2
    record = world.client.get(f"/api/godmode/brands/{pattern['brand_id']}", headers=gm).json()
    assert record["stats"]["qr_checks_30d"] == 2
