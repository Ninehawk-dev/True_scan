"""The short label-run flow: one dry-run check that reports every problem at once, prefill from the last run,
and every print file in one download."""
import io
import zipfile

import codes
import config

from tests.conftest import PRODUCT


def _check(world, headers, **body):
    return world.client.post("/api/brand/print-jobs/check", headers=headers, json=body)


def test_check_reports_every_problem_at_once_and_creates_nothing(world, db, monkeypatch):
    monkeypatch.setattr(config, "VERIFY_BASE_URL", "")
    brand = world.brand()
    cfg = world.artwork(brand, qr={"x_mm": 40.0, "y_mm": 5.0, "size_mm": 14.0})
    admin = world.account("brand_admin", brand_id=brand)
    other_vendor = world.vendor()                                   # exists, but this brand isn't engaged with it
    r = _check(world, admin, config_id=cfg, quantity=10, vendor_id=other_vendor, product={"name": "", "brand": "Acme"})
    assert r.status_code == 200
    out = r.json()
    assert out["ok"] is False
    fields = {p["field"] for p in out["problems"]}
    # the QR address, the vendor, and every missing product field are all reported in one answer
    assert {"config_id", "vendor_id", "product.name", "product.batch_no", "product.mfg_date", "product.expiry_date",
            "product.origin", "product.description"} <= fields
    messages = {p["field"]: p["message"] for p in out["problems"]}
    assert messages["product.batch_no"] == "Enter the batch number."
    assert "verification address" in messages["config_id"]
    assert db.print_jobs.count_documents({}) == 0 and db.patterns.count_documents({}) == 0


def test_check_passes_for_a_good_request_and_needs_no_authenticator_code(world):
    brand = world.brand()
    vendor = world.vendor()
    world.engage(brand, vendor)
    world.press(vendor)
    cfg = world.artwork(brand)
    admin = world.account("brand_admin", brand_id=brand)
    r = _check(world, admin, config_id=cfg, quantity=10, vendor_id=vendor, product=PRODUCT, serial_prefix="AC", serial_digits=4)
    assert r.status_code == 200 and r.json()["ok"] is True and r.json()["problems"] == [] and r.json()["warnings"] == []


def test_check_warns_when_the_vendor_has_no_approved_press(world):
    brand = world.brand()
    vendor = world.vendor("NoPress Ltd")
    world.engage(brand, vendor)
    cfg = world.artwork(brand)
    admin = world.account("brand_admin", brand_id=brand)
    out = _check(world, admin, config_id=cfg, vendor_id=vendor, product=PRODUCT).json()
    assert out["ok"] is True
    assert len(out["warnings"]) == 1 and "NoPress Ltd" in out["warnings"][0] and "approved press" in out["warnings"][0]


def test_check_finds_clashing_serials_and_suggests_the_next_free_number(world):
    brand = world.brand()
    cfg = world.artwork(brand)
    admin = world.account("brand_admin", brand_id=brand)
    assert world.job(admin, cfg, quantity=30).status_code == 200      # AC0001..AC0030
    out = _check(world, admin, config_id=cfg, quantity=10, product=PRODUCT, serial_prefix="AC", serial_digits=4).json()
    clash = [p for p in out["problems"] if p["field"] == "serial_start"]
    assert clash and "already exist" in clash[0]["message"]
    assert out["next_serial_start"] == 31
    again = _check(world, admin, config_id=cfg, quantity=10, product=PRODUCT, serial_prefix="AC", serial_digits=4,
                   serial_start=out["next_serial_start"]).json()
    assert again["ok"] is True
    # a different prefix starts again at 1
    assert _check(world, admin, serial_prefix="ZZ", serial_digits=4).json()["next_serial_start"] == 1


def test_check_catches_a_range_that_does_not_fit_the_digits(world):
    brand = world.brand()
    admin = world.account("brand_admin", brand_id=brand)
    out = _check(world, admin, quantity=200, serial_start=950, serial_digits=3).json()
    assert [p["field"] for p in out["problems"]] == ["serial_digits"]
    created = world.client.post("/api/brand/print-jobs", headers=admin, json={
        "name": "x", "config_id": world.artwork(brand), "quantity": 200, "serial_start": 950, "serial_digits": 3,
        "per_file": 25, "product": PRODUCT})
    assert created.status_code == 422


def test_creating_a_job_still_reports_the_first_problem_the_old_way(world):
    brand = world.brand()
    admin = world.account("brand_admin", brand_id=brand)
    assert world.job(admin, 9999).status_code == 404                                   # unknown artwork
    cfg = world.artwork(brand)
    bad = world.job(admin, cfg, product={**PRODUCT, "batch_no": ""})
    assert bad.status_code == 422 and isinstance(bad.json()["detail"], list)
    assert world.job(admin, cfg, quantity=5).status_code == 200
    assert world.job(admin, cfg, quantity=5).status_code == 409                        # same serials again


def test_check_is_for_brand_accounts_only(world):
    vendor = world.vendor()
    headers = world.account("vendor_admin", vendor_id=vendor)
    assert _check(world, headers, quantity=1).status_code in (401, 403)
    assert world.client.post("/api/brand/print-jobs/check", json={}).status_code in (401, 403)


def test_a_brand_cannot_check_against_another_brands_artwork(world):
    mine, theirs = world.brand("Mine"), world.brand("Theirs")
    their_cfg = world.artwork(theirs)
    admin = world.account("brand_admin", brand_id=mine)
    out = _check(world, admin, config_id=their_cfg, product=PRODUCT).json()
    assert out["ok"] is False and out["problems"][0]["field"] == "config_id"


def test_run_defaults_prefill_the_last_run_of_a_product(world):
    brand = world.brand()
    vendor = world.vendor()
    world.engage(brand, vendor)
    world.press(vendor)
    cfg = world.artwork(brand)
    admin = world.account("brand_admin", brand_id=brand)
    empty = world.client.get("/api/brand/run-defaults", headers=admin).json()
    assert empty["products"] == [] and empty["defaults"] is None

    assert world.job(admin, cfg, quantity=30, vendor_id=vendor, per_file=100).status_code == 200
    out = world.client.get("/api/brand/run-defaults", headers=admin, params={"product": "honey"}).json()
    assert [p["name"] for p in out["products"]] == ["Honey"] and out["products"][0]["jobs"] == 1
    d = out["defaults"]
    assert d["product"]["name"] == "Honey" and d["product"]["origin"] == "India"
    assert d["config_id"] == cfg and d["vendor_id"] == vendor and d["per_file"] == 100
    assert (d["serial_prefix"], d["serial_digits"], d["serial_start"]) == ("AC", 4, 31)
    assert d["shelf_days"] == 365
    assert world.client.get("/api/brand/run-defaults", headers=admin, params={"product": "Unknown"}).json()["defaults"] is None


def test_run_defaults_drop_a_vendor_the_brand_no_longer_works_with(world, db):
    brand = world.brand()
    vendor = world.vendor()
    world.engage(brand, vendor)
    cfg = world.artwork(brand)
    admin = world.account("brand_admin", brand_id=brand)
    assert world.job(admin, cfg, quantity=5, vendor_id=vendor).status_code == 200
    db.engagements.update_many({"brand_id": brand}, {"$set": {"status": "revoked"}})
    d = world.client.get("/api/brand/run-defaults", headers=admin, params={"product": "Honey"}).json()["defaults"]
    assert d["vendor_id"] is None and d["config_id"] == cfg


def test_run_defaults_never_show_another_brands_products(world):
    mine, theirs = world.brand("Mine"), world.brand("Theirs")
    their_admin = world.account("brand_admin", brand_id=theirs)
    assert world.job(their_admin, world.artwork(theirs), quantity=5).status_code == 200
    admin = world.account("brand_admin", brand_id=mine)
    out = world.client.get("/api/brand/run-defaults", headers=admin, params={"product": "Honey"}).json()
    assert out["products"] == [] and out["defaults"] is None


def test_every_print_file_in_one_download_and_the_codes_are_released(world, db):
    brand = world.brand()
    cfg = world.artwork(brand)
    admin = world.account("brand_admin", brand_id=brand)
    job = world.job(admin, cfg, quantity=50).json()                   # two files of 25
    r = world.client.get(f"/api/brand/print-jobs/{job['id']}/files.zip", headers=admin)
    assert r.status_code == 200 and r.headers["content-type"] == "application/zip"
    assert r.headers["x-files-total"] == "2" and r.headers["x-next-start"] == ""
    names = zipfile.ZipFile(io.BytesIO(r.content)).namelist()
    assert len(names) == 2 and all(n.endswith(".pdf") for n in names)
    assert db.patterns.count_documents({"print_job_id": job["id"], "status": codes.RELEASED}) == 50
    stored = db.print_jobs.find_one({"id": job["id"]})
    assert [d["file"] for d in stored["downloads"]] == [0, 1]         # both are logged, neither overwrote the other


def test_a_big_download_comes_in_parts_and_says_where_the_next_part_starts(world):
    brand = world.brand()
    cfg = world.artwork(brand)
    admin = world.account("brand_admin", brand_id=brand)
    job = world.job(admin, cfg, quantity=75, per_file=25).json()                       # three files
    first = world.client.get(f"/api/brand/print-jobs/{job['id']}/files.zip", headers=admin, params={"start": 0, "count": 2})
    assert first.status_code == 200 and first.headers["x-next-start"] == "2"
    second = world.client.get(f"/api/brand/print-jobs/{job['id']}/files.zip", headers=admin, params={"start": 2, "count": 2})
    assert second.headers["x-next-start"] == "" and len(zipfile.ZipFile(io.BytesIO(second.content)).namelist()) == 1
    assert world.client.get(f"/api/brand/print-jobs/{job['id']}/files.zip", headers=admin, params={"start": 9}).status_code == 404


def test_the_zip_is_scoped_to_the_brand_and_blocked_once_closed(world, db):
    mine, theirs = world.brand("Mine"), world.brand("Theirs")
    their_admin = world.account("brand_admin", brand_id=theirs)
    job = world.job(their_admin, world.artwork(theirs), quantity=5).json()
    admin = world.account("brand_admin", brand_id=mine)
    assert world.client.get(f"/api/brand/print-jobs/{job['id']}/files.zip", headers=admin).status_code == 404
    db.print_jobs.update_one({"id": job["id"]}, {"$set": {"status": "closed"}})
    assert world.client.get(f"/api/brand/print-jobs/{job['id']}/files.zip", headers=their_admin).status_code == 409


def test_a_vendor_gets_the_zip_only_after_accepting(world):
    brand, vendor = world.brand(), world.vendor()
    world.engage(brand, vendor)
    press = world.press(vendor)
    cfg = world.artwork(brand)
    admin, vendor_admin = world.account("brand_admin", brand_id=brand), world.account("vendor_admin", vendor_id=vendor)
    job = world.job(admin, cfg, quantity=50, vendor_id=vendor).json()
    url = f"/api/vendor/jobs/{job['id']}/files.zip"
    assert world.client.get(url, headers=vendor_admin).status_code == 409                 # not accepted yet
    world.client.post(f"/api/vendor/jobs/{job['id']}/accept", headers=vendor_admin, json={"press_id": press})
    ok = world.client.get(url, headers=vendor_admin)
    assert ok.status_code == 200 and len(zipfile.ZipFile(io.BytesIO(ok.content)).namelist()) == 2
    assert world.client.get(f"/api/vendor/jobs/{job['id']}", headers=vendor_admin).json()["status"] == "in_progress"
    other = world.account("vendor_admin", vendor_id=world.vendor("Other"))
    assert world.client.get(url, headers=other).status_code in (403, 404)                 # another vendor's job


def test_saving_a_qr_placement_without_the_address_is_refused_straight_away(world, monkeypatch):
    monkeypatch.setattr(config, "VERIFY_BASE_URL", "")
    brand = world.brand()
    cfg = world.artwork(brand)
    admin = world.account("brand_admin", brand_id=brand)
    placement = {"page": 0, "x_mm": 5.0, "y_mm": 5.0, "size_mm": 7.5, "rotation": 0, "white_backing": True,
                 "qr": {"x_mm": 40.0, "y_mm": 5.0, "size_mm": 14.0}}
    refused = world.client.patch(f"/api/brand/artwork/{cfg}", headers=admin, json={"placement": placement})
    assert refused.status_code == 422 and "verification address" in refused.json()["detail"]
    without = world.client.patch(f"/api/brand/artwork/{cfg}", headers=admin, json={"placement": {**placement, "qr": None}})
    assert without.status_code == 200
    monkeypatch.setattr(config, "VERIFY_BASE_URL", "https://verify.example.test")
    assert world.client.patch(f"/api/brand/artwork/{cfg}", headers=admin, json={"placement": placement}).status_code == 200
