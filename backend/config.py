import os
import sys

# Load a local .env if present so `python app.py` picks up credentials the
# same way Render's dashboard env vars do. Optional: in the container the
# variables come from the platform and no .env exists.
try:
    from dotenv import load_dotenv
    load_dotenv(os.path.join(os.path.dirname(os.path.abspath(__file__)), ".env"))
except ImportError:
    pass

BASE_DIR = os.path.dirname(os.path.abspath(__file__))

# The CDP algorithm (cdp_engine, calibration, seam_band, ...) lives in ../algorithm.
# app.py imports this module first, so putting that folder on the path here lets the
# server import those modules by their plain names, exactly as before the split.
ALGORITHM_DIR = os.path.join(os.path.dirname(BASE_DIR), "algorithm")
if ALGORITHM_DIR not in sys.path:
    sys.path.insert(0, ALGORITHM_DIR)

PATTERNS_DIR = os.path.join(BASE_DIR, "patterns")
UPLOADS_DIR = os.path.join(BASE_DIR, "uploads")
DATA_DIR = os.path.join(BASE_DIR, "data")
PORT = int(os.environ.get("PORT", 8000))

# Browser origins allowed to call the API cross-origin: the consumer webapp's
# static site. Comma-separated; empty (the default) leaves CORS off.
CORS_ORIGINS = [o.strip() for o in os.environ.get("CORS_ORIGINS", "").split(",") if o.strip()]

# Godmode: full access to every brand and the admin tools. The password lives
# only as a hash in the environment; make one with scripts/hash_password.py.
GODMODE_USERNAME = os.environ.get("GODMODE_USERNAME", "").strip()
GODMODE_PASSWORD_HASH = os.environ.get("GODMODE_PASSWORD_HASH", "").strip()
SESSION_TTL_HOURS = int(os.environ.get("SESSION_TTL_HOURS", "72"))

# Calibration (a testing tool in the shopper app, isolated from live scanning). Empty = off.
CALIBRATION_PASSCODE = os.environ.get("CALIBRATION_PASSCODE", "").strip()

# Brand storefront blocks on the shopper's genuine screen. Set to "off" to switch the whole
# feature off at once, without a deploy; shoppers then see the screen exactly as before.
STOREFRONT_ENABLED = os.environ.get("STOREFRONT_ENABLED", "on").strip().lower() not in ("off", "0", "false", "no")

# Labels created before brands existed are assigned to this brand as sample data.
SAMPLE_BRAND_NAME = os.environ.get("SAMPLE_BRAND_NAME", "NINEHAWK").strip() or "NINEHAWK"

# Offer start/end dates are calendar dates in this time zone. The server clock is UTC, which
# runs 5.5 h behind India: without this, an offer starting "today" stays hidden until 05:30 IST.
OFFER_TIMEZONE = os.environ.get("OFFER_TIMEZONE", "Asia/Kolkata").strip() or "Asia/Kolkata"
BORDER_CELL_SIZE = 61

# ── Credentials ───────────────────────────────────────────────────────────
# Supplied by the environment only — never hardcoded. See .env.example.
# When MONGODB_URI is empty or unreachable, database.init_db() falls back to
# local_db.LocalDatabase (a JSON store under data/localdb/) and Cloudinary
# uploads fall back to data/localcdn/, so the app runs fully offline.

# MongoDB
MONGODB_URI = os.environ.get("MONGODB_URI", "")
MONGODB_DB = os.environ.get("MONGODB_DB", "phonecdp")

# Cloudinary
CLOUDINARY_CLOUD_NAME = os.environ.get("CLOUDINARY_CLOUD_NAME", "")
CLOUDINARY_API_KEY = os.environ.get("CLOUDINARY_API_KEY", "")
CLOUDINARY_API_SECRET = os.environ.get("CLOUDINARY_API_SECRET", "")

for d in [PATTERNS_DIR, UPLOADS_DIR, DATA_DIR]:
    os.makedirs(d, exist_ok=True)
