"""Test setup: every test gets its own empty in-memory MongoDB and its own keys.

Nothing here can reach a real database. The environment is cleared before the app's config is
imported, so a developer's local MONGODB_URI or keys are never picked up by accident.
"""
import base64
import os
import secrets
import shutil
import sys
import tempfile
import uuid
from datetime import datetime

os.environ["APP_ENV"] = "development"
os.environ["MONGODB_URI"] = ""
os.environ["DEV_DB"] = ""
os.environ["TRUSTED_PROXY_HOPS"] = "0"
os.environ["TRUESCAN_MASTER_KEY"] = base64.b64encode(secrets.token_bytes(32)).decode()
os.environ["LOOKUP_HMAC_KEYS"] = "v1:" + base64.b64encode(secrets.token_bytes(32)).decode()
os.environ["MATRIX_KEYS"] = "1:" + base64.b64encode(secrets.token_bytes(32)).decode()

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

try:
    import pylibdmtx.pylibdmtx  # noqa: F401
except Exception:
    # The DataMatrix library's native DLL is missing on some Windows development machines. reportlab's
    # barcode package imports it when loaded (even to draw a QR), so give it an empty stand-in. Tests
    # that need a real DataMatrix symbol are not possible there anyway; see the `world` fixture.
    import types
    _stub = types.ModuleType("pylibdmtx.pylibdmtx")
    _stub.encode = _stub.decode = None
    sys.modules["pylibdmtx.pylibdmtx"] = _stub
    import pylibdmtx
    pylibdmtx.pylibdmtx = _stub

import mongomock  # noqa: E402
import pytest  # noqa: E402

import audit  # noqa: E402
import config  # noqa: E402
import crypto  # noqa: E402
import database  # noqa: E402


@pytest.fixture(autouse=True)
def _own_folders(tmp_path, monkeypatch):
    """Each test keeps its uploads, patterns and data files in its own temporary folder.

    The server tidies its uploads folder on every scan (anything older than a day is deleted) and
    leaves print files in its data folder. Pointed at the real folders, a test run deleted a
    developer's kept captures and left hundreds of PDFs behind (28 Dec)."""
    for name in ("UPLOADS_DIR", "PATTERNS_DIR", "DATA_DIR"):
        folder = tmp_path / name.lower()
        folder.mkdir()
        monkeypatch.setattr(config, name, str(folder))


@pytest.fixture(autouse=True)
def _mfa_off_by_default(monkeypatch):
    """Most tests are about something else; the MFA tests switch it on."""
    monkeypatch.setenv("MFA_ENFORCE", "off")


@pytest.fixture(autouse=True)
def _classic_reader_fresh():
    """Each test starts with the engine's classic reader on and no cached answer about it."""
    import cdp_engine
    import classic_reader
    classic_reader.forget()
    cdp_engine.CLASSIC_READER = True
    yield
    classic_reader.forget()
    cdp_engine.CLASSIC_READER = True


@pytest.fixture(autouse=True)
def bench(tmp_path):
    """Each test gets its own empty calibration/bench database: a SQLite file, never Postgres."""
    import bench_store
    bench_store.use(f"sqlite:///{tmp_path / 'bench.db'}")
    yield bench_store.store()
    bench_store.use(None)


@pytest.fixture()
def db(tmp_path):
    """A fresh database with the app's indexes, and fresh keys."""
    config.TRUESCAN_MASTER_KEY = base64.b64encode(secrets.token_bytes(32)).decode()
    config.LOOKUP_HMAC_KEYS = "v1:" + base64.b64encode(secrets.token_bytes(32)).decode()
    config.MATRIX_KEYS = "1:" + base64.b64encode(secrets.token_bytes(32)).decode()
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


PRODUCT = {"name": "Honey", "brand": "Acme", "batch_no": "B1", "mfg_date": "2026-01-01", "expiry_date": "2027-01-01",
           "origin": "India", "description": "Pure honey"}


class World:
    """Brands, vendors and signed-in accounts, built straight in the database."""

    def __init__(self, db, client, tmp_path):
        self.db, self.client, self.tmp_path = db, client, tmp_path
        self.pdfs: dict[int, str] = {}
        self._n = 0

    def _next(self) -> int:
        self._n += 1
        return self._n

    def brand(self, name="Acme") -> int:
        brand = {"id": database.get_next_id("brands"), "name": name, "sample": False, "created_at": datetime.utcnow()}
        self.db.brands.insert_one(dict(brand))
        return brand["id"]

    def vendor(self, name="PrintCo") -> int:
        vendor = {"id": database.get_next_id("vendors"), "name": name, "status": "active", "created_at": datetime.utcnow()}
        self.db.vendors.insert_one(dict(vendor))
        return vendor["id"]

    def engage(self, brand_id, vendor_id, status="active") -> None:
        self.db.engagements.insert_one({"id": database.get_next_id("engagements"), "brand_id": brand_id,
                                        "vendor_id": vendor_id, "status": status, "created_at": datetime.utcnow()})

    def press(self, vendor_id, status="approved") -> int:
        press = {"id": database.get_next_id("presses"), "vendor_id": vendor_id, "name": "Press 1", "technology": "offset",
                 "status": status, "created_at": datetime.utcnow()}
        self.db.presses.insert_one(dict(press))
        return press["id"]

    def account(self, role, brand_id=None, vendor_id=None, permissions=None, username=None) -> dict:
        """Request headers for a signed-in account with this role."""
        import auth
        if role == "godmode":
            config.GODMODE_USERNAME, config.GODMODE_PASSWORD_HASH = "root", auth.hash_password("irrelevant-password")
            return {"Authorization": f"Bearer {auth.create_session({'id': auth.GODMODE_ID}, mfa=True)}"}
        account = {"id": database.get_next_id("accounts"), "username": username or f"{role}{self._next()}", "role": role,
                   "brand_id": brand_id, "vendor_id": vendor_id, "permissions": permissions or [],
                   "password_hash": auth.hash_password("a-long-password-1"), "must_change_password": False,
                   "created_at": datetime.utcnow()}
        self.db.accounts.insert_one(dict(account))
        return {"Authorization": f"Bearer {auth.create_session(account, mfa=True)}"}

    def artwork(self, brand_id, qr=None) -> int:
        """An artwork configuration with a real one-page PDF behind it."""
        from reportlab.pdfgen import canvas
        pdf = tempfile.NamedTemporaryFile(suffix=".pdf", delete=False, dir=self.tmp_path)
        pdf.close()
        c = canvas.Canvas(pdf.name, pagesize=(100 * 2.8346, 80 * 2.8346))
        c.drawString(20, 20, "label")
        c.save()
        now = datetime.utcnow()
        doc = {"id": database.get_next_id("artwork_configs"), "brand_id": brand_id, "name": "Pack", "artwork_url": "x",
               "artwork_public_id": "x", "filename": "pack.pdf",
               "pages": [{"width_mm": 100.0, "height_mm": 80.0, "trim_box": False, "view_width_mm": 100.0,
                          "view_height_mm": 80.0, "trim_left_mm": 0, "trim_top_mm": 0}],
               "placement": {"page": 0, "x_mm": 5.0, "y_mm": 5.0, "size_mm": 7.5, "rotation": 0,
                             "white_backing": True, "seam": None, "qr": qr},
               "sheet": {"enabled": False}, "created_at": now, "updated_at": now, "updated_by": "test"}
        self.db.artwork_configs.insert_one(dict(doc))
        self.pdfs[doc["id"]] = pdf.name
        return doc["id"]

    def job(self, headers, config_id, brand_id=None, quantity=50, vendor_id=None, **extra):
        """Create a print job through the API."""
        body = {"name": "Run 1", "config_id": config_id, "quantity": quantity, "serial_prefix": "AC", "serial_digits": 4,
                "per_file": 25, "product": PRODUCT, "vendor_id": vendor_id, **extra}
        params = {"brand_id": brand_id} if brand_id else {}
        return self.client.post("/api/brand/print-jobs", json=body, headers=headers, params=params)


@pytest.fixture()
def world(db, client, monkeypatch, tmp_path):
    """A World, with artwork storage and DataMatrix drawing replaced by local stand-ins.

    The DataMatrix library's native DLL is not available on every development machine, and what is
    being tested here is the accounting around the print file, not the symbol itself."""
    import artwork
    from api import print_api
    w = World(db, client, tmp_path)
    copies = {"n": 0}

    def artwork_copy(doc):
        copies["n"] += 1
        dest = tmp_path / f"art{copies['n']}.pdf"
        shutil.copy(w.pdfs[doc["id"]], dest)
        return str(dest)

    def tiny_png(workdir, pattern):
        import cv2
        import numpy as np
        path = os.path.join(workdir, f"{uuid.uuid4().hex}.png")
        cv2.imwrite(path, np.zeros((4, 4, 3), dtype="uint8"))
        return path

    monkeypatch.setattr(print_api, "_artwork_to_temp", artwork_copy)
    monkeypatch.setattr(artwork, "draw_secure_code", lambda c, seed, png, left, bottom, size: c.rect(left, bottom, 10, 10))
    monkeypatch.setattr(artwork, "_pattern_png", tiny_png)
    return w
