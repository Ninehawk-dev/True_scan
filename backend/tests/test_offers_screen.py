"""Offers and the shopper screen: who may pick products, which offer shows, and settings for no label."""
from datetime import datetime, timedelta

import pytest

import audit
import codes
from database import get_next_id


def _label(db, brand, serial, product="Honey", batch="B1"):
    row = {"id": get_next_id("patterns"), "brand_id": brand, "serial_number": serial, "status": codes.IN_MARKET,
           "product": {"name": product, "batch_no": batch}, "created_at": datetime.utcnow()}
    db.patterns.insert_one(dict(row))
    return row


@pytest.fixture()
def brand(world, db):
    brand = world.brand("Acme")
    _label(db, brand, "AC0001")
    _label(db, brand, "AC0002", batch="B2")
    _label(db, brand, "CU0001", product="Cumin", batch="C1")
    return brand


@pytest.fixture()
def admin(world, brand):
    return world.account("brand_admin", brand_id=brand, username="boss")


def _offer(world, admin, headline, **extra):
    today = datetime.utcnow().date()
    made = world.client.post("/api/brand/offers", headers=admin, json={
        "headline": headline, "message": "A little something.", "starts_on": str(today - timedelta(days=2)),
        "ends_on": str(today + timedelta(days=9)), "active": True, **extra})
    assert made.status_code == 200, made.text
    return made.json()


def test_product_names_for_people_who_only_run_offers(world, db, brand):
    """They could not choose a product, because the list of labels is not theirs to see."""
    _label(db, world.brand("Other"), "XX0001", product="Secret")
    kim = world.account("brand_member", brand_id=brand, username="kim", permissions=["offers"])
    names = world.client.get("/api/brand/product-names", headers=kim)
    assert names.json() == [{"name": "Cumin", "batches": ["C1"]}, {"name": "Honey", "batches": ["B1", "B2"]}]
    assert world.client.get("/api/brand/products", headers=kim).status_code == 403
    lee = world.account("brand_member", brand_id=brand, username="lee", permissions=["scans"])
    assert world.client.get("/api/brand/product-names", headers=lee).status_code == 403


def test_the_offer_made_last_is_the_one_shown(world, db, brand, admin):
    """Opening and saving an older offer used to put it back in front."""
    from api.brand_api import active_offer_for
    label = db.patterns.find_one({"serial_number": "AC0001"}, {"_id": 0})
    first, second = _offer(world, admin, "First"), _offer(world, admin, "Second")
    world.client.patch(f"/api/brand/offers/{first['id']}", headers=admin, json={"message": "Changed later."})
    assert active_offer_for(label)["headline"] == "Second"
    assert [o["headline"] for o in world.client.get("/api/brand/offers", headers=admin).json()] == ["Second", "First"]
    world.client.patch(f"/api/brand/offers/{second['id']}", headers=admin, json={"active": False})
    assert active_offer_for(label)["headline"] == "First"


def test_offers_are_in_the_activity_log_but_a_save_without_changes_is_not(world, brand, admin):
    offer = _offer(world, admin, "First")
    url = f"/api/brand/offers/{offer['id']}"
    world.client.patch(url, headers=admin, json={"headline": "First"})
    world.client.patch(url, headers=admin, json={"active": False})
    world.client.delete(url, headers=admin)
    events = [e for e in reversed(audit.recent(20)) if e["action"].startswith("offer.")]
    assert [e["action"] for e in events] == ["offer.create", "offer.update", "offer.delete"]
    assert (events[1]["before"], events[1]["after"]) == ({"active": True}, {"active": False})
    assert all(e["target"] == f"brand:{brand}/offer:{offer['id']}" for e in events)


def _screen(world, admin, state="live", product="Honey", **scope):
    return world.client.put("/api/brand/storefront", headers=admin, json={
        "product_name": product, "scope": {"kind": "product", **scope}, "state": state, "show_store": True,
        "store_url": "https://shop.example.test", "store_label": "Shop"})


def test_a_shopper_screen_for_no_label_is_refused(world, db, brand, admin):
    refused = _screen(world, admin, kind="serials", from_serial="AC0091", to_serial="AC0091")
    assert refused.status_code == 422 and "None of your labels match" in refused.json()["detail"]
    assert _screen(world, admin, kind="batch", batch_no="B9").status_code == 422
    assert _screen(world, admin, product="Tea").status_code == 422
    # A code of another product is not one of this product's.
    assert _screen(world, admin, kind="serials", from_serial="CU0001", to_serial="CU0001").status_code == 422
    assert _screen(world, admin, kind="serials", from_serial="ac0001", to_serial="ac0001").status_code == 200
    assert _screen(world, admin).status_code == 200


def test_an_old_screen_can_always_be_switched_off(world, db, brand, admin):
    assert _screen(world, admin, kind="batch", batch_no="B2").status_code == 200
    db.patterns.delete_many({"product.batch_no": "B2"})
    assert _screen(world, admin, kind="batch", batch_no="B2").status_code == 422
    assert _screen(world, admin, state="off", kind="batch", batch_no="B2").json()["state"] == "off"
    event = next(e for e in audit.recent(5) if e["action"] == "shopper_screen.save")
    assert event["before"] == {"state": "live"} and event["after"] == {"product": "Honey", "covers": "batch B2", "state": "off"}


def test_a_shopper_screen_made_by_mistake_can_be_removed(world, db, brand, admin):
    _screen(world, admin)
    _screen(world, admin, kind="batch", batch_no="B2")
    gone = {"product": "Honey", "kind": "batch", "batch_no": "B2"}
    assert world.client.delete("/api/brand/storefront", params=gone).status_code == 401
    assert world.client.delete("/api/brand/storefront", headers=admin, params=gone).json() == {"removed": True}
    left = world.client.get("/api/brand/storefronts", headers=admin).json()
    assert [s["scope"]["kind"] for s in left] == ["product"]
    assert world.client.delete("/api/brand/storefront", headers=admin, params=gone).status_code == 404
    event = audit.recent(1)[0]
    assert event["action"] == "shopper_screen.remove" and event["before"] == {"product": "Honey", "covers": "batch B2", "state": "live"}
