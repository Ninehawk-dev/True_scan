"""Who can see and do what. Every case here is a way one party could reach another party's data."""
import codes


def _job(world, quantity=10):
    brand, vendor = world.brand("Acme"), world.vendor("PrintCo")
    world.engage(brand, vendor)
    press = world.press(vendor)
    cfg = world.artwork(brand)
    admin = world.account("brand_admin", brand_id=brand)
    vendor_admin = world.account("vendor_admin", vendor_id=vendor)
    job = world.job(admin, cfg, quantity=quantity, vendor_id=vendor).json()
    return brand, vendor, press, admin, vendor_admin, job


def test_signed_out_requests_get_nothing(world):
    for path in ("/api/vendor/jobs", "/api/brand/print-jobs", "/api/brand/vendors", "/api/godmode/vendors", "/api/godmode/audit"):
        assert world.client.get(path).status_code == 401, path


def test_a_brand_cannot_see_another_brands_jobs(world):
    _, _, _, admin_a, _, job = _job(world)
    brand_b = world.brand("Other brand")
    admin_b = world.account("brand_admin", brand_id=brand_b)
    assert world.client.get(f"/api/brand/print-jobs/{job['id']}", headers=admin_b).status_code == 404
    assert world.client.get(f"/api/brand/print-jobs/{job['id']}/counts", headers=admin_b).status_code == 404
    assert world.client.get(f"/api/brand/print-jobs/{job['id']}/files/0", headers=admin_b).status_code == 404
    assert world.client.get("/api/brand/print-jobs", headers=admin_b).json() == []
    assert world.client.get(f"/api/brand/print-jobs/{job['id']}", headers=admin_a).status_code == 200


def test_a_brand_cannot_ask_for_another_brand_by_id(world):
    _, _, _, _, _, job = _job(world)
    brand_b = world.brand("Other brand")
    admin_b = world.account("brand_admin", brand_id=brand_b)
    r = world.client.get("/api/brand/print-jobs", headers=admin_b, params={"brand_id": job["brand_id"]})
    assert r.status_code == 403


def test_a_vendor_cannot_see_another_vendors_jobs(world):
    _, _, press, _, _, job = _job(world)
    stranger = world.account("vendor_admin", vendor_id=world.vendor("Rival Press"))
    c = world.client
    assert c.get("/api/vendor/jobs", headers=stranger).json() == []
    # 404, not 403: a rival can't even learn that this job number exists.
    for method, path in (("get", f"/api/vendor/jobs/{job['id']}"), ("get", f"/api/vendor/jobs/{job['id']}/counts"),
                         ("get", f"/api/vendor/jobs/{job['id']}/files/0"), ("get", f"/api/vendor/jobs/{job['id']}/artwork")):
        assert getattr(c, method)(path, headers=stranger).status_code == 404, path
    assert c.post(f"/api/vendor/jobs/{job['id']}/accept", headers=stranger, json={"press_id": press}).status_code == 404
    body = {"from_serial": "AC0001", "to_serial": "AC0002", "outcome": "rejected", "reason": "x"}
    assert c.post(f"/api/vendor/jobs/{job['id']}/declarations", headers=stranger, json=body).status_code == 404
    assert c.post(f"/api/vendor/jobs/{job['id']}/close", headers=stranger, json={"files_deleted": True, "plates_destroyed": True}).status_code == 404


def test_old_partner_paths_are_the_same_handlers(world):
    _, _, _, _, vendor_admin, job = _job(world)
    stranger = world.account("vendor_admin", vendor_id=world.vendor("Rival Press"))
    assert world.client.get("/api/partner/jobs", headers=vendor_admin).json()[0]["id"] == job["id"]
    assert world.client.get(f"/api/partner/jobs/{job['id']}", headers=stranger).status_code == 404


def test_brands_and_vendors_cannot_use_each_others_routes(world):
    _, _, _, admin, vendor_admin, job = _job(world)
    c = world.client
    assert c.get("/api/vendor/jobs", headers=admin).status_code == 403
    assert c.get("/api/brand/print-jobs", headers=vendor_admin).status_code == 403
    assert c.get("/api/brand/vendors", headers=vendor_admin).status_code == 403
    assert c.post("/api/brand/vendors", headers=vendor_admin, json={"vendor_id": 1}).status_code == 403
    assert c.get("/api/godmode/vendors", headers=admin).status_code == 403
    assert c.get("/api/godmode/vendors", headers=vendor_admin).status_code == 403
    assert c.post("/api/godmode/presses/1/decision", headers=vendor_admin, json={"decision": "approved"}).status_code == 403


def test_an_operator_can_report_waste_but_nothing_else(world, db):
    _, vendor, press, _, vendor_admin, job = _job(world)
    operator = world.account("vendor_operator", vendor_id=vendor)
    c, jid = world.client, job["id"]
    c.post(f"/api/vendor/jobs/{jid}/accept", headers=vendor_admin, json={"press_id": press})
    c.get(f"/api/vendor/jobs/{jid}/files/0", headers=vendor_admin)

    assert c.get(f"/api/vendor/jobs/{jid}", headers=operator).status_code == 200
    assert "artwork" not in c.get(f"/api/vendor/jobs/{jid}", headers=operator).json()
    assert c.get(f"/api/vendor/jobs/{jid}/files/0", headers=operator).status_code == 403          # no print files
    assert c.get(f"/api/vendor/jobs/{jid}/artwork", headers=operator).status_code == 403
    assert c.get(f"/api/vendor/jobs/{jid}/proof", headers=operator).status_code == 403
    assert c.post(f"/api/vendor/jobs/{jid}/accept", headers=operator, json={"press_id": press}).status_code == 403
    assert c.post(f"/api/vendor/jobs/{jid}/close", headers=operator, json={"files_deleted": True, "plates_destroyed": True}).status_code == 403
    assert c.post("/api/vendor/presses", headers=operator, json={"name": "X", "technology": "offset"}).status_code == 403
    assert c.get("/api/vendor/team", headers=operator).status_code == 403

    declare = lambda outcome: c.post(f"/api/vendor/jobs/{jid}/declarations", headers=operator, json={
        "from_serial": "AC0001", "to_serial": "AC0002", "outcome": outcome, "reason": "torn"})
    assert declare("printed_ok").status_code == 403                  # only an admin says what printed fine
    assert declare("unused_returned").status_code == 403
    assert declare("rejected").status_code == 200
    assert codes.job_counts(jid)["rejected"] == 2


def test_revoking_an_engagement_stops_new_work_but_not_the_accounting(world, db):
    brand, vendor, press, admin, vendor_admin, job = _job(world)
    c, jid = world.client, job["id"]
    c.post(f"/api/vendor/jobs/{jid}/accept", headers=vendor_admin, json={"press_id": press})
    c.get(f"/api/vendor/jobs/{jid}/files/0", headers=vendor_admin)
    assert c.delete(f"/api/brand/vendors/{vendor}", headers=admin).status_code == 200

    assert c.get(f"/api/vendor/jobs/{jid}/files/0", headers=vendor_admin).status_code == 403     # no more files
    assert c.get(f"/api/vendor/jobs/{jid}/artwork", headers=vendor_admin).status_code == 403
    assert c.get(f"/api/vendor/jobs/{jid}", headers=vendor_admin).status_code == 200            # can still see it
    declared = c.post(f"/api/vendor/jobs/{jid}/declarations", headers=vendor_admin,
                      json={"from_serial": "AC0001", "to_serial": "AC0010", "outcome": "printed_ok"})
    assert declared.status_code == 200
    closed = c.post(f"/api/vendor/jobs/{jid}/close", headers=vendor_admin, json={"files_deleted": True, "plates_destroyed": True})
    assert closed.status_code == 200 and closed.json()["counts"]["printed_ok"] == 10


def test_a_new_job_needs_an_active_engagement(world):
    brand, vendor = world.brand(), world.vendor()
    cfg = world.artwork(brand)
    admin = world.account("brand_admin", brand_id=brand)
    assert world.job(admin, cfg, vendor_id=vendor).status_code == 422          # never engaged
    world.engage(brand, vendor, status="revoked")
    assert world.job(admin, cfg, vendor_id=vendor).status_code == 422          # engaged once, then ended
    assert world.job(admin, cfg, vendor_id=None).json()["status"] == "draft"   # no vendor yet is allowed


def test_engage_and_revoke_through_the_api(world):
    brand, vendor = world.brand(), world.vendor("PrintCo")
    admin = world.account("brand_admin", brand_id=brand)
    member = world.account("brand_member", brand_id=brand, permissions=["labels"])
    c = world.client
    assert [v["name"] for v in c.get("/api/brand/vendors/directory", headers=admin).json()] == ["PrintCo"]
    assert c.post("/api/brand/vendors", headers=member, json={"vendor_id": vendor}).status_code == 403   # admins only
    assert c.post("/api/brand/vendors", headers=admin, json={"vendor_id": vendor}).status_code == 200
    assert c.post("/api/brand/vendors", headers=admin, json={"vendor_id": vendor}).status_code == 409
    assert c.post("/api/brand/vendors", headers=admin, json={"vendor_id": 9999}).status_code == 404
    assert c.get("/api/brand/vendors/directory", headers=admin).json() == []                              # already engaged
    assert c.delete(f"/api/brand/vendors/{vendor}", headers=admin).status_code == 200
    assert c.delete(f"/api/brand/vendors/{vendor}", headers=admin).status_code == 404
    assert c.post("/api/brand/vendors", headers=admin, json={"vendor_id": vendor}).status_code == 200      # can be re-engaged
    assert [e["status"] for e in c.get("/api/brand/vendors", headers=admin).json()] == ["active"]


def test_godmode_creates_a_vendor_and_approves_a_press(world, db):
    god = world.account("godmode")
    c = world.client
    made = c.post("/api/godmode/vendors", headers=god, json={"name": "Shree Prints", "admin_username": "shree.admin",
                                                              "admin_password": "a-long-password-1"})
    assert made.status_code == 200, made.text
    vendor_id = made.json()["vendor"]["id"]
    assert made.json()["admin"]["role"] == "vendor_admin" and made.json()["admin"]["vendor_id"] == vendor_id
    assert "password_hash" not in made.json()["admin"]
    assert c.post("/api/godmode/vendors", headers=god, json={"name": "shree prints", "admin_username": "x.y.z",
                                                              "admin_password": "a-long-password-1"}).status_code == 409

    vendor_admin = world.account("vendor_admin", vendor_id=vendor_id)
    pressed = c.post("/api/vendor/presses", headers=vendor_admin, json={"name": "Heidelberg", "technology": "offset", "dpi": 2400})
    assert pressed.status_code == 200 and pressed.json()["status"] == "pending"
    press_id = pressed.json()["id"]
    assert c.post(f"/api/godmode/presses/{press_id}/decision", headers=god, json={"decision": "approved"}).status_code == 200
    assert c.get("/api/vendor/presses", headers=vendor_admin).json()[0]["status"] == "approved"
    assert [p["id"] for p in c.get("/api/godmode/presses", headers=god, params={"status": "approved"}).json()] == [press_id]


NEW_VENDOR = {"name": "Shree Prints", "admin_username": "Shree.Admin", "admin_name": "Asha", "admin_password": "a-long-password-1"}


def test_a_brand_adds_its_own_vendor_and_gives_it_a_job(world, db):
    brand = world.brand("Acme")
    admin, c = world.account("brand_admin", brand_id=brand), world.client
    made = c.post("/api/brand/vendors/new", headers=admin, json=NEW_VENDOR)
    assert made.status_code == 200, made.text
    vendor = made.json()["vendor"]["id"]
    assert made.json()["vendor"]["name"] == "Shree Prints" and made.json()["admin"] == {"username": "shree.admin"}
    assert "password" not in made.text
    assert [(e["vendor_name"], e["status"]) for e in c.get("/api/brand/vendors", headers=admin).json()] == [("Shree Prints", "active")]
    assert c.get("/api/brand/vendors/directory", headers=admin).json() == []

    # Its first admin signs in with the temporary password, must choose another, and then sees only its own side.
    signed_in = c.post("/api/auth/login", json={"username": "shree.admin", "password": "a-long-password-1"}).json()
    assert signed_in["account"]["must_change_password"] is True and signed_in["account"]["role"] == "vendor_admin"
    assert db.accounts.find_one({"username": "shree.admin"})["vendor_id"] == vendor
    db.accounts.update_one({"username": "shree.admin"}, {"$set": {"must_change_password": False}})
    printer = {"Authorization": f"Bearer {signed_in['token']}"}
    assert c.get("/api/brand/vendors", headers=printer).status_code == 403

    # It can be offered a job straight away, and still can't accept one on a press nobody has approved.
    job = world.job(admin, world.artwork(brand), quantity=5, vendor_id=vendor).json()
    assert [j["id"] for j in c.get("/api/vendor/jobs", headers=printer).json()] == [job["id"]]
    press = c.post("/api/vendor/presses", headers=printer, json={"name": "Press 1", "technology": "offset"}).json()
    assert press["status"] == "pending"
    assert c.post(f"/api/vendor/jobs/{job['id']}/accept", headers=printer, json={"press_id": press["id"]}).status_code >= 400
    god = world.account("godmode")
    assert c.post(f"/api/godmode/presses/{press['id']}/decision", headers=god, json={"decision": "approved"}).status_code == 200
    assert c.post(f"/api/vendor/jobs/{job['id']}/accept", headers=printer, json={"press_id": press["id"]}).status_code == 200


def test_only_a_brand_admin_adds_a_vendor_and_only_for_its_own_brand(world, db):
    brand, other = world.brand("Acme"), world.brand("Other")
    c = world.client
    member = world.account("brand_member", brand_id=brand, permissions=["labels"])
    printer = world.account("vendor_admin", vendor_id=world.vendor("Rival Press"))
    assert c.post("/api/brand/vendors/new", json=NEW_VENDOR).status_code == 401
    assert c.post("/api/brand/vendors/new", headers=member, json=NEW_VENDOR).status_code == 403
    assert c.post("/api/brand/vendors/new", headers=printer, json=NEW_VENDOR).status_code == 403
    admin = world.account("brand_admin", brand_id=brand)
    assert c.post("/api/brand/vendors/new", headers=admin, params={"brand_id": other}, json=NEW_VENDOR).status_code == 403
    assert db.vendors.count_documents({}) == 1 and db.accounts.count_documents({"username": "shree.admin"}) == 0


def test_a_vendor_a_brand_added_stays_out_of_other_brands_lists(world, db):
    brand, other = world.brand("Acme"), world.brand("Other")
    world.vendor("PrintCo")
    admin, stranger, god = world.account("brand_admin", brand_id=brand), world.account("brand_admin", brand_id=other), world.account("godmode")
    c = world.client
    vendor = c.post("/api/brand/vendors/new", headers=admin, json=NEW_VENDOR).json()["vendor"]["id"]
    names = lambda headers, **params: [v["name"] for v in c.get("/api/brand/vendors/directory", headers=headers, params=params).json()]

    assert names(stranger) == ["PrintCo"]
    assert c.post("/api/brand/vendors", headers=stranger, json={"vendor_id": vendor}).status_code == 404   # not by its number either
    # Ended by mistake: the brand that added it can pick it again.
    assert c.delete(f"/api/brand/vendors/{vendor}", headers=admin).status_code == 200
    assert names(admin) == ["PrintCo", "Shree Prints"]
    assert c.post("/api/brand/vendors", headers=admin, json={"vendor_id": vendor}).status_code == 200
    # The platform can connect it to another brand, which may then come back to it as well.
    assert names(god, brand_id=other) == ["PrintCo", "Shree Prints"]
    assert c.post("/api/brand/vendors", headers=god, params={"brand_id": other}, json={"vendor_id": vendor}).status_code == 200
    assert c.delete(f"/api/brand/vendors/{vendor}", headers=stranger).status_code == 200
    assert names(stranger) == ["PrintCo", "Shree Prints"]

    listed = {v["name"]: v["added_by_brand_name"] for v in c.get("/api/godmode/vendors", headers=god).json()}
    assert listed == {"PrintCo": None, "Shree Prints": "Acme"}
    assert c.get(f"/api/godmode/vendors/{vendor}", headers=god).json()["vendor"]["added_by_brand_name"] == "Acme"


def test_a_vendor_name_or_username_that_is_taken_is_refused_in_plain_words(world, db):
    brand, other = world.brand("Acme"), world.brand("Other")
    admin, stranger = world.account("brand_admin", brand_id=brand), world.account("brand_admin", brand_id=other)
    world.vendor("PrintCo")
    c = world.client
    add = lambda headers, **change: c.post("/api/brand/vendors/new", headers=headers, json={**NEW_VENDOR, **change})
    assert add(admin).status_code == 200

    listed = add(admin, name="printCO", admin_username="a.new.one")
    assert listed.status_code == 409 and "Choose it from the list" in listed.json()["detail"]
    mine = add(admin, name="shree  prints", admin_username="a.new.one")
    assert mine.status_code == 409 and mine.json()["detail"] == "You already work with Shree Prints"
    theirs = add(stranger, admin_username="a.new.one")
    assert theirs.status_code == 409 and "Ask TrueScan to connect you" in theirs.json()["detail"] and "Acme" not in theirs.text
    taken = add(stranger, name="Another Press")                                 # the username belongs to someone else
    assert taken.status_code == 409 and "username" in taken.json()["detail"]
    assert sorted(v["name"] for v in db.vendors.find({})) == ["PrintCo", "Shree Prints"]   # nothing half made


def test_both_sides_read_in_their_activity_who_opened_the_vendor(world, db):
    brand = world.brand("Acme")
    admin, c = world.account("brand_admin", brand_id=brand), world.client
    vendor = c.post("/api/brand/vendors/new", headers=admin, json=NEW_VENDOR).json()["vendor"]["id"]
    seen = c.get("/api/brand/activity", headers=admin, params={"prefix": "engagement.,vendor.create"}).json()["events"]
    assert [e["action"] for e in seen] == ["engagement.create", "vendor.create"]
    assert seen[1]["names"][f"vendor:{vendor}"] == "Shree Prints"
    printer = world.account("vendor_admin", vendor_id=vendor)
    theirs = [e for e in c.get("/api/vendor/activity", headers=printer).json()["events"] if e["action"] == "vendor.create"]
    assert [(e["actor"], e["names"][f"brand:{brand}"]) for e in theirs] == [("Acme", "Acme")]


def test_a_vendor_cannot_approve_its_own_press(world):
    vendor = world.vendor()
    vendor_admin = world.account("vendor_admin", vendor_id=vendor)
    press = world.press(vendor, status="pending")
    assert world.client.post(f"/api/godmode/presses/{press}/decision", headers=vendor_admin, json={"decision": "approved"}).status_code == 403


def test_team_rules(world, db):
    vendor = world.vendor()
    vendor_admin = world.account("vendor_admin", vendor_id=vendor, username="lead")
    c = world.client
    added = c.post("/api/vendor/team", headers=vendor_admin, json={"username": "floor.one", "password": "a-long-password-1"})
    assert added.status_code == 200 and added.json()["role"] == "vendor_operator"
    # The new account belongs to this vendor and nowhere else.
    assert db.accounts.find_one({"username": "floor.one"})["vendor_id"] == vendor
    lead = db.accounts.find_one({"username": "lead"})["id"]
    assert c.delete(f"/api/vendor/team/{lead}", headers=vendor_admin).status_code == 400            # not yourself
    other = world.account("vendor_admin", vendor_id=world.vendor("Rival"), username="rival")
    assert c.delete(f"/api/vendor/team/{added.json()['id']}", headers=other).status_code == 404      # not another vendor's person
    assert c.delete(f"/api/vendor/team/{added.json()['id']}", headers=vendor_admin).status_code == 200


def test_a_brand_always_keeps_an_admin(world, db):
    brand = world.brand()
    first = world.account("brand_admin", brand_id=brand, username="first.admin")
    first_id = db.accounts.find_one({"username": "first.admin"})["id"]
    god = world.account("godmode")
    c, scope = world.client, {"brand_id": brand}

    # The only admin can't be removed or demoted, even by Godmode acting for the brand.
    assert c.delete(f"/api/brand/team/{first_id}", headers=god, params=scope).status_code == 409
    assert c.patch(f"/api/brand/team/{first_id}", headers=god, params=scope, json={"role": "brand_member"}).status_code == 409
    assert db.accounts.find_one({"id": first_id})["role"] == "brand_admin"

    # With a second admin, one can go.
    world.account("brand_admin", brand_id=brand, username="second.admin")
    second_id = db.accounts.find_one({"username": "second.admin"})["id"]
    assert c.delete(f"/api/brand/team/{second_id}", headers=first).status_code == 200
    assert c.delete(f"/api/brand/team/{first_id}", headers=god, params=scope).status_code == 409

def test_partner_accounts_can_no_longer_be_created(world):
    brand = world.brand()
    admin = world.account("brand_admin", brand_id=brand)
    r = world.client.post("/api/brand/team", headers=admin, json={"username": "old.partner", "role": "partner", "password": "a-long-password-1"})
    assert r.status_code == 422


def test_me_reports_what_the_account_may_do(world):
    vendor = world.vendor("PrintCo")
    operator = world.account("vendor_operator", vendor_id=vendor)
    me = world.client.get("/api/auth/me", headers=operator).json()
    assert me["vendor_name"] == "PrintCo" and me["permissions_granted"] == ["job:declare_reject", "job:read"]
    assert "password_hash" not in me and "totp_secret_enc" not in me
