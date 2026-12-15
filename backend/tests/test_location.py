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
