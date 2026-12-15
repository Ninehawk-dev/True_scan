"""How a scan's location is stored: a position, or the reason there isn't one."""
from api.brand_api import clean_location


def test_a_real_position_is_kept_and_marked_shared():
    place, status = clean_location(22.719568, 75.857727, 8.4, "shared")
    assert status == "shared"
    assert place == {"lat": 22.719568, "lng": 75.857727, "accuracy_m": 8}


def test_each_reason_for_no_position_is_kept_apart():
    for reason in ("declined", "unavailable", "timeout"):
        assert clean_location(None, None, None, reason) == (None, reason)


def test_an_unknown_status_or_a_null_island_position_is_not_trusted():
    assert clean_location(None, None, None, "whatever") == (None, "unknown")
    assert clean_location(0, 0, 5, "shared") == (None, "unknown")
    assert clean_location(91, 10, 5, "shared") == (None, "unknown")


def test_a_qr_address_nobody_owns_for_good_is_called_a_test_address(monkeypatch):
    import config
    for address, is_test in [("", False), ("https://verify.acme.in", False), ("https://35-154-151-136.sslip.io", True),
                             ("http://35.154.151.136", True), ("http://localhost:8000", True), ("https://x.nip.io", True)]:
        monkeypatch.setattr(config, "VERIFY_BASE_URL", address)
        assert config.verify_address_is_test() is is_test, address


def test_the_label_flow_is_told_when_the_qr_address_is_a_test_one(world, monkeypatch):
    import config
    admin = world.account("brand_admin", brand_id=world.brand())
    monkeypatch.setattr(config, "VERIFY_BASE_URL", "https://35-154-151-136.sslip.io")
    assert world.client.get("/api/brand/run-defaults", headers=admin).json()["qr_address_is_test"] is True
    monkeypatch.setattr(config, "VERIFY_BASE_URL", "https://verify.acme.in")
    assert world.client.get("/api/brand/run-defaults", headers=admin).json()["qr_address_is_test"] is False
