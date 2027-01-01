"""Brand admin tools: team status, suspend/reactivate, the brand's own activity feed, vendor presses."""
import audit


def _login(client, username, password="a-long-password-1"):
    return client.post("/api/auth/login", json={"username": username, "password": password})


def _id(world, username):
    return world.db.accounts.find_one({"username": username})["id"]


def test_team_rows_show_status_and_authenticator(world):
    brand = world.brand()
    admin = world.account("brand_admin", brand_id=brand, username="boss")
    world.account("brand_member", brand_id=brand, username="kim", permissions=["scans"])
    world.db.accounts.update_one({"username": "kim"}, {"$set": {"totp_enrolled": True}})
    rows = {r["username"]: r for r in world.client.get("/api/brand/team", headers=admin).json()}
    assert rows["boss"]["status"] == "active" and rows["boss"]["mfa_enrolled"] is False
    assert rows["kim"]["mfa_enrolled"] is True


def test_admin_can_suspend_and_reactivate_a_member(world):
    brand = world.brand()
    admin = world.account("brand_admin", brand_id=brand, username="boss")
    kim_headers = world.account("brand_member", brand_id=brand, username="kim", permissions=["scans"])
    kim, c = _id(world, "kim"), world.client
    assert c.get("/api/brand/overview", headers=kim_headers).status_code == 200

    done = c.post(f"/api/brand/team/{kim}/suspend", headers=admin)
    assert done.status_code == 200 and done.json()["status"] == "suspended"
    assert c.get("/api/brand/overview", headers=kim_headers).status_code == 401
    blocked = _login(c, "kim")
    assert blocked.status_code == 403 and blocked.json()["code"] == "account_suspended"

    assert c.post(f"/api/brand/team/{kim}/reactivate", headers=admin).json()["status"] == "active"
    assert _login(c, "kim").status_code == 200
    assert {"team.suspend", "team.reactivate"} <= {e["action"] for e in audit.recent(20)}


def test_you_cannot_suspend_yourself_or_the_last_active_admin(world):
    brand = world.brand()
    admin = world.account("brand_admin", brand_id=brand, username="boss")
    boss, c = _id(world, "boss"), world.client
    assert c.post(f"/api/brand/team/{boss}/suspend", headers=admin).status_code == 400

    world.account("brand_admin", brand_id=brand, username="second")
    second = _id(world, "second")
    assert c.post(f"/api/brand/team/{second}/suspend", headers=admin).status_code == 200
    # "second" is now suspended, so "boss" is the only *active* admin: Godmode can't demote or remove boss.
    gm = world.account("godmode")
    assert c.patch(f"/api/brand/team/{boss}?brand_id={brand}", headers=gm, json={"role": "brand_member"}).status_code == 409
    assert c.delete(f"/api/brand/team/{boss}?brand_id={brand}", headers=gm).status_code == 409
    # Once "second" is back, the same change is allowed.
    c.post(f"/api/brand/team/{second}/reactivate", headers=admin)
    assert c.patch(f"/api/brand/team/{boss}?brand_id={brand}", headers=gm, json={"role": "brand_member"}).status_code == 200


def test_members_and_other_brands_cannot_use_team_tools(world):
    brand, other_brand = world.brand("Acme"), world.brand("Other")
    admin = world.account("brand_admin", brand_id=brand, username="boss")
    member = world.account("brand_member", brand_id=brand, username="kim", permissions=["scans"])
    stranger = world.account("brand_admin", brand_id=other_brand, username="out")
    kim, c = _id(world, "kim"), world.client
    assert c.post(f"/api/brand/team/{kim}/suspend", headers=member).status_code == 403
    assert c.post(f"/api/brand/team/{kim}/suspend", headers=stranger).status_code == 404
    assert c.get("/api/brand/activity", headers=member).status_code == 403
    assert c.get("/api/brand/activity", headers=admin).status_code == 200


def test_brand_activity_shows_its_own_events_only_and_hides_internals(world):
    brand, other_brand = world.brand("Acme"), world.brand("Other")
    admin = world.account("brand_admin", brand_id=brand, username="boss")
    other = world.account("brand_admin", brand_id=other_brand, username="out")
    world.account("brand_member", brand_id=brand, username="kim", permissions=["scans"])
    kim, c = _id(world, "kim"), world.client
    c.post(f"/api/brand/team/{kim}/suspend", headers=admin)
    c.post("/api/brand/team", headers=other, json={"username": "zed", "role": "brand_member", "permissions": [],
                                                  "password": "a-long-password-1"})
    feed = c.get("/api/brand/activity", headers=admin).json()
    actions = {e["action"] for e in feed["events"]}
    assert "team.suspend" in actions
    assert all(e["actor"] != "out" for e in feed["events"])
    assert all(set(e) <= {"seq", "at", "actor", "actor_name", "role", "action", "target", "names", "before", "after"}
               for e in feed["events"])
    assert "hash" not in str(feed) and "ip" not in feed["events"][0]


def test_brand_activity_filters_and_pages(world):
    brand = world.brand()
    admin = world.account("brand_admin", brand_id=brand, username="boss")
    c = world.client
    for n in range(4):
        c.post("/api/brand/team", headers=admin, json={"username": f"member{n}", "role": "brand_member", "permissions": [],
                                                      "password": "a-long-password-1"})
    first = c.get("/api/brand/activity", headers=admin, params={"limit": 2, "prefix": "team."}).json()
    assert len(first["events"]) == 2 and first["next_before"]
    second = c.get("/api/brand/activity", headers=admin, params={"limit": 2, "prefix": "team.", "before_seq": first["next_before"]}).json()
    assert second["events"] and second["events"][0]["seq"] < first["next_before"]
    assert c.get("/api/brand/activity", headers=admin, params={"prefix": "nothing."}).json()["events"] == []


def test_brand_vendors_list_approved_presses_and_open_jobs(world):
    brand, vendor = world.brand(), world.vendor("PrintCo")
    admin = world.account("brand_admin", brand_id=brand)
    world.engage(brand, vendor)
    world.db.presses.insert_one({"id": 1, "vendor_id": vendor, "name": "Heidelberg", "technology": "offset", "status": "approved"})
    world.db.presses.insert_one({"id": 2, "vendor_id": vendor, "name": "Draft press", "technology": "flexo", "status": "pending"})
    row = world.client.get("/api/brand/vendors", headers=admin).json()[0]
    assert row["presses"] == [{"name": "Heidelberg", "technology": "offset"}]
    assert row["jobs"] == 0 and row["jobs_open"] == 0


def test_one_label_at_a_time_never_repeats_a_serial(world):
    """Reports and recalls find a label by its serial. A second label with the same one was made without a word."""
    brand = world.brand("Acme")
    boss = world.account("brand_admin", brand_id=brand)
    assert world.job(boss, world.artwork(brand), quantity=2).status_code == 200
    for typed in ("AC0001", " ac0001 "):
        answer = world.client.post("/api/brand/labels", headers=boss, json={
            "serial_number": typed, "product": {"name": "Honey", "brand": "Acme", "batch_no": "B1", "mfg_date": "2026-01-01",
                                                "expiry_date": "2027-01-01", "origin": "India", "description": "Pure honey"}})
        assert answer.status_code == 409 and "already exists" in answer.json()["detail"], answer.text
    labels = world.client.get("/api/brand/labels", headers=boss).json()
    assert [(r["serial"], r["label_status"]) for r in labels] and {r["label_status"] for r in labels} == {"not_active"}
