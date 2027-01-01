"""What a job is printed from. A printer's change stays on its own job, and no job changes halfway."""
import io

import pytest

PLACE = {"page": 0, "x_mm": 30.0, "y_mm": 30.0, "size_mm": 7.5, "rotation": 0, "white_backing": True}


@pytest.fixture()
def shop(world):
    """A brand, its printer, one artwork, and two jobs on it."""
    brand, vendor = world.brand("Acme"), world.vendor("City Print Works")
    world.engage(brand, vendor)

    class Shop:
        boss = world.account("brand_admin", brand_id=brand, username="boss")
        printer = world.account("vendor_admin", vendor_id=vendor, username="sunil")
        press = world.press(vendor)
        art = world.artwork(brand)
        job = world.job(boss, art, quantity=30, vendor_id=vendor).json()
        other = world.job(boss, art, quantity=5, vendor_id=vendor, serial_start=100).json()

        def accept(self, job):
            answer = world.client.post(f"/api/vendor/jobs/{job['id']}/accept", headers=self.printer, json={"press_id": self.press})
            assert answer.status_code == 200, answer.text

        def seen(self, job):
            return world.client.get(f"/api/vendor/jobs/{job['id']}", headers=self.printer).json()

        def brand_art(self):
            return world.client.get("/api/brand/artwork", headers=self.boss).json()[0]

        def move(self, job, **where):
            return world.client.patch(f"/api/vendor/jobs/{job['id']}/placement", headers=self.printer, json={**PLACE, **where})

        def brand_moves(self, **where):
            return world.client.patch(f"/api/brand/artwork/{self.art}", headers=self.boss, json={"placement": {**PLACE, **where}})

        def download(self, job, index=0):
            answer = world.client.get(f"/api/vendor/jobs/{job['id']}/files/{index}", headers=self.printer)
            assert answer.status_code == 200, answer.text
            return answer

        def keep(self, job, who=None):
            return world.client.post(f"/api/brand/print-jobs/{job['id']}/keep-artwork", headers=who or self.boss)

    shop = Shop()
    shop.brand, shop.vendor = brand, vendor
    return shop


def test_a_printers_move_changes_its_own_job_only(shop):
    """It used to change the brand's artwork, and with it every other job on that artwork."""
    assert shop.move(shop.job, x_mm=40.0).status_code == 200
    assert shop.seen(shop.job)["artwork"]["placement"]["x_mm"] == 40.0
    assert shop.seen(shop.other)["artwork"]["placement"]["x_mm"] == 5.0
    assert shop.brand_art()["placement"]["x_mm"] == 5.0
    # The brand is told on the job, without the whole copy being sent along.
    job = shop.seen(shop.job)
    assert job["art_changed_at"] and "art" not in job and not shop.seen(shop.other).get("art_changed_at")


def test_a_replaced_file_stays_on_the_job_too(world, shop):
    from reportlab.pdfgen import canvas
    page = io.BytesIO()
    c = canvas.Canvas(page, pagesize=(90 * 2.8346, 70 * 2.8346))
    c.drawString(20, 20, "trapped")
    c.save()
    answer = world.client.put(f"/api/vendor/jobs/{shop.job['id']}/artwork", headers=shop.printer,
                              files={"file": ("trapped.pdf", page.getvalue(), "application/pdf")})
    assert answer.status_code == 200, answer.text
    assert shop.seen(shop.job)["artwork"]["filename"] == "trapped.pdf"
    assert shop.seen(shop.other)["artwork"]["filename"] == shop.brand_art()["filename"] == "pack.pdf"


def test_changing_the_artwork_changes_no_job_that_is_already_made(world, shop):
    assert shop.brand_moves(x_mm=20.0).status_code == 200
    assert shop.seen(shop.job)["artwork"]["placement"]["x_mm"] == shop.seen(shop.other)["artwork"]["placement"]["x_mm"] == 5.0
    later = world.job(shop.boss, shop.art, quantity=5, vendor_id=shop.vendor, serial_start=200).json()
    assert shop.seen(later)["artwork"]["placement"]["x_mm"] == 20.0
    assert not shop.seen(shop.job).get("art_changed_at")                # nobody changed this job


def test_a_job_from_before_the_copies_keeps_what_it_had(world, shop):
    world.db.print_jobs.update_one({"id": shop.job["id"]}, {"$unset": {"art": ""}})
    assert shop.seen(shop.job)["artwork"]["placement"]["x_mm"] == 5.0
    shop.brand_moves(x_mm=60.0)
    assert shop.seen(shop.job)["artwork"]["placement"]["x_mm"] == 5.0
    assert shop.brand_art()["placement"]["x_mm"] == 60.0


def test_the_artwork_names_the_open_jobs_made_with_it(world, shop):
    own = world.job(shop.boss, shop.art, quantity=2, serial_start=300).json()
    names = lambda: [j["id"] for j in shop.brand_art()["open_jobs"]]
    assert names() == [own["id"], shop.other["id"], shop.job["id"]]
    # The brand's own job is never closed: once all its labels are declared it is done.
    assert world.client.get(f"/api/brand/print-jobs/{own['id']}/files/0", headers=shop.boss).status_code == 200
    done = world.client.post(f"/api/brand/print-jobs/{own['id']}/declarations", headers=shop.boss,
                             json={"from_serial": "AC0300", "to_serial": "AC0301", "outcome": "printed_ok"})
    assert done.status_code == 200, done.text
    assert names() == [shop.other["id"], shop.job["id"]]


def test_the_brand_changes_one_job_only(world, shop):
    url = f"/api/brand/print-jobs/{shop.job['id']}/artwork"
    moved = world.client.patch(url, headers=shop.boss, json={"placement": {**PLACE, "x_mm": 44.0}})
    assert moved.status_code == 200 and moved.json()["placement"]["x_mm"] == 44.0
    assert world.client.get(url, headers=shop.boss).json()["placement"]["x_mm"] == 44.0
    job = shop.seen(shop.job)
    assert job["artwork"]["placement"]["x_mm"] == 44.0 and job["art_changed_by"] == "brand"
    assert shop.seen(shop.other)["artwork"]["placement"]["x_mm"] == 5.0 == shop.brand_art()["placement"]["x_mm"]
    for path in ("file", "proof"):
        assert world.client.get(f"{url}/{path}", headers=shop.boss).content[:4] == b"%PDF"
    stranger = world.account("brand_admin", brand_id=world.brand("Other"), username="out")
    assert world.client.get(url, headers=stranger).status_code == 404
    assert world.client.patch(url, headers=stranger, json={"placement": PLACE}).status_code == 404
    # Once the printer has the first file, half a job can't look different from the other half.
    shop.accept(shop.job)
    shop.download(shop.job)
    late = world.client.patch(url, headers=shop.boss, json={"placement": PLACE})
    assert late.status_code == 409 and "Printing has started" in late.json()["detail"]


def test_the_brand_replaces_the_file_of_one_job(world, shop):
    from reportlab.pdfgen import canvas
    page = io.BytesIO()
    c = canvas.Canvas(page, pagesize=(90 * 2.8346, 70 * 2.8346))
    c.drawString(20, 20, "new")
    c.save()
    answer = world.client.put(f"/api/brand/print-jobs/{shop.job['id']}/artwork/file", headers=shop.boss,
                              files={"file": ("new.pdf", page.getvalue(), "application/pdf")})
    assert answer.status_code == 200, answer.text
    assert shop.seen(shop.job)["artwork"]["filename"] == "new.pdf" and shop.brand_art()["filename"] == "pack.pdf"


def test_a_proof_with_other_settings_saves_nothing(world, shop):
    url = f"/api/brand/artwork/{shop.art}/proof"
    proof = world.client.post(url, headers=shop.boss, json={"placement": {**PLACE, "x_mm": 50.0}, "sheet": {"enabled": True}})
    assert proof.status_code == 200 and proof.content[:4] == b"%PDF"
    assert shop.brand_art()["placement"]["x_mm"] == 5.0 and not shop.brand_art()["sheet"]["enabled"]
    assert world.client.post(url, headers=shop.boss, json={"label_format": "NH-C1"}).status_code in (403, 404)


def test_settings_given_with_a_new_job_are_kept_for_the_next(world, shop):
    made = world.job(shop.boss, shop.art, quantity=5, vendor_id=shop.vendor, serial_start=200, placement={**PLACE, "x_mm": 33.0})
    assert made.status_code == 200, made.text
    assert shop.seen(made.json())["artwork"]["placement"]["x_mm"] == 33.0 == shop.brand_art()["placement"]["x_mm"]
    assert shop.seen(shop.job)["artwork"]["placement"]["x_mm"] == 5.0
    # A job that is refused leaves the artwork as it was.
    refused = world.job(shop.boss, shop.art, quantity=5, serial_start=200, placement={**PLACE, "x_mm": 70.0})
    assert refused.status_code == 409 and shop.brand_art()["placement"]["x_mm"] == 33.0


def test_only_an_admin_gives_a_job_to_a_printer(world, shop):
    member = world.account("brand_member", brand_id=shop.brand, permissions=["labels"], username="mina")
    refused = world.job(member, shop.art, quantity=5, vendor_id=shop.vendor, serial_start=200)
    assert refused.status_code == 403 and refused.json()["detail"] == "Only a brand admin can choose the printing vendor"
    check = world.client.post("/api/brand/print-jobs/check", headers=member, json={"vendor_id": shop.vendor}).json()
    assert [p["field"] for p in check["problems"] if "printing vendor" in p["message"]] == ["vendor_id"]
    own = world.job(member, shop.art, quantity=5, serial_start=200)
    assert own.status_code == 200, own.text
    url = f"/api/brand/print-jobs/{own.json()['id']}"
    assert world.client.patch(url, headers=member, json={"vendor_id": shop.vendor}).status_code == 403
    assert world.client.get("/api/brand/run-defaults", headers=member, params={"product": "Honey"}).json()["defaults"]["vendor_id"] is None
    # Labels that are already on paper can't be sent to be printed again.
    world.client.get(f"{url}/files/0", headers=shop.boss)
    world.client.post(f"{url}/declarations", headers=shop.boss, json={"from_serial": "AC0200", "to_serial": "AC0200", "outcome": "printed_ok"})
    late = world.client.patch(url, headers=shop.boss, json={"vendor_id": shop.vendor})
    assert late.status_code == 409 and "already declared" in late.json()["detail"]


def test_a_new_job_can_start_from_a_chosen_old_one(world, shop):
    ask = lambda **q: world.client.get("/api/brand/run-defaults", headers=shop.boss, params=q).json()["defaults"]
    assert ask(product="Honey")["job_id"] == shop.other["id"]
    chosen = ask(job_id=shop.job["id"])
    assert (chosen["job_id"], chosen["job_name"], chosen["quantity"], chosen["vendor_id"]) == (shop.job["id"], "Run 1", 30, shop.vendor)


def test_the_brand_can_keep_a_printers_change_for_later_jobs(world, shop):
    assert shop.keep(shop.job).status_code == 409                       # nothing was changed
    shop.move(shop.job, x_mm=40.0)
    assert shop.keep(shop.job, who=shop.printer).status_code == 403
    stranger = world.account("brand_admin", brand_id=world.brand("Other"), username="out")
    assert shop.keep(shop.job, who=stranger).status_code == 404
    kept = shop.keep(shop.job)
    assert kept.status_code == 200 and kept.json()["placement"]["x_mm"] == 40.0
    assert shop.brand_art()["placement"]["x_mm"] == 40.0 and shop.brand_art()["name"] == "Pack"
    job = shop.seen(shop.job)
    assert job["art_kept_at"] >= job["art_changed_at"]


def test_the_printers_proof_is_of_the_jobs_own_label_type(world, shop, monkeypatch):
    from fastapi import Response
    from api import print_api
    asked = []
    monkeypatch.setattr(print_api, "_proof", lambda doc, label_format="classic": asked.append((doc["id"], label_format)) or Response("ok"))
    world.db.print_jobs.update_one({"id": shop.job["id"]}, {"$set": {"label_format": "NH-C1"}})
    for job in (shop.job, shop.other):
        assert world.client.get(f"/api/vendor/jobs/{job['id']}/proof", headers=shop.printer).status_code == 200
    assert [f for _, f in asked] == ["NH-C1", "classic"]


def test_serials_can_be_typed_in_any_capitals_or_by_number(world, shop):
    shop.accept(shop.job)
    shop.download(shop.job)
    url = f"/api/vendor/jobs/{shop.job['id']}/declarations"

    def declare(first, last, outcome="printed_ok", reason=None):
        return world.client.post(url, headers=shop.printer, json={"from_serial": first, "to_serial": last, "outcome": outcome, "reason": reason})

    done = declare("ac0001", " AC0004 ").json()["declaration"]
    assert (done["from_serial"], done["to_serial"], done["units"]) == ("AC0001", "AC0004", 4)
    assert declare("5", "5").json()["declaration"]["from_serial"] == "AC0005"
    outside = declare("AC0006", "99")
    assert outside.status_code == 422 and outside.json()["detail"] == "99 is not in this job. It runs from AC0001 to AC0030."
    assert "must come before" in declare("8", "7").json()["detail"]
    again = declare("5", "5")
    assert again.status_code == 409 and again.json()["detail"] == "AC0005 is already declared. Each label can be declared once."
    assert declare("4", "9").json()["detail"].startswith("AC0004 and AC0005 are already declared.")
    assert declare("1", "9").json()["detail"].startswith("AC0001 to AC0005 are already declared.")
    declare("8", "8", "rejected", "smeared")
    assert declare("1", "9").json()["detail"].startswith("AC0001, AC0002 and 4 more are already declared.")


def test_both_sides_are_told_what_comes_out_of_the_printer(world, shop):
    """Nothing on a label says its serial, so the page tells how many labels are on a sheet, and of what size."""
    mine = world.client.get(f"/api/brand/print-jobs/{shop.job['id']}", headers=shop.boss).json()["prints"]
    assert mine == shop.seen(shop.job)["prints"]
    assert mine["per_sheet"] == 1 and mine["pages"] == 1 and mine["code_page"] == 0
    page = shop.brand_art()["pages"][0]
    assert (mine["width_mm"], mine["height_mm"]) == (page["width_mm"], page["height_mm"])
    # A sheet chosen for this job alone counts for this job alone.
    sheet = {"enabled": True, "paper": "A4", "orientation": "portrait", "margin_mm": 10, "gutter_mm": 10, "columns": None, "rows": None, "crop_marks": True}
    assert world.client.patch(f"/api/brand/print-jobs/{shop.job['id']}/artwork", headers=shop.boss, json={"sheet": sheet}).status_code == 200
    sheeted = shop.seen(shop.job)["prints"]
    assert sheeted["per_sheet"] > 1 and sheeted["paper"] == "A4"
    assert shop.seen(shop.other)["prints"]["per_sheet"] == 1


def test_a_save_from_a_page_opened_before_the_other_side_changed_it_is_refused(world, shop):
    """The later save used to undo the other one without a word."""
    vendor_url = f"/api/vendor/jobs/{shop.job['id']}/placement"
    brand_url = f"/api/brand/print-jobs/{shop.job['id']}/artwork"
    assert shop.seen(shop.job)["artwork"]["art_changed_at"] is None
    first = world.client.patch(vendor_url, headers=shop.printer, params={"seen": "none"}, json={**PLACE, "x_mm": 40.0})
    assert first.status_code == 200, first.text
    at = first.json()["art_changed_at"]
    assert at and at == world.client.get(brand_url, headers=shop.boss).json()["art_changed_at"] == shop.seen(shop.job)["artwork"]["art_changed_at"]

    late = world.client.patch(brand_url, headers=shop.boss, params={"seen": "none"}, json={"placement": {**PLACE, "x_mm": 20.0}})
    assert late.status_code == 409 and "Someone else changed" in late.json()["detail"]
    for who, url in ((shop.printer, f"/api/vendor/jobs/{shop.job['id']}/artwork"), (shop.boss, f"{brand_url}/file")):
        file = world.client.put(url, headers=who, params={"seen": "none"}, files={"file": ("a.pdf", b"%PDF-1.4", "application/pdf")})
        assert file.status_code == 409 and "Someone else changed" in file.json()["detail"]
    assert shop.seen(shop.job)["artwork"]["placement"]["x_mm"] == 40.0

    # Having looked at it again, the change goes through; the same page can then save a second time.
    again = world.client.patch(brand_url, headers=shop.boss, params={"seen": at}, json={"placement": {**PLACE, "x_mm": 20.0}})
    assert again.status_code == 200, again.text
    more = world.client.patch(brand_url, headers=shop.boss, params={"seen": again.json()["art_changed_at"]}, json={"placement": {**PLACE, "x_mm": 22.0}})
    assert more.status_code == 200, more.text
    # A dashboard from before this check sends nothing, and works as it did.
    assert shop.move(shop.job, x_mm=30.0).status_code == 200
