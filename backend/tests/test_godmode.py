"""Godmode's console: suspension, org records, account tools, oversight, the log, and system health."""
import json
from datetime import datetime, timedelta

import audit
import config

GM_PATHS = [
    ("get", "/api/godmode/brands/1"), ("patch", "/api/godmode/brands/1"), ("post", "/api/godmode/brands/1/admins"),
    ("get", "/api/godmode/vendors/1"), ("patch", "/api/godmode/vendors/1"), ("post", "/api/godmode/vendors/1/admins"),
    ("post", "/api/godmode/accounts/1/suspend"), ("post", "/api/godmode/accounts/1/reactivate"),
    ("post", "/api/godmode/accounts/1/reset-password"), ("post", "/api/godmode/view-as"),
    ("get", "/api/godmode/print-jobs"), ("get", "/api/godmode/signals"), ("get", "/api/godmode/overview"),
    ("get", "/api/godmode/audit"), ("get", "/api/godmode/audit/export.csv"), ("get", "/api/godmode/security"),
    ("get", "/api/godmode/system"),
]


def _login(client, username, password="a-long-password-1"):
    return client.post("/api/auth/login", json={"username": username, "password": password})


def test_nobody_but_godmode_can_use_the_console(world):
    brand, vendor = world.brand(), world.vendor()
    admin = world.account("brand_admin", brand_id=brand)
    vendor_admin = world.account("vendor_admin", vendor_id=vendor)
    for method, path in GM_PATHS:
        assert getattr(world.client, method)(path).status_code == 401, path
        assert getattr(world.client, method)(path, headers=admin).status_code == 403, path
        assert getattr(world.client, method)(path, headers=vendor_admin).status_code == 403, path


def test_suspending_an_account_signs_it_out_and_blocks_sign_in(world):
    brand = world.brand()
    world.account("brand_admin", brand_id=brand, username="boss")
    kim_headers = world.account("brand_member", brand_id=brand, username="kim", permissions=["scans"])
    kim = world.db.accounts.find_one({"username": "kim"})
    gm = world.account("godmode")
    c = world.client
    assert _login(c, "kim").status_code == 200
    assert c.get("/api/brand/overview", headers=kim_headers).status_code == 200

    assert c.post(f"/api/godmode/accounts/{kim['id']}/suspend", headers=gm).status_code == 200
    assert c.get("/api/brand/overview", headers=kim_headers).status_code == 401      # the open session is gone
    blocked = _login(c, "kim")
    assert blocked.status_code == 403 and blocked.json()["code"] == "account_suspended"

    assert c.post(f"/api/godmode/accounts/{kim['id']}/reactivate", headers=gm).status_code == 200
    assert _login(c, "kim").status_code == 200
    actions = [e["action"] for e in audit.recent(20)]
    assert {"account.suspend", "account.reactivate", "auth.login.suspended"} <= set(actions)


def test_suspending_a_brand_blocks_its_whole_team_and_can_be_undone(world):
    brand = world.brand("Acme")
    admin = world.account("brand_admin", brand_id=brand, username="boss")
    gm, c = world.account("godmode"), world.client
    assert c.patch(f"/api/godmode/brands/{brand}", headers=gm, json={"status": "suspended"}).json()["status"] == "suspended"
    assert c.get("/api/brand/team", headers=admin).status_code == 401
    assert _login(c, "boss").status_code == 403
    assert c.get("/api/godmode/brands", headers=gm).json()[0]["status"] == "suspended"
    c.patch(f"/api/godmode/brands/{brand}", headers=gm, json={"status": "active"})
    assert _login(c, "boss").status_code == 200


def test_a_suspended_vendor_cannot_be_engaged_or_offered_work(world):
    brand, vendor = world.brand(), world.vendor("PrintCo")
    admin = world.account("brand_admin", brand_id=brand)
    gm, c = world.account("godmode"), world.client
    world.engage(brand, vendor)
    cfg = world.artwork(brand)
    c.patch(f"/api/godmode/vendors/{vendor}", headers=gm, json={"status": "suspended"})
    assert c.get("/api/brand/vendors/directory", headers=admin).json() == []
    assert c.post("/api/brand/vendors", headers=admin, json={"vendor_id": vendor}).status_code == 404
    assert world.job(admin, cfg, vendor_id=vendor).status_code == 422


def test_the_last_active_admin_cannot_be_suspended_or_removed(world):
    brand = world.brand()
    world.account("brand_admin", brand_id=brand, username="boss")
    boss = world.db.accounts.find_one({"username": "boss"})
    gm, c = world.account("godmode"), world.client
    assert c.post(f"/api/godmode/accounts/{boss['id']}/suspend", headers=gm).status_code == 409
    assert c.delete(f"/api/godmode/accounts/{boss['id']}", headers=gm).status_code == 409

    added = c.post(f"/api/godmode/brands/{brand}/admins", headers=gm,
                   json={"username": "second", "name": "Second", "password": "a-long-password-1"})
    assert added.status_code == 200
    assert c.post(f"/api/godmode/accounts/{boss['id']}/suspend", headers=gm).status_code == 200
    second = added.json()["admin"]
    assert c.post(f"/api/godmode/accounts/{second['id']}/suspend", headers=gm).status_code == 409   # now the only active one
    members = world.account("brand_member", brand_id=brand, username="member")
    mid = world.db.accounts.find_one({"username": "member"})["id"]
    assert c.post(f"/api/godmode/accounts/{mid}/suspend", headers=gm).status_code == 200            # members are never "last"


def test_reset_password_forces_a_new_one_and_ends_sessions(world):
    brand = world.brand()
    world.account("brand_admin", brand_id=brand, username="boss")
    other = world.account("brand_admin", brand_id=brand, username="other")
    boss = world.db.accounts.find_one({"username": "boss"})
    gm, c = world.account("godmode"), world.client
    r = c.post(f"/api/godmode/accounts/{boss['id']}/reset-password", headers=gm, json={"temp_password": "Temp-pass-12345"})
    assert r.status_code == 200
    assert _login(c, "boss").status_code == 401                                   # the old password is dead
    again = _login(c, "boss", "Temp-pass-12345")
    assert again.status_code == 200 and again.json()["account"]["must_change_password"] is True
    assert c.post(f"/api/godmode/accounts/{boss['id']}/reset-password", headers=gm, json={"temp_password": "short"}).status_code == 422
    event = [e for e in audit.recent(10) if e["action"] == "account.password.reset"][0]
    assert "Temp-pass" not in json.dumps(event)


def test_a_brand_record_shows_its_team_vendors_jobs_and_numbers(world, db):
    brand, vendor = world.brand("Acme"), world.vendor("PrintCo")
    world.engage(brand, vendor)
    admin = world.account("brand_admin", brand_id=brand, username="boss")
    cfg = world.artwork(brand)
    job = world.job(admin, cfg, quantity=20, vendor_id=vendor).json()
    db.verifications.insert_one({"id": 1, "brand_id": brand, "pattern_id": 1, "verdict": "AUTHENTIC", "created_at": datetime.utcnow()})
    db.verifications.insert_one({"id": 2, "brand_id": brand, "pattern_id": 1, "verdict": "COUNTERFEIT", "created_at": datetime.utcnow()})
    gm = world.account("godmode")

    r = world.client.get(f"/api/godmode/brands/{brand}", headers=gm).json()
    assert r["brand"]["name"] == "Acme" and r["brand"]["status"] == "active"
    assert r["stats"]["scans_30d"] == 2 and r["stats"]["genuine_30d"] == 1 and r["stats"]["labels"] == 20
    assert [t["username"] for t in r["team"]] == ["boss"]
    assert r["vendors"][0]["vendor_name"] == "PrintCo" and r["vendors"][0]["jobs"] == 1
    assert r["jobs"][0]["id"] == job["id"] and r["jobs"][0]["counts"]["assigned"] == 20
    assert len(r["series"]) == 30 and sum(d["genuine"] + d["not_verified"] for d in r["series"]) == 2
    assert world.client.get("/api/godmode/brands/999", headers=gm).status_code == 404

    v = world.client.get(f"/api/godmode/vendors/{vendor}", headers=gm).json()
    assert v["stats"]["brands"] == 1 and v["stats"]["jobs"] == 1
    assert v["brands"][0]["brand_name"] == "Acme" and v["jobs"][0]["brand_name"] == "Acme"


def test_renaming_an_organisation_checks_for_duplicates_and_is_logged(world):
    a, b = world.brand("Acme"), world.brand("Other")
    gm, c = world.account("godmode"), world.client
    assert c.patch(f"/api/godmode/brands/{a}", headers=gm, json={"name": "other"}).status_code == 409
    assert c.patch(f"/api/godmode/brands/{a}", headers=gm, json={"name": "Acme Foods"}).json()["name"] == "Acme Foods"
    event = audit.recent(1)[0]
    assert event["action"] == "brand.update" and event["after"] == {"name": "Acme Foods"}


def test_opening_a_brand_as_godmode_is_logged(world):
    brand = world.brand("Acme")
    gm = world.account("godmode")
    assert world.client.post("/api/godmode/view-as", headers=gm, json={"brand_id": brand}).status_code == 200
    assert world.client.post("/api/godmode/view-as", headers=gm, json={"brand_id": 999}).status_code == 404
    event = audit.recent(1)[0]
    assert event["action"] == "godmode.view_brand" and event["target"] == f"brand:{brand}"


def test_the_brand_list_counts_in_the_database(world, db):
    a, b = world.brand("Acme"), world.brand("Beta")
    world.account("brand_admin", brand_id=a)
    world.account("brand_member", brand_id=a, permissions=["scans"])
    db.patterns.insert_many([{"id": i, "brand_id": a} for i in range(1, 4)])
    db.verifications.insert_one({"id": 1, "brand_id": a, "verdict": "AUTHENTIC", "created_at": datetime.utcnow()})
    db.verifications.insert_one({"id": 2, "brand_id": a, "verdict": "AUTHENTIC", "created_at": datetime.utcnow() - timedelta(days=60)})
    rows = {r["name"]: r for r in world.client.get("/api/godmode/brands", headers=world.account("godmode")).json()}
    assert (rows["Acme"]["labels"], rows["Acme"]["scans_30d"], rows["Acme"]["admins"], rows["Acme"]["members"]) == (3, 1, 1, 1)
    assert (rows["Beta"]["labels"], rows["Beta"]["scans_30d"], rows["Beta"]["admins"]) == (0, 0, 0)


def test_overview_lists_what_needs_a_decision(world, db):
    brand, vendor = world.brand("Acme"), world.vendor("PrintCo")
    world.press(vendor, status="pending")
    gm = world.account("godmode")
    r = world.client.get("/api/godmode/overview", headers=gm).json()
    keys = {i["key"] for i in r["attention"]}
    assert {"presses", f"orphans:brands/{brand}", f"orphans:vendors/{vendor}"} <= keys
    vendor_item = next(i for i in r["attention"] if i["key"] == f"orphans:vendors/{vendor}")
    assert vendor_item["title"] == "PrintCo has no active admin" and vendor_item["to"] == f"/godmode/vendors/{vendor}?tab=team"
    assert r["totals"]["brands"] == 1 and r["totals"]["vendors"] == 1 and r["pending_presses"] == 1
    assert len(r["series"]) == 30
    audit.record(None, "team.add", "account:1", actor={"id": 1, "username": "x", "role": "brand_admin"})
    assert "audit" not in keys
    assert db.audit_events.update_one({"seq": 1}, {"$set": {"action": "tampered"}}).matched_count == 1
    assert "audit" in {i["key"] for i in world.client.get("/api/godmode/overview", headers=gm).json()["attention"]}


def test_overview_names_late_jobs_and_serious_alerts_and_keeps_authenticators_apart(world, db):
    brand = world.brand("Acme")
    admin = world.account("brand_admin", brand_id=brand, username="boss")
    world.job(admin, world.artwork(brand), quantity=10)
    gm = world.account("godmode")

    def look():
        r = world.client.get("/api/godmode/overview", headers=gm).json()
        return r, {i["key"]: i for i in r["attention"]}

    r, items = look()
    assert not {"late", "flagged", "mfa"} & set(items)
    assert [n["key"] for n in r["notes"]] == ["mfa"]                      # known, but nothing to do
    assert r["latest"][0]["action"] == "printjob.create" and r["latest"][0]["names"]

    db.print_jobs.update_one({"brand_id": brand}, {"$set": {"due_on": "2026-01-02"}})
    pid = db.patterns.find_one({"brand_id": brand})["id"]
    for i in range(3):
        db.verifications.insert_one({"id": 10 + i, "brand_id": brand, "pattern_id": pid, "verdict": "COUNTERFEIT",
                                     "created_at": datetime.utcnow() - timedelta(hours=i)})
    _, items = look()
    assert items["late"]["to"] == "/godmode/print-jobs?attention=1" and "Acme" in items["late"]["detail"]
    assert items["flagged"]["title"].startswith("1 label")

    # A brand's own job is never closed: with every label declared it is finished, not late.
    db.patterns.update_many({"brand_id": brand}, {"$set": {"outcome": "printed_ok"}})
    _, items = look()
    assert "late" not in items


def test_people_of_a_suspended_organisation_are_shown_as_shut_out(world):
    brand = world.brand("Acme")
    world.account("brand_admin", brand_id=brand, username="boss")
    gm, c = world.account("godmode"), world.client
    c.patch(f"/api/godmode/brands/{brand}", headers=gm, json={"status": "suspended"})
    row = next(a for a in c.get("/api/godmode/accounts", headers=gm).json() if a["username"] == "boss")
    assert row["status"] == "active" and row["org_status"] == "suspended"


def test_names_that_only_differ_in_spaces_are_the_same_name(world):
    gm, c = world.account("godmode"), world.client
    body = {"name": "Sunrise  Snacks", "admin_username": "sun.rise", "admin_password": "a-long-password-1"}
    assert c.post("/api/godmode/brands", headers=gm, json=body).json()["brand"]["name"] == "Sunrise Snacks"
    assert c.post("/api/godmode/brands", headers=gm, json={**body, "name": "sunrise   snacks", "admin_username": "other"}).status_code == 409


def test_all_print_jobs_can_be_filtered_across_brands(world):
    brand_a, brand_b, vendor = world.brand("Acme"), world.brand("Beta"), world.vendor("PrintCo")
    for b in (brand_a, brand_b):
        world.engage(b, vendor)
    admin_a, admin_b = world.account("brand_admin", brand_id=brand_a), world.account("brand_admin", brand_id=brand_b)
    first = world.job(admin_a, world.artwork(brand_a), vendor_id=vendor)
    second = world.job(admin_b, world.artwork(brand_b), vendor_id=None, serial_prefix="BT")
    assert first.status_code == 200 and second.status_code == 200, (first.text, second.text)
    gm, c = world.account("godmode"), world.client
    assert len(c.get("/api/godmode/print-jobs", headers=gm).json()) == 2
    only_a = c.get("/api/godmode/print-jobs", headers=gm, params={"brand_id": brand_a}).json()
    assert [j["brand_name"] for j in only_a] == ["Acme"] and only_a[0]["vendor_name"] == "PrintCo"
    assert [j["brand_name"] for j in c.get("/api/godmode/print-jobs", headers=gm, params={"status": "draft"}).json()] == ["Beta"]
    assert c.get("/api/godmode/print-jobs", headers=gm, params={"attention": True}).json() == []


def test_signals_gather_flagged_labels_counterfeit_scans_and_unaccounted_jobs(world, db):
    brand = world.brand("Acme")
    admin = world.account("brand_admin", brand_id=brand)
    world.job(admin, world.artwork(brand), quantity=10)
    pid = db.patterns.find_one({"brand_id": brand})["id"]
    now = datetime.utcnow()
    for i in range(3):      # three failures inside a day flags a label
        db.verifications.insert_one({"id": 10 + i, "brand_id": brand, "pattern_id": pid, "verdict": "COUNTERFEIT",
                                     "created_at": now - timedelta(hours=i)})
    db.print_jobs.update_one({"brand_id": brand}, {"$set": {"status": "closed", "needs_attention": True}})
    r = world.client.get("/api/godmode/signals", headers=world.account("godmode")).json()
    assert r["flagged"][0]["brand_name"] == "Acme" and r["flagged"][0]["severity"] == "high"
    assert r["by_brand"][0]["d7"]["counterfeit"] == 3 and r["by_brand"][0]["d30"]["total"] == 3
    assert [j["brand_name"] for j in r["unaccounted"]] == ["Acme"]


def test_the_activity_log_can_be_filtered_and_paged(world):
    brand_a, brand_b = world.brand("Acme"), world.brand("Beta")
    gm, c = world.account("godmode"), world.client
    for i in range(6):
        audit.record(None, "team.add", f"account:{i}", actor={"id": 1, "username": "boss", "role": "brand_admin", "brand_id": brand_a})
    audit.record(None, "press.approved", "press:1", actor={"id": "godmode", "username": "root", "role": "godmode"})
    audit.record(None, "engagement.create", f"brand:{brand_b}/vendor:3", actor={"id": 2, "username": "x", "role": "brand_admin", "brand_id": brand_b})

    def get(**params):
        return c.get("/api/godmode/audit", headers=gm, params=params).json()

    assert {e["action"] for e in get(prefix="team.")["events"]} == {"team.add"}
    assert [e["actor"]["username"] for e in get(actor="ROOT")["events"]] == ["root"]
    assert {e["action"] for e in get(brand_id=brand_b)["events"]} == {"engagement.create"}
    assert get(brand_id=brand_b)["events"][0]["names"] == {f"brand:{brand_b}": "Beta"}
    assert [e["action"] for e in get(vendor_id=3)["events"]] == ["engagement.create"]
    first = get(limit=3)
    assert len(first["events"]) == 3 and first["next_before"] == first["events"][-1]["seq"]
    second = get(limit=3, before_seq=first["next_before"])
    assert max(e["seq"] for e in second["events"]) < first["next_before"]
    assert get(limit=500)["next_before"] is None and get()["chain"]["ok"] is True


def test_the_log_export_is_a_csv_that_cannot_run_formulas(world):
    gm, c = world.account("godmode"), world.client
    audit.record(None, "team.add", "=HYPERLINK(\"http://evil\")", actor={"id": 1, "username": "+cmd", "role": "brand_admin"})
    r = c.get("/api/godmode/audit/export.csv", headers=gm)
    assert r.status_code == 200 and r.headers["content-type"].startswith("text/csv")
    assert "attachment" in r.headers["content-disposition"]
    lines = r.text.splitlines()
    assert lines[0].startswith("seq,at,actor")
    assert "'=HYPERLINK" in r.text and "'+cmd" in r.text
    assert not any(cell.startswith(("=", "+", "-", "@")) for cell in lines[1].split(","))
    assert audit.recent(1)[0]["action"] == "audit.export"


def test_security_summary_counts_recent_sign_in_trouble(world):
    c = world.client
    _login(c, "nobody", "wrong-password-1")
    _login(c, "nobody", "wrong-password-2")
    r = c.get("/api/godmode/security", headers=world.account("godmode")).json()
    assert r["failed"]["count"] == 2 and r["failed"]["recent"][0]["who"] == "nobody"
    assert r["blocked"]["count"] == 0


def test_system_page_reports_health_and_never_leaks_a_secret(world):
    gm = world.account("godmode")
    r = world.client.get("/api/godmode/system", headers=gm)
    assert r.status_code == 200
    body = r.json()
    assert isinstance(body["db"]["ok"], bool) and body["db"]["kind"] in ("mongodb", "offline-local")
    assert {"dead"} <= set(body["queue"])
    by_key = {c["key"]: c for c in body["checks"]}
    assert by_key["https"]["ok"] is False and by_key["https"]["fix"]
    assert by_key["verify_url"]["ok"] is bool(config.VERIFY_BASE_URL)
    text = r.text
    for secret in (config.TRUESCAN_MASTER_KEY, config.LOOKUP_HMAC_KEYS, config.GODMODE_PASSWORD_HASH, config.GODMODE_TOTP_SECRET):
        if secret:
            assert secret not in text
    secure = world.client.get("/api/godmode/system", headers={**gm, "x-forwarded-proto": "https"}).json()
    assert {c["key"]: c for c in secure["checks"]}["https"]["ok"] is True
