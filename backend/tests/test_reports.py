"""Shopper reports and warranties: a report always reaches somebody, with its photos, and a warranty sent twice is one."""
import base64
import io
import shutil

import pytest
from PIL import Image

import codes
import config
from api import report_api


def _photo(size=(2400, 1200), exif=True) -> str:
    picture = Image.new("RGB", size, (200, 60, 40))
    out = io.BytesIO()
    tags = Image.Exif()
    tags[0x010F] = "PhoneMaker"          # what a camera writes into its files
    picture.save(out, "JPEG", exif=tags if exif else b"")
    return "data:image/jpeg;base64," + base64.b64encode(out.getvalue()).decode()


def _label(world, db):
    brand = world.brand()
    admin = world.account("brand_admin", brand_id=brand)
    assert world.job(admin, world.artwork(brand), quantity=3).status_code == 200
    return brand, admin, db.patterns.find_one({"serial_number": "AC0001"})


def _send(world, **body):
    return world.client.post("/api/reports", json={"issue_type": "Looks copied", **body})


def test_a_report_about_a_known_label_goes_to_its_brand_with_its_photos(world, db):
    brand, admin, _ = _label(world, db)
    sent = _send(world, code="AC0001", notes="seal broken", photos=[_photo(), _photo((300, 300))]).json()
    assert sent["photos"] == 2
    row = world.client.get("/api/brand/reports", headers=admin).json()[0]
    assert (row["ref"], row["code"], row["notes"], row["photos"]) == (sent["ref"], "AC0001", "seal broken", 2)
    photo = world.client.get(f"/api/brand/reports/{row['id']}/photos/1", headers=admin)
    assert photo.status_code == 200 and photo.headers["content-type"] == "image/jpeg"
    picture = Image.open(io.BytesIO(photo.content))
    assert picture.size == (1600, 800) and not dict(picture.getexif())     # smaller, and nothing of the phone in it
    assert world.client.get(f"/api/brand/reports/{row['id']}/photos/3", headers=admin).status_code == 404
    gm = world.account("godmode")
    assert world.client.get("/api/godmode/reports", headers=gm).json() == []


def test_photos_are_only_for_those_who_may_read_the_report(world, db):
    brand, admin, _ = _label(world, db)
    _send(world, code="AC0001", photos=[_photo()])
    rid = db.reports.find_one({})["id"]
    other = world.account("brand_admin", brand_id=world.brand("Other"))
    member = world.account("brand_member", brand_id=brand, permissions=["labels"])
    path = f"/api/brand/reports/{rid}/photos/1"
    assert world.client.get(path).status_code == 401
    assert world.client.get(path, headers=other).status_code == 404
    assert world.client.get(path, headers=member).status_code == 403
    assert world.client.get(f"/api/godmode/reports/{rid}/photos/1", headers=admin).status_code == 403


def test_a_report_with_an_unknown_code_reaches_the_staff_who_can_pass_it_on(world, db):
    brand, admin, _ = _label(world, db)
    gm = world.account("godmode")
    _send(world, code="UNREGISTERED-9", product="Honey 500 g, Acme", photos=[_photo()])
    assert world.client.get("/api/brand/reports", headers=admin).json() == []
    row = world.client.get("/api/godmode/reports", headers=gm).json()[0]
    assert row["product"] == "Honey 500 g, Acme" and row["photos"] == 1 and row["status"] == "new"
    assert world.client.get(f"/api/godmode/reports/{row['id']}/photos/1", headers=gm).status_code == 200
    todo = [i for i in world.client.get("/api/godmode/overview", headers=gm).json()["attention"] if i["key"] == "reports"]
    assert todo and todo[0]["title"].startswith("1 shopper report ")

    assert world.client.patch(f"/api/godmode/reports/{row['id']}", headers=gm, json={"brand_id": 999}).status_code == 404
    assert world.client.patch(f"/api/godmode/reports/{row['id']}", headers=gm, json={"brand_id": brand}).status_code == 200
    assert world.client.get("/api/godmode/reports", headers=gm).json() == []
    assert world.client.get("/api/brand/reports", headers=admin).json()[0]["product"] == "Honey 500 g, Acme"
    assert world.client.get(f"/api/brand/reports/{row['id']}/photos/1", headers=admin).status_code == 200


def test_staff_can_close_a_report_and_others_cannot_touch_it(world, db):
    _, admin, _ = _label(world, db)
    gm = world.account("godmode")
    _send(world, product="Something")
    rid = db.reports.find_one({})["id"]
    assert world.client.patch(f"/api/godmode/reports/{rid}", headers=admin, json={"status": "closed"}).status_code == 403
    assert world.client.patch(f"/api/godmode/reports/{rid}", headers=gm, json={"status": "closed"}).json()["status"] == "closed"
    assert not [i for i in world.client.get("/api/godmode/overview", headers=gm).json()["attention"] if i["key"] == "reports"]


@pytest.mark.parametrize("bad", ["not a picture", base64.b64encode(b"hello").decode()])
def test_a_file_that_is_no_picture_is_refused_in_plain_words(world, db, bad):
    answer = _send(world, photos=[bad])
    assert answer.status_code == 422 and "couldn't be opened" in answer.json()["detail"]
    assert db.reports.count_documents({}) == 0


def test_too_many_photos_are_refused(world, db):
    assert _send(world, photos=[_photo((50, 50))] * (report_api.MAX_PHOTOS + 1)).status_code == 422


def test_a_full_disk_loses_the_photos_but_never_the_report(world, db, monkeypatch):
    monkeypatch.setattr(shutil, "disk_usage", lambda path: shutil._ntuple_diskusage(10, 10, 0))
    assert _send(world, product="Honey", photos=[_photo()]).json()["photos"] == 0
    assert db.reports.find_one({})["photos"] == []


def test_an_older_app_that_sends_no_photos_or_product_still_works(world, db):
    assert _send(world, store="Shop", notes="x").json()["ref"] == "TS-RP-00001"


def test_the_same_warranty_sent_twice_is_one_with_the_latest_details(world, db):
    _, _, pattern = _label(world, db)
    body = {"pattern_id": pattern["id"], "name": "Asha", "email": "asha@example.com", "purchase_date": "2026-12-01"}
    assert world.client.post("/api/warranties", json=body).json() == {"ok": True}
    assert world.client.post("/api/warranties", json={**body, "email": "Asha@Example.com", "purchase_date": "2026-12-05"}).json() == {"ok": True}
    rows = list(db.warranties.find({}))
    assert len(rows) == 1 and rows[0]["purchase_date"] == "2026-12-05" and rows[0]["earlier"][0]["purchase_date"] == "2026-12-01"
    assert world.client.post("/api/warranties", json={**body, "email": "other@example.com"}).status_code == 200
    assert db.warranties.count_documents({}) == 2


def test_report_photos_stay_out_of_the_folder_the_server_shows_to_everyone(world, db):
    _send(world, product="Honey", photos=[_photo()])
    url = db.reports.find_one({})["photos"][0]
    assert url.startswith("local-private://reports/")
    assert world.client.get("/local-cdn/reports/" + url.rsplit("/", 1)[-1]).status_code in (401, 403, 404)
    assert config.DATA_DIR and codes.PENDING


def test_a_report_finds_a_label_whose_serial_has_small_letters(world, db):
    """The shopper app sends every code in capitals: the brand never saw such a report, while the shopper read that it would."""
    brand, admin, label = _label(world, db)
    db.patterns.update_one({"id": label["id"]}, {"$set": {"serial_number": "mh-0.01"}})
    assert _send(world, code="MH-0.01").json()["to_brand"] is True
    assert world.client.get("/api/brand/reports", headers=admin).json()[0]["code"] == "MH-0.01"
    assert _send(world, code="MH-0X01").json()["to_brand"] is False            # a dot is a dot, not any character
    assert codes.find_by_serial("  ", {"_id": 0}) is None
