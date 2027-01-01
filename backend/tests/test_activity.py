"""The activity pages: names instead of ids, search by name, and nobody else's people or business."""
import audit


def _feed(world, headers, side="brand", **params):
    answer = world.client.get(f"/api/{side}/activity", headers=headers, params=params)
    assert answer.status_code == 200, answer.text
    return answer.json()["events"]


def _name(world, username, name):
    world.db.accounts.update_one({"username": username}, {"$set": {"name": name}})


def _job_with_a_vendor(world):
    brand, vendor = world.brand("Acme"), world.vendor("City Print Works")
    world.engage(brand, vendor)
    press = world.press(vendor)
    boss = world.account("brand_admin", brand_id=brand, username="boss")
    printer = world.account("vendor_admin", vendor_id=vendor, username="sunil.printer")
    job = world.job(boss, world.artwork(brand), quantity=5, vendor_id=vendor).json()
    assert world.client.post(f"/api/vendor/jobs/{job['id']}/accept", headers=printer, json={"press_id": press}).status_code == 200
    return brand, vendor, boss, printer, job


def test_people_and_things_come_with_their_names(world):
    brand = world.brand("Acme")
    boss = world.account("brand_admin", brand_id=brand, username="boss")
    world.account("brand_member", brand_id=brand, username="lata.s", permissions=["scans"])
    _name(world, "boss", "Asha Sample")
    _name(world, "lata.s", "Lata Sample")
    lata = world.db.accounts.find_one({"username": "lata.s"})["id"]
    world.client.post(f"/api/brand/team/{lata}/suspend", headers=boss)
    (event,) = _feed(world, boss, prefix="team.")
    assert event["actor"] == "boss" and event["actor_name"] == "Asha Sample"
    assert event["names"][f"account:{lata}"] == "Lata Sample"

    # Somebody removed since is still named by what was written down at the time.
    world.client.delete(f"/api/brand/team/{lata}", headers=boss)
    removed = _feed(world, boss, prefix="team.remove")[0]
    assert f"account:{lata}" not in removed["names"] and removed["before"]["username"] == "lata.s"


def test_who_can_be_searched_by_name_or_username(world):
    brand = world.brand("Acme")
    boss = world.account("brand_admin", brand_id=brand, username="boss")
    second = world.account("brand_admin", brand_id=brand, username="admin2")
    _name(world, "admin2", "Lata Sample")
    for n, who in enumerate((boss, second, second)):
        world.client.post("/api/brand/team", headers=who, json={"username": f"new{n}", "role": "brand_member", "permissions": [],
                                                               "password": "a-long-password-1"})
    assert len(_feed(world, boss, actor="lata")) == 2 and len(_feed(world, boss, actor="ADMIN2")) == 2
    assert len(_feed(world, boss, actor="boss")) == 1 and _feed(world, boss, actor="nobody") == []


def test_one_filter_can_cover_several_kinds(world):
    for action in ("label.block", "alert.status", "team.add", "labelled.other"):
        audit.record(None, action, "brand:1", actor={"username": "x", "brand_id": 1})
    found = {e["action"] for e in audit.search(brand_id=1, action_prefix="label., alert.,")}
    assert found == {"label.block", "alert.status"}
    assert len(audit.search(brand_id=1, action_prefix=" , ")) == 4


def test_a_job_is_in_the_brands_log_and_in_its_printers(world):
    brand, vendor, boss, printer, job = _job_with_a_vendor(world)
    mine = {e["action"]: e for e in _feed(world, boss, prefix="printjob.")}
    theirs = {e["action"]: e for e in _feed(world, printer, side="vendor", prefix="printjob.")}
    assert set(mine) == set(theirs) == {"printjob.create", "printjob.accept"}
    assert mine["printjob.accept"]["names"][f"job:{job['id']}"] == job["name"]
    assert theirs["printjob.create"]["actor"] == "Acme"

    # Each side sees the other as a company, never which person there did it.
    assert mine["printjob.accept"]["actor"] == "City Print Works" and "sunil.printer" not in str(mine)
    assert "boss" not in str(theirs)


def test_a_printer_is_not_told_who_had_the_job_before(world):
    brand, vendor, boss, printer, job = _job_with_a_vendor(world)
    other = world.vendor("Sharp Labels")
    world.engage(brand, other)
    theirs = world.account("vendor_admin", vendor_id=other, username="other.admin")
    fresh = world.job(boss, job["config_id"], quantity=5, vendor_id=vendor, serial_start=50).json()
    moved = world.client.patch(f"/api/brand/print-jobs/{fresh['id']}", headers=boss, json={"vendor_id": other})
    assert moved.status_code == 200, moved.text
    (event,) = _feed(world, theirs, side="vendor", prefix="printjob.reassign")
    assert event["before"] is None and event["after"] == {"vendor_id": other}
    (own,) = _feed(world, boss, prefix="printjob.reassign")
    assert own["before"] == {"vendor_id": vendor}


def test_a_closed_job_says_who_closed_it(world):
    _, _, boss, printer, job = _job_with_a_vendor(world)
    done = world.client.post(f"/api/vendor/jobs/{job['id']}/close", headers=printer, json={"files_deleted": True, "plates_destroyed": True})
    assert done.status_code == 200, done.text
    (own,) = _feed(world, printer, side="vendor", prefix="printjob.close")
    assert own["actor"] == "sunil.printer" and own["after"]["unaccounted"] == 5
    (seen,) = _feed(world, boss, prefix="printjob.close")
    assert seen["actor"] == "City Print Works"


def test_what_staff_do_to_an_account_is_in_its_organisations_log(world):
    brand, vendor = world.brand("Acme"), world.vendor("City Print Works")
    boss = world.account("brand_admin", brand_id=brand, username="boss")
    printer = world.account("vendor_admin", vendor_id=vendor, username="sunil")
    world.account("brand_member", brand_id=brand, username="mina")
    world.account("vendor_operator", vendor_id=vendor, username="ravi")
    root = world.account("godmode")
    ids = {a["username"]: a["id"] for a in world.db.accounts.find()}
    for name in ("mina", "ravi"):
        answer = world.client.post(f"/api/godmode/accounts/{ids[name]}/suspend", headers=root)
        assert answer.status_code == 200, answer.text
    assert [(e["action"], e["target"]) for e in _feed(world, boss)] == [("account.suspend", f"brand:{brand}/account:{ids['mina']}")]
    assert [(e["action"], e["target"]) for e in _feed(world, printer, "vendor")] == [("account.suspend", f"vendor:{vendor}/account:{ids['ravi']}")]
