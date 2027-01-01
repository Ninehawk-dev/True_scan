"""Vendor admin tools: team suspend/reset, re-sending a rejected press, and the vendor's own activity feed."""
import audit


def _login(client, username, password="a-long-password-1"):
    return client.post("/api/auth/login", json={"username": username, "password": password})


def _id(world, username):
    return world.db.accounts.find_one({"username": username})["id"]


def test_team_rows_show_status_and_authenticator(world):
    vendor = world.vendor()
    admin = world.account("vendor_admin", vendor_id=vendor, username="vboss")
    world.account("vendor_operator", vendor_id=vendor, username="op")
    world.db.accounts.update_one({"username": "vboss"}, {"$set": {"totp_enrolled": True}})
    rows = {r["username"]: r for r in world.client.get("/api/vendor/team", headers=admin).json()}
    assert rows["vboss"]["mfa_enrolled"] is True and rows["op"]["mfa_enrolled"] is False
    assert rows["op"]["status"] == "active"


def test_vendor_admin_can_suspend_and_reactivate_an_operator(world):
    vendor = world.vendor()
    admin = world.account("vendor_admin", vendor_id=vendor, username="vboss")
    op_headers = world.account("vendor_operator", vendor_id=vendor, username="op")
    op, c = _id(world, "op"), world.client
    assert c.get("/api/vendor/jobs", headers=op_headers).status_code == 200

    assert c.post(f"/api/vendor/team/{op}/suspend", headers=admin).json()["status"] == "suspended"
    assert c.get("/api/vendor/jobs", headers=op_headers).status_code == 401
    blocked = _login(c, "op")
    assert blocked.status_code == 403 and blocked.json()["code"] == "account_suspended"

    assert c.post(f"/api/vendor/team/{op}/reactivate", headers=admin).json()["status"] == "active"
    assert _login(c, "op").status_code == 200
    assert {"vendor.team.suspend", "vendor.team.reactivate"} <= {e["action"] for e in audit.recent(20)}


def test_cannot_suspend_yourself_or_the_last_active_admin(world):
    vendor = world.vendor()
    admin = world.account("vendor_admin", vendor_id=vendor, username="vboss")
    boss, c = _id(world, "vboss"), world.client
    assert c.post(f"/api/vendor/team/{boss}/suspend", headers=admin).status_code == 400

    world.account("vendor_admin", vendor_id=vendor, username="second")
    second = _id(world, "second")
    assert c.post(f"/api/vendor/team/{second}/suspend", headers=admin).status_code == 200
    # "second" is suspended, so "vboss" is the only active admin: Godmode can't suspend or remove it either.
    gm = world.account("godmode")
    assert c.post(f"/api/godmode/accounts/{boss}/suspend", headers=gm).status_code == 409
    # With a second active admin ("third") in place, boss can be removed; nobody can remove themselves.
    third = world.account("vendor_admin", vendor_id=vendor, username="third")
    assert c.delete(f"/api/vendor/team/{boss}", headers=third).status_code == 200
    assert c.delete(f"/api/vendor/team/{_id(world, 'third')}", headers=third).status_code == 400


def test_reset_password_forces_a_change_and_ends_sessions(world):
    vendor = world.vendor()
    admin = world.account("vendor_admin", vendor_id=vendor, username="vboss")
    op_headers = world.account("vendor_operator", vendor_id=vendor, username="op")
    op, c = _id(world, "op"), world.client
    done = c.post(f"/api/vendor/team/{op}/reset-password", headers=admin, json={"temp_password": "temporary-pass-9"})
    assert done.status_code == 200 and done.json()["must_change_password"] is True
    assert "password" not in str(done.json()).replace("must_change_password", "")
    assert c.get("/api/vendor/jobs", headers=op_headers).status_code == 401
    login = _login(c, "op", "temporary-pass-9")
    assert login.status_code == 200
    assert c.post(f"/api/vendor/team/{op}/reset-password", headers=admin, json={"temp_password": "short"}).status_code == 422
    assert "vendor.team.password_reset" in {e["action"] for e in audit.recent(20)}


def test_team_tools_are_for_the_same_vendors_admins_only(world):
    vendor, other = world.vendor("A"), world.vendor("B")
    admin = world.account("vendor_admin", vendor_id=vendor, username="vboss")
    op_headers = world.account("vendor_operator", vendor_id=vendor, username="op")
    stranger = world.account("vendor_admin", vendor_id=other, username="out")
    op, c = _id(world, "op"), world.client
    for path, body in ((f"/api/vendor/team/{op}/suspend", None), (f"/api/vendor/team/{op}/reactivate", None),
                       (f"/api/vendor/team/{op}/reset-password", {"temp_password": "temporary-pass-9"})):
        assert c.post(path, headers=op_headers, json=body).status_code == 403, path
        assert c.post(path, headers=stranger, json=body).status_code == 404, path
    assert c.get("/api/vendor/activity", headers=op_headers).status_code == 403
    brand_admin = world.account("brand_admin", brand_id=world.brand())
    assert c.get("/api/vendor/activity", headers=brand_admin).status_code == 403
    assert c.get("/api/vendor/activity", headers=admin).status_code == 200


def test_a_rejected_press_can_be_sent_again_with_corrections(world):
    vendor = world.vendor()
    admin = world.account("vendor_admin", vendor_id=vendor)
    gm, c = world.account("godmode"), world.client
    press = world.press(vendor, status="pending")
    c.post(f"/api/godmode/presses/{press}/decision", headers=gm, json={"decision": "rejected", "note": "Resolution too low"})
    assert c.get("/api/vendor/presses", headers=admin).json()[0]["decision_note"] == "Resolution too low"

    sent = c.post(f"/api/vendor/presses/{press}/resubmit", headers=admin,
                  json={"name": "Press 1 (new plates)", "technology": "offset", "dpi": 2400})
    assert sent.status_code == 200
    row = sent.json()
    assert row["status"] == "pending" and row["name"] == "Press 1 (new plates)" and row["dpi"] == 2400
    assert row["decision_note"] is None and row["previous_decision_note"] == "Resolution too low"
    assert "press.resubmit" in {e["action"] for e in audit.recent(20)}

    # Not rejected any more, so it can't be sent again; and nobody else's press can be touched.
    assert c.post(f"/api/vendor/presses/{press}/resubmit", headers=admin).status_code == 409
    other = world.account("vendor_admin", vendor_id=world.vendor("B"))
    assert c.post(f"/api/vendor/presses/{press}/resubmit", headers=other).status_code == 404


def test_resubmit_without_changes_and_operators_cannot(world):
    vendor = world.vendor()
    admin = world.account("vendor_admin", vendor_id=vendor)
    op = world.account("vendor_operator", vendor_id=vendor)
    press = world.press(vendor, status="rejected")
    c = world.client
    assert c.post(f"/api/vendor/presses/{press}/resubmit", headers=op).status_code == 403
    done = c.post(f"/api/vendor/presses/{press}/resubmit", headers=admin)
    assert done.status_code == 200 and done.json()["status"] == "pending" and done.json()["name"] == "Press 1"


def test_a_waiting_press_can_be_corrected_but_an_approved_one_cannot(world):
    """A typing mistake could only be put right after the platform had refused the press."""
    vendor = world.vendor()
    admin = world.account("vendor_admin", vendor_id=vendor)
    gm, c = world.account("godmode"), world.client
    press = world.press(vendor, status="pending")
    url = f"/api/vendor/presses/{press}/resubmit"
    fixed = c.post(url, headers=admin, json={"name": "Press A", "technology": "digital_toner", "dpi": 1200})
    assert fixed.status_code == 200 and (fixed.json()["name"], fixed.json()["status"]) == ("Press A", "pending")
    event = next(e for e in audit.recent(5) if e["action"] == "press.correct")
    assert event["before"]["name"] == "Press 1" and event["after"]["name"] == "Press A"

    c.post(f"/api/godmode/presses/{press}/decision", headers=gm, json={"decision": "approved"})
    assert c.post(url, headers=admin, json={"name": "Press Z", "technology": "digital_toner"}).status_code == 409
    assert c.get("/api/vendor/presses", headers=admin).json()[0]["name"] == "Press A"


def test_vendor_activity_shows_its_own_events_and_hides_other_organisations_people(world):
    vendor, other = world.vendor("PrintCo"), world.vendor("Other")
    brand = world.brand("Acme")
    admin = world.account("vendor_admin", vendor_id=vendor, username="vboss")
    brand_admin = world.account("brand_admin", brand_id=brand, username="secret.brand.person")
    other_admin = world.account("vendor_admin", vendor_id=other, username="other.vendor.person")
    gm, c = world.account("godmode"), world.client

    c.post("/api/vendor/team", headers=admin, json={"username": "newop", "role": "vendor_operator", "password": "a-long-password-1"})
    c.post("/api/vendor/team", headers=other_admin, json={"username": "elsewhere", "role": "vendor_operator", "password": "a-long-password-1"})
    c.post("/api/brand/vendors", headers=brand_admin, json={"vendor_id": vendor})
    press = c.post("/api/vendor/presses", headers=admin, json={"name": "P", "technology": "offset"}).json()["id"]
    c.post(f"/api/godmode/presses/{press}/decision", headers=gm, json={"decision": "approved"})

    feed = c.get("/api/vendor/activity", headers=admin).json()
    actions = {e["action"] for e in feed["events"]}
    assert {"vendor.team.add", "engagement.create", "press.register", "press.approved"} <= actions
    text = str(feed)
    assert "secret.brand.person" not in text and "other.vendor.person" not in text and "elsewhere" not in text
    by_action = {e["action"]: e["actor"] for e in feed["events"]}
    assert by_action["engagement.create"] == "Acme" and by_action["press.approved"] == "Platform admin"
    assert by_action["vendor.team.add"] == "vboss"
    assert all(set(e) <= {"seq", "at", "actor", "actor_name", "role", "action", "target", "names", "before", "after"}
               for e in feed["events"])


def test_vendor_activity_filters_and_pages(world):
    vendor = world.vendor()
    admin = world.account("vendor_admin", vendor_id=vendor)
    c = world.client
    for n in range(4):
        c.post("/api/vendor/team", headers=admin, json={"username": f"op{n}", "role": "vendor_operator", "password": "a-long-password-1"})
    first = c.get("/api/vendor/activity", headers=admin, params={"limit": 2, "prefix": "vendor.team."}).json()
    assert len(first["events"]) == 2 and first["next_before"]
    second = c.get("/api/vendor/activity", headers=admin, params={"limit": 2, "prefix": "vendor.team.", "before_seq": first["next_before"]}).json()
    assert second["events"] and second["events"][0]["seq"] < first["next_before"]
    assert c.get("/api/vendor/activity", headers=admin, params={"prefix": "nothing."}).json()["events"] == []
