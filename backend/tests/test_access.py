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
