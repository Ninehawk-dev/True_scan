"""
MongoDB + Cloudinary database layer for PhoneCDP.

When MongoDB Atlas is reachable, uses it as normal.
When it is unavailable (no internet, DNS failure, etc.), automatically
falls back to LocalDatabase — a file-backed store in DATA_DIR/localdb/
that implements the same pymongo API surface.

Cloudinary upload/download also degrades gracefully: when the network
is down, files are served directly from the local filesystem.
"""

import logging
import os
import shutil
import urllib.request
import warnings

import cloudinary
import cloudinary.uploader
import cloudinary.utils
from pymongo import MongoClient, ReturnDocument, ASCENDING, DESCENDING

import config

logger = logging.getLogger(__name__)

_client     = None
_db         = None
_db_error:  str | None = None   # None  = connected OK
_offline:   bool = False         # True  = LocalDatabase is active


# ─────────────────────────────────────────────────────────────────────────────
# Startup
# ─────────────────────────────────────────────────────────────────────────────

def init_db():
    """Connect to MongoDB.

    Production fails closed: with no database it raises, so the service doesn't start and the
    platform reports the deploy as unhealthy, rather than quietly running on a local file that
    is wiped on every deploy. Development falls back to an in-memory MongoDB (mongomock) — or
    to the old JSON store with DEV_DB=json — so the app still runs with no setup.
    """
    global _client, _db, _db_error, _offline

    # ── MongoDB ───────────────────────────────────────────────────────────────
    try:
        if not config.MONGODB_URI:
            raise RuntimeError("MONGODB_URI is not set")
        _client = MongoClient(
            config.MONGODB_URI,
            serverSelectionTimeoutMS=5_000,
            connectTimeoutMS=5_000,
            socketTimeoutMS=10_000,
        )
        _db = _client[config.MONGODB_DB]
        _client.admin.command("ping")

        _db_error = None
        _offline  = False
        logger.info("MongoDB connected: %s / %s",
                    config.MONGODB_URI.split("@")[-1], config.MONGODB_DB)

    except Exception as exc:
        _client   = None
        _db_error = str(exc)
        if config.IS_PRODUCTION:
            _db = None
            raise RuntimeError(f"MongoDB is unavailable and the server will not start without it: {exc}") from exc
        _offline = True
        _db = _development_db()
        warnings.warn(
            f"[database] MongoDB unavailable — development database in use "
            f"(data is not kept between runs unless DEV_DB=json). Reason: {exc}",
            RuntimeWarning,
            stacklevel=2,
        )

    ensure_indexes(_db)

    # ── Cloudinary ────────────────────────────────────────────────────────────
    try:
        cloudinary.config(
            cloud_name=config.CLOUDINARY_CLOUD_NAME,
            api_key=config.CLOUDINARY_API_KEY,
            api_secret=config.CLOUDINARY_API_SECRET,
        )
    except Exception as exc:
        warnings.warn(f"[database] Cloudinary config failed: {exc}",
                      RuntimeWarning, stacklevel=2)


def _development_db():
    """The database used when no MongoDB is reachable and we are not in production."""
    if os.environ.get("DEV_DB", "").strip().lower() == "json":
        from local_db import LocalDatabase
        return LocalDatabase()
    import mongomock  # development/test dependency; the production image does not install it
    return mongomock.MongoClient()[config.MONGODB_DB]


def ensure_indexes(db) -> None:
    """Create every index the app relies on. Safe to run on every start.

    Besides speed, several of these are guarantees: a code's token and seed hashes are unique,
    so a duplicate cannot be inserted even by two requests racing each other.
    """
    asc, desc = ASCENDING, DESCENDING
    spec = {
        "patterns": [([("id", asc)], {"unique": True}), ([("created_at", desc)], {}),
                     ([("serial_number", asc)], {}), ([("brand_id", asc), ("status", asc)], {}),
                     ([("print_job_id", asc)], {}),
                     ([("token_hash", asc)], {"unique": True, "sparse": True}),
                     ([("seed_hash", asc)], {"unique": True, "sparse": True}),
                     ([("seed", asc)], {"sparse": True})],
        "verifications": [([("id", asc)], {"unique": True}), ([("pattern_id", asc), ("created_at", desc)], {}),
                          ([("created_at", desc)], {}), ([("brand_id", asc), ("created_at", desc)], {})],
        # Read on every scan photo (the scan's earlier photos) and on every QR page open.
        "scan_attempts": [([("session_id", asc), ("created_at", asc)], {}), ([("created_at", asc)], {})],
        "qr_scans": [([("pattern_id", asc)], {}), ([("brand_id", asc), ("created_at", desc)], {})],
        "accounts": [([("username", asc)], {"unique": True}), ([("id", asc)], {"unique": True})],
        "sessions": [([("token_hash", asc)], {"unique": True}), ([("expires_at", asc)], {"expireAfterSeconds": 0})],
        "rate_limits": [([("key", asc)], {"unique": True}), ([("expires_at", asc)], {"expireAfterSeconds": 0})],
        "jobs": [([("status", asc), ("run_at", asc)], {}), ([("idempotency_key", asc)], {"unique": True, "sparse": True})],
        "audit_events": [([("seq", asc)], {"unique": True})],
        "engagements": [([("brand_id", asc), ("vendor_id", asc)], {"unique": True})],
        "vendors": [([("id", asc)], {"unique": True})],
        "presses": [([("vendor_id", asc)], {})],
        "print_jobs": [([("id", asc)], {"unique": True}), ([("brand_id", asc)], {}), ([("vendor_id", asc)], {})],
        "data_keys": [([("brand_id", asc), ("version", asc)], {"unique": True})],
    }
    for name, indexes in spec.items():
        collection = getattr(db, name)
        for keys, options in indexes:
            try:
                collection.create_index(keys, **options)
            except Exception as exc:  # an existing index with different options must not stop the server
                logger.warning("Index on %s %s not created: %s", name, keys, exc)


def use_database(db, offline: bool = True) -> None:
    """Point the app at a given database object. Used by tests, which pass a fresh mongomock one."""
    global _client, _db, _db_error, _offline
    _client, _db, _db_error, _offline = None, db, None, offline
    ensure_indexes(db)


# ─────────────────────────────────────────────────────────────────────────────
# Public helpers
# ─────────────────────────────────────────────────────────────────────────────

def is_db_available() -> bool:
    """True when a real MongoDB connection is healthy."""
    return _db is not None and not _offline


def get_db():
    """Return the active database object (MongoDB or LocalDatabase)."""
    if _db is None:
        raise RuntimeError(
            "Database not initialised. Reason: "
            + (_db_error or "init_db() has not been called.")
        )
    return _db


def get_next_id(collection_name: str) -> int:
    """Auto-increment integer ID via a counters collection."""
    db  = get_db()
    doc = db.counters.find_one_and_update(
        {"_id": collection_name},
        {"$inc": {"seq": 1}},
        upsert=True,
        return_document=ReturnDocument.AFTER,
    )
    return doc["seq"]


def reserve_ids(collection_name: str, count: int) -> list[int]:
    """Reserve `count` consecutive IDs in one counter update (bulk label creation)."""
    doc = get_db().counters.find_one_and_update(
        {"_id": collection_name},
        {"$inc": {"seq": count}},
        upsert=True,
        return_document=ReturnDocument.AFTER,
    )
    return list(range(doc["seq"] - count + 1, doc["seq"] + 1))


# ─────────────────────────────────────────────────────────────────────────────
# Cloudinary — with offline fallback
# ─────────────────────────────────────────────────────────────────────────────

def upload_to_cloudinary(file_path: str, folder: str,
                         public_id: str | None = None) -> dict:
    """Upload to Cloudinary; when offline, keep the file locally and return
    a local URL so the rest of the app keeps working."""
    if _offline:
        return _local_upload(file_path, folder, public_id)

    try:
        result = cloudinary.uploader.upload(
            file_path,
            folder=folder,
            public_id=public_id,
            overwrite=True,
            resource_type="image",
        )
        return {"secure_url": result["secure_url"],
                "public_id":  result["public_id"]}
    except Exception as exc:
        warnings.warn(f"[database] Cloudinary upload failed: {exc} — "
                      "falling back to local storage.", RuntimeWarning)
        return _local_upload(file_path, folder, public_id)


def upload_raw_file(file_path: str, folder: str, public_id: str | None = None) -> dict:
    """Store a non-image file (e.g. packaging artwork PDFs) on Cloudinary, or locally when offline."""
    if _offline:
        return _local_upload(file_path, folder, public_id)
    if config.LOCAL_FILE_STORE and not (config.CLOUDINARY_CLOUD_NAME and config.CLOUDINARY_API_KEY and config.CLOUDINARY_API_SECRET):
        return _private_upload(file_path, folder, public_id)    # no Cloudinary account configured: don't even try
    try:
        result = cloudinary.uploader.upload(
            file_path, folder=folder, public_id=public_id, overwrite=True, resource_type="raw",
        )
        return {"secure_url": result["secure_url"], "public_id": result["public_id"]}
    except Exception as exc:
        # No local fallback online: Render's disk is wiped on every deploy, so a file kept there
        # would silently break every print file made from it later.
        if not (config.CLOUDINARY_CLOUD_NAME and config.CLOUDINARY_API_KEY and config.CLOUDINARY_API_SECRET):
            raise RuntimeError(
                "File storage isn't set up on this server yet: ask the platform admin to add Cloudinary "
                "details or turn on LOCAL_FILE_STORE."
            ) from exc
        raise RuntimeError(
            f"Couldn't store the file on Cloudinary ({exc}). Cloudinary limits file size by plan "
            "(10 MB on the free plan); export a smaller PDF or upgrade the plan."
        ) from exc


def _local_upload(file_path: str, folder: str,
                  public_id: str | None = None) -> dict:
    """Copy the file into DATA_DIR/localcdn/<folder>/ and return a /local-cdn URL."""
    dest_dir = os.path.join(config.DATA_DIR, "localcdn", folder)
    os.makedirs(dest_dir, exist_ok=True)
    fname = public_id or os.path.basename(file_path)
    dest  = os.path.join(dest_dir, fname)
    if file_path != dest:
        shutil.copy2(file_path, dest)
    # Serve via /local-cdn/<folder>/<fname>  (registered in app.py below)
    rel   = folder.rstrip("/") + "/" + fname
    url   = f"/local-cdn/{rel}"
    return {"secure_url": url, "public_id": rel}


PRIVATE_URL_PREFIX = "local-private://"


def _private_root() -> str:
    return os.path.join(config.DATA_DIR, "private_files")


def _private_upload(file_path: str, folder: str, public_id: str | None = None) -> dict:
    """Keep a file in DATA_DIR/private_files/<folder>/. Unlike the offline /local-cdn store, nothing
    serves this directory: files only leave it through the API, after the caller is checked."""
    dest_dir = os.path.join(_private_root(), folder)
    os.makedirs(dest_dir, exist_ok=True)
    fname = os.path.basename(public_id or os.path.basename(file_path))
    shutil.copy2(file_path, os.path.join(dest_dir, fname))
    rel = folder.rstrip("/") + "/" + fname
    return {"secure_url": PRIVATE_URL_PREFIX + rel, "public_id": rel}


def keep_private_file(file_path: str, folder: str, name: str) -> dict:
    """Keep a file on this server's own disk, never served (test-bench photos). Returns its
    local-private:// address; it can only be read back through private_file_path."""
    return _private_upload(file_path, folder, name)


def private_file_path(url: str) -> str:
    """Where a local-private:// file lives on disk."""
    return _private_path(url)


def _private_path(url: str) -> str:
    """Where a local-private:// file lives. Refuses anything that would step outside the store."""
    root = os.path.realpath(_private_root())
    path = os.path.realpath(os.path.join(root, url[len(PRIVATE_URL_PREFIX):]))
    if os.path.commonpath([root, path]) != root:
        raise FileNotFoundError("Not a stored file")
    return path


def destroy_cloudinary(public_id: str) -> None:
    """Delete from Cloudinary (no-op when offline)."""
    if _offline:
        # Attempt to remove local copy
        local = os.path.join(config.DATA_DIR, "localcdn", public_id)
        try:
            os.remove(local)
        except OSError:
            pass
        return
    try:
        cloudinary.uploader.destroy(public_id, resource_type="image")
    except Exception:
        pass


def download_raw_file(public_id: str, url: str, local_path: str) -> None:
    """Fetch a stored non-image file (packaging artwork PDFs).

    Cloudinary blocks plain delivery URLs for raw files on some accounts (401), so the file is
    pulled with a short-lived signed download link instead. Offline, it comes from local storage.
    """
    if url.startswith(PRIVATE_URL_PREFIX):
        src = _private_path(url)
        if not os.path.isfile(src):
            raise FileNotFoundError(f"The stored file is missing from this server's disk: {url}")
        shutil.copy2(src, local_path)
        return
    if _offline or url.startswith("/local-cdn/"):
        download_from_cloudinary(url, local_path)
        return
    signed = cloudinary.utils.private_download_url(public_id, None, resource_type="raw", type="upload")
    urllib.request.urlretrieve(signed, local_path)


def download_from_cloudinary(url: str, local_path: str) -> None:
    """Download a Cloudinary image; when offline, copy from local store."""
    if _offline or url.startswith("/local-cdn/"):
        if url.startswith("/local-cdn/"):
            rel   = url[len("/local-cdn/"):]
            src   = os.path.join(config.DATA_DIR, "localcdn", rel)
            if os.path.isfile(src):
                shutil.copy2(src, local_path)
                return
        raise FileNotFoundError(
            f"Offline mode: cannot download {url} — local copy not found."
        )
    urllib.request.urlretrieve(url, local_path)
