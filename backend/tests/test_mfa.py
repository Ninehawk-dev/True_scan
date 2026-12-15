"""Two-step sign-in and step-up for the actions that need a fresh code."""
import time

import pyotp
import pytest

import auth
import config


@pytest.fixture(autouse=True)
def _mfa_on(monkeypatch):
    monkeypatch.setenv("MFA_ENFORCE", "on")


def _account(db, role="brand_admin", brand_id=1, vendor_id=None, enrolled=False):
    secret = pyotp.random_base32()
    import crypto
    doc = {"id": 100 + db.accounts.count_documents({}), "username": f"{role}.{db.accounts.count_documents({})}", "role": role,
           "brand_id": brand_id, "vendor_id": vendor_id, "permissions": [], "password_hash": auth.hash_password("a-long-password-1"),
           "must_change_password": False, "created_at": __import__("datetime").datetime.utcnow()}
    if enrolled:
        doc.update({"totp_enrolled": True, "totp_secret_enc": crypto.encrypt(brand_id, secret)})
    db.accounts.insert_one(dict(doc))
    return doc, secret


def _login(client, username, password="a-long-password-1"):
    return client.post("/api/auth/login", json={"username": username, "password": password})


def _code(secret, drift=0):
    return pyotp.TOTP(secret).at(time.time() + 30 * drift)


def test_enrolled_admin_gets_a_ticket_not_a_session(client, db):
    doc, secret = _account(db, enrolled=True)
    response = _login(client, doc["username"])
    body = response.json()
    assert response.status_code == 200 and body["mfa_required"] is True and "token" not in body
    assert "ts_session" not in response.cookies
    # The ticket opens nothing.
    assert client.get("/api/auth/me", headers={"Authorization": f"Bearer {body['mfa_token']}"}).status_code == 401
    assert client.get("/api/brand/print-jobs", headers={"Authorization": f"Bearer {body['mfa_token']}"}).status_code == 401


def test_the_right_code_completes_sign_in(client, db):
    doc, secret = _account(db, enrolled=True)
    ticket = _login(client, doc["username"]).json()["mfa_token"]
    done = client.post("/api/auth/mfa/verify", json={"mfa_token": ticket, "code": _code(secret)})
    assert done.status_code == 200 and done.json()["token"]
    me = client.get("/api/auth/me", headers={"Authorization": f"Bearer {done.json()['token']}"})
    assert me.status_code == 200 and me.json()["mfa_enrolled"] is True
    # The ticket is spent.
    assert client.post("/api/auth/mfa/verify", json={"mfa_token": ticket, "code": _code(secret, 1)}).status_code == 401


def test_the_session_it_returns_says_what_the_dashboard_needs(client, db):
    # Straight after sign-in, before any /me call, the dashboard must know whether to send the
    # person to set up an authenticator, and what a vendor role may do.
    doc, secret = _account(db, enrolled=False)
    account = _login(client, doc["username"]).json()["account"]
    assert account["mfa_required"] is True and account["mfa_enrolled"] is False
    vendor, _ = _account(db, role="vendor_admin", brand_id=None, vendor_id=7, enrolled=True)
    ticket = _login(client, vendor["username"]).json()["mfa_token"]
    done = client.post("/api/auth/mfa/verify", json={"mfa_token": ticket, "code": _code(_secret_of(db, vendor))}).json()
    assert done["account"]["mfa_enrolled"] is True and "job:read" in done["account"]["permissions_granted"]


def _secret_of(db, doc):
    import crypto
    stored = db.accounts.find_one({"id": doc["id"]})
    return crypto.decrypt(doc["brand_id"], stored["totp_secret_enc"])


def test_a_wrong_code_is_marked_so_the_dashboard_does_not_sign_out(client, db):
    doc, secret = _account(db, enrolled=True)
    ticket = _login(client, doc["username"]).json()["mfa_token"]
    bad = client.post("/api/auth/mfa/verify", json={"mfa_token": ticket, "code": "000000"})
    assert bad.status_code == 401 and bad.json()["code"] == "invalid_code"
    token = client.post("/api/auth/mfa/verify", json={"mfa_token": ticket, "code": _code(secret)}).json()["token"]
    stepup = client.post("/api/auth/mfa/stepup", headers={"Authorization": f"Bearer {token}"}, json={"code": "000000"})
    assert stepup.status_code == 401 and stepup.json()["code"] == "invalid_code"


def test_a_wrong_code_does_not(client, db):
    doc, secret = _account(db, enrolled=True)
    ticket = _login(client, doc["username"]).json()["mfa_token"]
    assert client.post("/api/auth/mfa/verify", json={"mfa_token": ticket, "code": "000000"}).status_code == 401
    assert client.post("/api/auth/mfa/verify", json={"mfa_token": ticket, "code": "abc"}).status_code == 401
    assert client.post("/api/auth/mfa/verify", json={"mfa_token": "not-a-ticket", "code": _code(secret)}).status_code == 401


def test_a_code_works_only_once(client, db):
    doc, secret = _account(db, enrolled=True)
    code = _code(secret)
    first = client.post("/api/auth/mfa/verify", json={"mfa_token": _login(client, doc["username"]).json()["mfa_token"], "code": code})
    assert first.status_code == 200
    replay = client.post("/api/auth/mfa/verify", json={"mfa_token": _login(client, doc["username"]).json()["mfa_token"], "code": code})
    assert replay.status_code == 401


def test_guessing_codes_is_rate_limited(client, db):
    doc, secret = _account(db, enrolled=True)
    ticket = _login(client, doc["username"]).json()["mfa_token"]
    statuses = [client.post("/api/auth/mfa/verify", json={"mfa_token": ticket, "code": f"{i:06d}"}).status_code for i in range(8)]
    assert statuses[:6] == [401] * 6 and 429 in statuses[6:]
    assert client.post("/api/auth/mfa/verify", json={"mfa_token": ticket, "code": _code(secret)}).status_code == 429   # even the right one


def test_an_admin_without_an_authenticator_can_only_set_one_up(client, db):
    doc, _ = _account(db, enrolled=False)
    session = _login(client, doc["username"]).json()
    headers = {"Authorization": f"Bearer {session['token']}"}
    blocked = client.get("/api/brand/print-jobs", headers=headers)
    assert blocked.status_code == 403 and blocked.json()["code"] == "mfa_enrolment_required"

    started = client.post("/api/auth/mfa/enrol", headers=headers).json()
    assert started["otpauth_uri"].startswith("otpauth://totp/") and started["secret"]
    stored = db.accounts.find_one({"id": doc["id"]})
    assert "totp_secret_enc" not in stored and started["secret"] not in str(stored)      # pending, and never stored readable
    assert client.post("/api/auth/mfa/confirm", headers=headers, json={"code": "000000"}).status_code == 401
    assert client.post("/api/auth/mfa/confirm", headers=headers, json={"code": _code(started["secret"])}).status_code == 200
    assert client.get("/api/brand/print-jobs", headers=headers).status_code == 200
    stored = db.accounts.find_one({"id": doc["id"]})
    assert stored["totp_enrolled"] is True and started["secret"] not in str(stored)


def test_brand_members_are_not_asked_for_a_code(client, db):
    doc, _ = _account(db, role="brand_member")
    body = _login(client, doc["username"]).json()
    assert "token" in body and "mfa_required" not in body


def test_step_up_is_needed_for_risky_actions(world, db):
    brand, vendor = world.brand(), world.vendor()
    cfg = world.artwork(brand)
    stored, secret = _account(db, role="brand_admin", brand_id=brand, enrolled=True)
    c = world.client

    def session(mfa_minutes_ago):
        token = auth.create_session(auth.public_account(stored), mfa=True)
        if mfa_minutes_ago is not None:
            from datetime import datetime, timedelta
            db.sessions.update_one({"token_hash": auth._token_hash(token)},
                                   {"$set": {"mfa_at": datetime.utcnow() - timedelta(minutes=mfa_minutes_ago)}})
        return {"Authorization": f"Bearer {token}"}

    stale = session(config.MFA_STEP_UP_MINUTES + 5)
    r = world.job(stale, cfg, quantity=5)
    assert r.status_code == 403 and r.json()["code"] == "step_up_required"
    assert c.post("/api/brand/vendors", headers=stale, json={"vendor_id": vendor}).json()["code"] == "step_up_required"

    # Entering a code on that session unlocks it.
    assert c.post("/api/auth/mfa/stepup", headers=stale, json={"code": _code(secret)}).status_code == 200
    assert world.job(stale, cfg, quantity=5).status_code == 200
    # A freshly signed-in session is already fresh.
    assert c.post("/api/brand/vendors", headers=session(0), json={"vendor_id": vendor}).status_code == 200


def test_resetting_a_lost_authenticator(world, db):
    doc, secret = _account(db, enrolled=True)
    god = world.account("godmode")
    stale_session = auth.create_session(auth.public_account(doc), mfa=True)
    assert world.client.post(f"/api/godmode/accounts/{doc['id']}/reset-mfa", headers=god).status_code == 200
    stored = db.accounts.find_one({"id": doc["id"]})
    assert not stored.get("totp_enrolled") and "totp_secret_enc" not in stored
    assert world.client.get("/api/auth/me", headers={"Authorization": f"Bearer {stale_session}"}).status_code == 401   # signed out
    assert "token" in _login(world.client, doc["username"]).json()                                                      # signs in, then must enrol


def test_godmode_can_require_a_code_too(client, db, monkeypatch):
    secret = pyotp.random_base32()
    monkeypatch.setattr(config, "GODMODE_USERNAME", "root")
    monkeypatch.setattr(config, "GODMODE_PASSWORD_HASH", auth.hash_password("a-long-password-1"))
    monkeypatch.setattr(config, "GODMODE_TOTP_SECRET", secret)
    ticket = _login(client, "root").json()
    assert ticket["mfa_required"] is True
    done = client.post("/api/auth/mfa/verify", json={"mfa_token": ticket["mfa_token"], "code": _code(secret)})
    assert done.status_code == 200 and done.json()["account"]["role"] == "godmode"
