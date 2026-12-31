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

# Whether a photo with no colour grids is searched for the classic two-Data-Matrix label (up to
# ~14 s on a large photo). "auto" (default): only while an active classic label exists.
# "on" / "off" force it.
CLASSIC_LABELS = os.environ.get("CLASSIC_LABELS", "auto").strip().lower() or "auto"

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

# Calibration and bench data live in their own SQL database, apart from MongoDB (bench_store.py):
# postgresql://user:password@host:5432/name on the server. Unset in development, a SQLite file in
# DATA_DIR is used; unset in production, the calibration section is switched off.
BENCH_DATABASE_URL = os.environ.get("BENCH_DATABASE_URL", "").strip()

# Cloudinary
CLOUDINARY_CLOUD_NAME = os.environ.get("CLOUDINARY_CLOUD_NAME", "")
CLOUDINARY_API_KEY = os.environ.get("CLOUDINARY_API_KEY", "")
CLOUDINARY_API_SECRET = os.environ.get("CLOUDINARY_API_SECRET", "")
# LOCAL_FILE_STORE=on keeps packaging artwork PDFs on this server's disk (DATA_DIR/private_files, never
# served directly) when Cloudinary isn't set up. Only safe where DATA_DIR survives a redeploy, e.g. a
# Docker volume on a VM. Leave it off on hosts with a throwaway disk.
LOCAL_FILE_STORE = os.environ.get("LOCAL_FILE_STORE", "").strip().lower() in ("1", "true", "on", "yes")

for d in [PATTERNS_DIR, UPLOADS_DIR, DATA_DIR]:
    os.makedirs(d, exist_ok=True)


# ── Environment, keys and the verify link ─────────────────────────────────
# APP_ENV=production makes the server refuse to start with a missing secret or an
# unreachable database, instead of quietly running on throwaway local storage.
APP_ENV = os.environ.get("APP_ENV", "development").strip().lower()
IS_PRODUCTION = APP_ENV == "production"

# 32 random bytes, base64. Wraps each brand's data key. Losing it makes stored codes unreadable.
TRUESCAN_MASTER_KEY = os.environ.get("TRUESCAN_MASTER_KEY", "").strip()
# Keys for the lookup hashes, newest last: "v1:<base64>,v2:<base64>". Hashes carry the version
# they were made with, so a key can be rotated without rehashing everything at once.
LOOKUP_HMAC_KEYS = os.environ.get("LOOKUP_HMAC_KEYS", "").strip()
# Optional TOTP secret (base32) for the Godmode account; Godmode then signs in with a code too.
GODMODE_TOTP_SECRET = os.environ.get("GODMODE_TOTP_SECRET", "").strip()

# Where the QR on a label points: https://<verify domain>. Unset until the domain is decided;
# a label placement that asks for a QR is refused while it is.
VERIFY_BASE_URL = os.environ.get("VERIFY_BASE_URL", "").strip().rstrip("/")

# The short scanner link in the small QR printed in a colour label's corner (artwork.CORNER): at most
# 20 characters, in capitals, so it fits the smallest QR. Set it empty to switch that QR off.
SHORT_LINK = os.environ.get("SHORT_LINK", "HTTPS://TSCN.IN/S").strip().upper()


def verify_address_is_test() -> bool:
    """True when the QR address is one nobody owns for good: a bare IP, localhost, or a free name that just
    spells out an IP (sslip.io and friends). Labels printed for sale must not carry one, because a printed
    QR address can never be changed."""
    import ipaddress
    from urllib.parse import urlparse
    host = (urlparse(VERIFY_BASE_URL).hostname or "").lower()
    if not host:
        return False
    try:
        ipaddress.ip_address(host)
        return True
    except ValueError:
        pass
    return host == "localhost" or host.endswith((".localhost", ".local", ".sslip.io", ".nip.io", ".xip.io", ".traefik.me"))

# Hex of the 8-byte key that scrambles a code's seed on the label. Changing it makes every
# label already printed unreadable, so leave it unset to keep the built-in key.
CDP_FEISTEL_KEY = os.environ.get("CDP_FEISTEL_KEY", "").strip()

# Keys for colour-matrix labels, newest last: "1:<base64 of 32 bytes>,2:<...>". The version (1-15) is
# printed in every label's grids, so the server picks the right key before it knows anything else.
# The pattern of such a label is drawn from a seed made under this key: without it nobody can draw
# the pattern again, and losing it makes those labels unverifiable. Unset in production: no colour-
# matrix labels can be made (classic labels are unaffected).
MATRIX_KEYS = os.environ.get("MATRIX_KEYS", "").strip()

# Where audit anchors are appended (see audit.py). A WORM bucket replaces this later.
AUDIT_ANCHOR_FILE = os.environ.get("AUDIT_ANCHOR_FILE", os.path.join(DATA_DIR, "audit_anchors.log"))

# How many of our own proxies sit in front of the server (Render adds one). Used to pick the real
# client address out of X-Forwarded-For. 0 ignores the header.
TRUSTED_PROXY_HOPS = int(os.environ.get("TRUSTED_PROXY_HOPS", "1"))

MFA_STEP_UP_MINUTES = int(os.environ.get("MFA_STEP_UP_MINUTES", "15"))
MFA_ISSUER = os.environ.get("MFA_ISSUER", "TrueScan")


def _dev_keys() -> dict:
    """Development only: make keys once and keep them, so local data stays readable between runs."""
    import base64
    import json
    import secrets
    path = os.path.join(DATA_DIR, "dev_keys.json")
    keys = {}
    if os.path.isfile(path):
        with open(path, encoding="utf-8") as f:
            keys = json.load(f)
    missing = {"master": lambda: base64.b64encode(secrets.token_bytes(32)).decode(),
               "lookup": lambda: "v1:" + base64.b64encode(secrets.token_bytes(32)).decode(),
               "matrix": lambda: "1:" + base64.b64encode(secrets.token_bytes(32)).decode()}
    added = False
    for name, make in missing.items():
        if name not in keys:
            keys[name] = make()
            added = True
    if added:
        with open(path, "w", encoding="utf-8") as f:
            json.dump(keys, f)
    return keys


def validate() -> list[str]:
    """Check the environment at startup. Returns warnings; raises RuntimeError in production
    when something the server cannot run safely without is missing."""
    global TRUESCAN_MASTER_KEY, LOOKUP_HMAC_KEYS, MATRIX_KEYS
    problems, warnings_ = [], []
    if not IS_PRODUCTION and not MATRIX_KEYS:
        MATRIX_KEYS = _dev_keys()["matrix"]
    elif IS_PRODUCTION and not MATRIX_KEYS:
        warnings_.append("MATRIX_KEYS is not set: colour-matrix labels can't be made or verified")
    if IS_PRODUCTION:
        if MATRIX_KEYS:
            # A mistyped value was read as "no keys", silently: every genuine colour-matrix label was
            # then answered "Unregistered". A value that is set must be usable.
            import matrix_keys
            try:
                matrix_keys._parsed()
            except Exception as exc:
                problems.append(f"MATRIX_KEYS can't be read ({exc})")
        if not MONGODB_URI:
            problems.append("MONGODB_URI is not set")
        if not TRUESCAN_MASTER_KEY:
            problems.append("TRUESCAN_MASTER_KEY is not set")
        if not LOOKUP_HMAC_KEYS:
            problems.append("LOOKUP_HMAC_KEYS is not set")
        if problems:
            raise RuntimeError("Refusing to start in production: " + "; ".join(problems))
    else:
        if not TRUESCAN_MASTER_KEY or not LOOKUP_HMAC_KEYS:
            keys = _dev_keys()
            TRUESCAN_MASTER_KEY = TRUESCAN_MASTER_KEY or keys["master"]
            LOOKUP_HMAC_KEYS = LOOKUP_HMAC_KEYS or keys["lookup"]
            warnings_.append("Development keys in use (backend/data/dev_keys.json). Never use them in production.")
    return warnings_
