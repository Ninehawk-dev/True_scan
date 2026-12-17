"""What a shopper is told about a scan: the code's status decides, the pattern score can only lower it."""
import pytest

import codes
import scan_result


@pytest.mark.parametrize("status", [codes.PRINTED_OK, codes.IN_MARKET, codes.LEGACY_ACTIVE, None])
def test_active_code_with_a_matching_print_is_registered(status):
    out = scan_result.decide({"status": status}, "AUTHENTIC")
    assert (out["state"], out["verdict"]) == ("registered", "AUTHENTIC")


@pytest.mark.parametrize("engine_verdict", ["SUSPICIOUS", "COUNTERFEIT"])
def test_active_code_with_a_poor_print_is_not_confirmed(engine_verdict):
    out = scan_result.decide({"status": codes.IN_MARKET}, engine_verdict)
    assert (out["state"], out["verdict"]) == ("not_confirmed", engine_verdict)


@pytest.mark.parametrize("engine_verdict", ["AUTHENTIC", "SUSPICIOUS", "COUNTERFEIT"])
@pytest.mark.parametrize("status", [codes.ALLOCATED, codes.RELEASED])
def test_a_code_never_declared_printed_cannot_pass(status, engine_verdict):
    out = scan_result.decide({"status": status}, engine_verdict)
    assert (out["state"], out["verdict"], out["decided_by"]) == ("not_active", "SUSPICIOUS", f"code status {status}")


@pytest.mark.parametrize("status", list(codes.DEACTIVATED))
def test_a_switched_off_code_is_withdrawn_whatever_the_pattern_says(status):
    out = scan_result.decide({"status": status}, "AUTHENTIC")
    assert (out["state"], out["verdict"], out["decided_by"]) == ("withdrawn", "SUSPICIOUS", f"code status {status}")


def test_no_code_is_not_registered():
    out = scan_result.decide(None, "AUTHENTIC")
    assert (out["state"], out["verdict"]) == ("not_registered", "COUNTERFEIT")


def test_single_label_files_default_to_the_7_5_mm_pattern():
    import inspect
    from api import brand_api
    assert inspect.signature(brand_api.label_file).parameters["size_mm"].default.default == 7.5


def test_the_recall_notice_never_calls_a_code_genuine(world, db):
    from datetime import datetime
    brand = world.brand("Acme")
    db.patterns.insert_one({"id": 1, "brand_id": brand, "serial_number": "R0001", "status": codes.IN_MARKET,
                            "product": {"name": "Honey", "batch_no": "B9"}})
    db.recalls.insert_one({"id": 1, "brand_id": brand, "status": "active", "severity": "quality", "reason": "A seal fault in this batch",
                           "action": "contact_brand", "recalled_on": "2026-12-01", "created_at": datetime.utcnow(),
                           "scope": {"kind": "batch", "batch_no": "B9", "product_name": None}})
    notice = world.client.get("/api/recalls/for-label", params={"serial": "R0001"}).json()["recall"]
    assert notice["verified_line"] == "Acme has recalled this batch."
    assert "genuine" not in str(notice).lower()


def test_many_checks_flag_starts_at_the_named_limit():
    pattern = {"status": codes.IN_MARKET}
    assert scan_result.decide(pattern, "AUTHENTIC", scan_result.MANY_CHECKS - 1)["many_checks"] is False
    assert scan_result.decide(pattern, "AUTHENTIC", scan_result.MANY_CHECKS)["many_checks"] is True
