"""Phase 0: encryption, lookup hashes, audit chain, rate limits, job queue, error format."""
import base64
import secrets
from datetime import datetime, timedelta

import pytest

import audit
import config
import crypto
import jobqueue
import ratelimit


# ── crypto ────────────────────────────────────────────────────────────────

def test_encrypt_round_trip(db):
    sealed = crypto.encrypt(7, "ABCDEFGHJKLMNPQRSTUV")
    assert sealed.startswith("e1.")
    assert "ABCDEFGH" not in sealed
    assert crypto.decrypt(7, sealed) == "ABCDEFGHJKLMNPQRSTUV"


def test_same_text_encrypts_differently_each_time(db):
    assert crypto.encrypt(1, "same") != crypto.encrypt(1, "same")


def test_value_cannot_be_moved_to_another_brand(db):
    sealed = crypto.encrypt(1, "secret seed")
    with pytest.raises(crypto.CryptoError):
        crypto.decrypt(2, sealed)


def test_tampered_value_is_rejected(db):
    sealed = crypto.encrypt(1, "secret seed")
    head, version, body = sealed.split(".", 2)
    raw = bytearray(base64.urlsafe_b64decode(body))
    raw[-1] ^= 1
    broken = ".".join([head, version, base64.urlsafe_b64encode(bytes(raw)).decode()])
    with pytest.raises(crypto.CryptoError):
        crypto.decrypt(1, broken)


def test_garbage_is_not_an_envelope(db):
    for bad in ("", "plain text", "e1.x.y", "e2.1.AAAA"):
        with pytest.raises(crypto.CryptoError):
            crypto.decrypt(1, bad)


def test_data_keys_are_stored_wrapped(db):
    crypto.encrypt(5, "x")
    row = db.data_keys.find_one({"brand_id": 5})
    assert row and row["version"] == 1
    assert len(base64.b64decode(row["wrapped"])) > 32   # nonce + key + tag, not a bare key


def test_wrong_master_key_cannot_read_data_keys(db):
    sealed = crypto.encrypt(5, "x")
    config.TRUESCAN_MASTER_KEY = base64.b64encode(secrets.token_bytes(32)).decode()
    crypto.reset()
    with pytest.raises(crypto.CryptoError):
        crypto.decrypt(5, sealed)


def test_rotation_keeps_old_values_readable(db):
    old = crypto.encrypt(3, "before")
    assert crypto.rotate_data_key(3) == 2
    new = crypto.encrypt(3, "after")
    assert new.startswith("e1.2.") and old.startswith("e1.1.")
    assert crypto.decrypt(3, old) == "before" and crypto.decrypt(3, new) == "after"


def test_blind_index_is_stable_and_separated_by_kind(db):
    a = crypto.blind_index("token", "ABC")
    assert a == crypto.blind_index("token", "ABC")
    assert a != crypto.blind_index("seed", "ABC")
    assert a != crypto.blind_index("token", "ABD")
    assert a.startswith("v1:")


def test_blind_index_survives_key_rotation(db):
    old = crypto.blind_index("token", "ABC")
    config.LOOKUP_HMAC_KEYS += ",v2:" + base64.b64encode(secrets.token_bytes(32)).decode()
    crypto.reset()
    current = crypto.blind_index("token", "ABC")
    assert current.startswith("v2:") and current != old
    assert old in crypto.blind_indexes("token", "ABC")      # a lookup still finds the old one
    assert crypto.blind_indexes("token", "ABC")[0] == current


# ── audit ─────────────────────────────────────────────────────────────────

def test_audit_chain_verifies(db):
    for i in range(5):
        audit.record(None, "test.event", f"thing:{i}", after={"n": i}, actor={"id": 1, "username": "a", "role": "godmode"})
    assert audit.verify_chain() == {"ok": True, "checked": 5}


def test_audit_detects_an_edited_event(db):
    for i in range(4):
        audit.record(None, "test.event", f"thing:{i}")
    db.audit_events.update_one({"seq": 2}, {"$set": {"target": "thing:forged"}})
    result = audit.verify_chain()
    assert result["ok"] is False and result["broken_at"] == 2


def test_audit_detects_a_deleted_event(db):
    for i in range(4):
        audit.record(None, "test.event", f"thing:{i}")
    db.audit_events.delete_one({"seq": 3})
    result = audit.verify_chain()
    assert result["ok"] is False and result["broken_at"] == 3


def test_audit_never_stores_secrets(db):
    event = audit.record(None, "account.create", "u", after={"username": "x", "password": "hunter2", "totp_secret": "ZZZ",
                                                              "nested": {"api_key": "k"}})
    assert event["after"]["password"] == "[removed]"
    assert event["after"]["totp_secret"] == "[removed]"
    assert event["after"]["nested"]["api_key"] == "[removed]"
    assert event["after"]["username"] == "x"


def test_audit_anchor_is_exported(db):
    assert audit.export_anchor() is None
    audit.record(None, "test.event")
    anchor = audit.export_anchor()
    assert anchor["seq"] == 1
    assert str(anchor["hash"]) in open(config.AUDIT_ANCHOR_FILE, encoding="utf-8").read()


# ── rate limit ────────────────────────────────────────────────────────────

def test_rate_limit_blocks_after_the_limit(db):
    results = [ratelimit.hit("login:1.2.3.4", 3, 60)[0] for _ in range(5)]
    assert results == [True, True, True, False, False]


def test_rate_limit_is_per_key(db):
    for _ in range(3):
        ratelimit.hit("a", 3, 60)
    assert ratelimit.hit("a", 3, 60)[0] is False
    assert ratelimit.hit("b", 3, 60)[0] is True


def test_rate_limit_returns_a_wait_time(db):
    _, reset_in = ratelimit.hit("k", 1, 60)
    assert 1 <= reset_in <= 60


# ── job queue ─────────────────────────────────────────────────────────────

def test_job_is_claimed_once(db):
    job_id = jobqueue.enqueue("demo", {"x": 1})
    first = jobqueue.claim("w1")
    assert first["id"] == job_id and first["attempts"] == 1
    assert jobqueue.claim("w2") is None


def test_idempotency_key_prevents_duplicates(db):
    a = jobqueue.enqueue("demo", idempotency_key="once")
    b = jobqueue.enqueue("demo", idempotency_key="once")
    assert a == b and db.jobs.count_documents({}) == 1


def test_future_job_waits(db):
    jobqueue.enqueue("demo", run_at=datetime.utcnow() + timedelta(hours=1))
    assert jobqueue.claim("w1") is None


def test_expired_lease_is_reclaimed(db):
    jobqueue.enqueue("demo")
    taken = jobqueue.claim("w1", lease_s=60)
    db.jobs.update_one({"id": taken["id"]}, {"$set": {"lease_until": datetime.utcnow() - timedelta(seconds=1)}})
    again = jobqueue.claim("w2")
    assert again and again["id"] == taken["id"] and again["attempts"] == 2


def test_failed_job_retries_then_goes_dead(db):
    jobqueue.enqueue("demo", max_attempts=2)
    job = jobqueue.claim("w1")
    assert jobqueue.fail(job, "boom") == "queued"
    db.jobs.update_one({"id": job["id"]}, {"$set": {"run_at": datetime.utcnow() - timedelta(seconds=1)}})
    job = jobqueue.claim("w1")
    assert jobqueue.fail(job, "boom again") == "dead"
    assert jobqueue.counts()["dead"] == 1
    assert jobqueue.claim("w1") is None


def test_completed_job_is_not_claimed_again(db):
    jobqueue.enqueue("demo")
    job = jobqueue.claim("w1")
    jobqueue.complete(job["id"], {"ok": True})
    assert jobqueue.claim("w1") is None


# ── config ────────────────────────────────────────────────────────────────

def test_production_refuses_to_start_without_keys(monkeypatch):
    monkeypatch.setattr(config, "IS_PRODUCTION", True)
    monkeypatch.setattr(config, "MONGODB_URI", "")
    monkeypatch.setattr(config, "TRUESCAN_MASTER_KEY", "")
    monkeypatch.setattr(config, "LOOKUP_HMAC_KEYS", "")
    with pytest.raises(RuntimeError) as err:
        config.validate()
    for name in ("MONGODB_URI", "TRUESCAN_MASTER_KEY", "LOOKUP_HMAC_KEYS"):
        assert name in str(err.value)


def test_production_database_fails_closed(monkeypatch):
    import database
    monkeypatch.setattr(config, "IS_PRODUCTION", True)
    monkeypatch.setattr(config, "MONGODB_URI", "")
    with pytest.raises(RuntimeError):
        database.init_db()


# ── request ids and error format ──────────────────────────────────────────

def test_every_response_has_a_request_id(client):
    response = client.get("/api/health")
    assert response.status_code == 200 and len(response.headers["x-request-id"]) >= 8


def test_a_sane_request_id_is_kept(client):
    response = client.get("/api/health", headers={"X-Request-ID": "abc-12345678"})
    assert response.headers["x-request-id"] == "abc-12345678"


def test_a_hostile_request_id_is_replaced(client):
    response = client.get("/api/health", headers={"X-Request-ID": "bad id\r\nX-Evil: 1"})
    assert response.headers["x-request-id"] != "bad id"


def test_errors_keep_detail_and_add_code_and_id(client):
    response = client.get("/api/brand/overview")           # signed out
    body = response.json()
    assert response.status_code == 401
    assert body["detail"] and body["code"] == "unauthenticated" and body["request_id"]
