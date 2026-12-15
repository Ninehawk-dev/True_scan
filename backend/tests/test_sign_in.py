"""Sign-in limits and the audit trail they leave."""
import audit
import auth


def _account(db, username="priya", password="a-long-password-1"):
    db.accounts.insert_one({"id": 10, "username": username, "role": "brand_admin", "brand_id": 1,
                            "password_hash": auth.hash_password(password), "must_change_password": False,
                            "active": True})


def _login(client, username, password):
    return client.post("/api/auth/login", json={"username": username, "password": password})


def test_good_login_works_and_is_audited(client, db):
    _account(db)
    response = _login(client, "priya", "a-long-password-1")
    assert response.status_code == 200 and response.json()["token"]
    assert [e["action"] for e in audit.recent()] == ["auth.login"]
    assert audit.verify_chain()["ok"]


def test_failed_login_is_audited_without_the_password(client, db):
    _account(db)
    assert _login(client, "priya", "wrong-wrong-wrong").status_code == 401
    event = audit.recent()[0]
    assert event["action"] == "auth.login.failed" and event["target"] == "priya"
    assert "wrong-wrong-wrong" not in str(event)


def test_username_is_locked_after_ten_failures(client, db):
    _account(db)
    for _ in range(10):
        assert _login(client, "priya", "nope-nope-nope").status_code == 401
    blocked = _login(client, "priya", "a-long-password-1")      # even the right password now
    assert blocked.status_code == 429 and blocked.headers["retry-after"]
    assert blocked.json()["code"] == "rate_limited"


def test_the_limit_is_shared_through_the_database(client, db):
    """The old counter lived in process memory. This one is a document, so another instance sees it."""
    _account(db)
    for _ in range(3):
        _login(client, "priya", "nope-nope-nope")
    assert db.rate_limits.count_documents({"key": {"$regex": "^login-user:priya"}}) == 1


def test_a_good_login_resets_the_username_counter(client, db):
    _account(db)
    for _ in range(5):
        _login(client, "priya", "nope-nope-nope")
    assert _login(client, "priya", "a-long-password-1").status_code == 200
    for _ in range(9):
        assert _login(client, "priya", "nope-nope-nope").status_code == 401


def test_an_address_is_limited_across_usernames(client, db):
    for i in range(30):
        assert _login(client, f"user{i}", "nope-nope-nope").status_code == 401
    assert _login(client, "someone-new", "nope-nope-nope").status_code == 429


def test_public_scan_endpoint_is_rate_limited(client, db):
    codes = [client.post("/api/reports", json={}).status_code for _ in range(12)]
    assert 429 in codes and codes.index(429) == 10   # the first ten reach the handler, then 429
