"""Recalls: which labels one covers, which of several a shopper reads, and what is written down."""
from datetime import datetime

import pytest

import audit
import codes
from database import get_next_id

BATCH = {"kind": "batch", "batch_no": "FH-302"}


@pytest.fixture()
def brand(world, db):
    brand = world.brand("Acme")
    for n in range(1, 6):
        db.patterns.insert_one({"id": get_next_id("patterns"), "brand_id": brand, "serial_number": f"FH-{n:04d}",
                                "status": codes.IN_MARKET, "created_at": datetime.utcnow(),
                                "product": {"name": "Forest Honey", "batch_no": "FH-302" if n < 4 else "FH-303"}})
    return brand


@pytest.fixture()
def admin(world, brand):
    return world.account("brand_admin", brand_id=brand, username="boss")


def _publish(world, admin, scope, severity="quality"):
    return world.client.post("/api/brand/recalls", headers=admin, json={
        "severity": severity, "scope": scope, "reason": "The seal may be loose on some packs.", "action": "contact_brand"})


def _notice(world, serial="FH-0001"):
    return world.client.get("/api/recalls/for-label", params={"serial": serial}).json()["recall"]


def test_a_recall_for_no_label_is_refused(world, admin):
    """A mistyped batch used to be published, and no shopper ever saw it."""
    refused = _publish(world, admin, {"kind": "batch", "batch_no": "FH-320"})
    assert refused.status_code == 422 and "None of your labels match" in refused.json()["detail"]
    assert world.client.get("/api/brand/recalls", headers=admin).json() == []


def test_a_recall_says_how_many_labels_it_covers(world, admin):
    made = _publish(world, admin, BATCH)
    assert made.status_code == 200 and made.json()["labels"] == 3
    (listed,) = world.client.get("/api/brand/recalls", headers=admin).json()
    assert listed["labels"] == 3
    closed = world.client.patch(f"/api/brand/recalls/{listed['id']}", headers=admin, json={"status": "closed"}).json()
    assert closed["labels"] == 3 and closed["status"] == "closed"


def test_capitals_do_not_matter(world, admin):
    assert _publish(world, admin, {"kind": "serials", "from_serial": "fh-0002", "to_serial": "FH-0003"}).json()["labels"] == 2
    assert _notice(world, "FH-0002") and _notice(world, "FH-0001") is None
    assert _publish(world, admin, {"kind": "batch", "batch_no": "fh-303"}).json()["labels"] == 2


def test_the_most_serious_recall_is_the_one_shoppers_read(world, admin):
    """A later quality notice hid "Don't use this product"."""
    _publish(world, admin, BATCH, severity="safety")
    _publish(world, admin, {"kind": "product", "product_name": "Forest Honey"}, severity="withdrawal")
    _publish(world, admin, BATCH, severity="quality")
    assert _notice(world)["headline"] == "Don't use this product"
    safety = next(r for r in world.client.get("/api/brand/recalls", headers=admin).json() if r["severity"] == "safety")
    world.client.patch(f"/api/brand/recalls/{safety['id']}", headers=admin, json={"status": "closed"})
    assert _notice(world)["severity"] == "withdrawal"


@pytest.mark.parametrize("scope, what", [
    (BATCH, "batch"), ({"kind": "product", "product_name": "Forest Honey"}, "product"),
    ({"kind": "serials", "from_serial": "FH-0001", "to_serial": "FH-0001"}, "pack")])
def test_the_notice_names_what_was_recalled(world, admin, scope, what):
    _publish(world, admin, scope)
    notice = _notice(world)
    assert notice["headline"] == f"A notice about this {what}" and notice["verified_line"] == f"Acme has recalled this {what}."


def test_every_change_is_in_the_activity_log(world, admin, brand):
    rid = _publish(world, admin, BATCH).json()["id"]
    url = f"/api/brand/recalls/{rid}"
    for change in ({"reason": "The seal is loose on some packs."}, {"status": "closed"}, {"status": "active"}):
        assert world.client.patch(url, headers=admin, json=change).status_code == 200
    events = [e for e in reversed(audit.recent(20)) if e["action"].startswith("recall.")]
    assert [e["action"] for e in events] == ["recall.published", "recall.changed", "recall.closed", "recall.reopened"]
    assert events[0]["target"] == f"brand:{brand}/recall:{rid}" and events[0]["after"] == {"covers": "batch FH-302", "severity": "quality"}
