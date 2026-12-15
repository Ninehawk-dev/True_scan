"""Test setup: every test gets its own empty in-memory MongoDB and its own keys.

Nothing here can reach a real database. The environment is cleared before the app's config is
imported, so a developer's local MONGODB_URI or keys are never picked up by accident.
"""
import base64
import os
import secrets
import sys

os.environ["APP_ENV"] = "development"
os.environ["MONGODB_URI"] = ""
os.environ["DEV_DB"] = ""
os.environ["TRUSTED_PROXY_HOPS"] = "0"
os.environ["TRUESCAN_MASTER_KEY"] = base64.b64encode(secrets.token_bytes(32)).decode()
os.environ["LOOKUP_HMAC_KEYS"] = "v1:" + base64.b64encode(secrets.token_bytes(32)).decode()

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

import mongomock  # noqa: E402
import pytest  # noqa: E402

import audit  # noqa: E402
import config  # noqa: E402
import crypto  # noqa: E402
import database  # noqa: E402


@pytest.fixture()
def db(tmp_path):
    """A fresh database with the app's indexes, and fresh keys."""
    config.TRUESCAN_MASTER_KEY = base64.b64encode(secrets.token_bytes(32)).decode()
    config.LOOKUP_HMAC_KEYS = "v1:" + base64.b64encode(secrets.token_bytes(32)).decode()
    config.AUDIT_ANCHOR_FILE = str(tmp_path / "anchors.log")
    crypto.reset()
    audit.set_exporter(None)
    fresh = mongomock.MongoClient()["truescan_test"]
    database.use_database(fresh)
    yield fresh
    crypto.reset()


@pytest.fixture()
def client(db):
    """The real app on that database. Created without the startup hooks, so nothing else runs."""
    from fastapi.testclient import TestClient
    import app as app_module
    return TestClient(app_module.app, raise_server_exceptions=False)
