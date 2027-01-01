"""Codes: how a label's identity is made, stored, hidden and found.

Every code has two secrets, and neither is stored readable:

  seed   a 31-bit number that the printed pattern and DataMatrix codes are drawn from. Stored
         encrypted (seed_enc) with a keyed hash beside it (seed_hash) so a scan can find the
         code without the database ever holding the seed in clear.
  token  96 random bits as 20 letters/digits, printed in the QR as https://<verify domain>/Q/<TOKEN>.
         Nobody can guess one, and it reveals nothing. Stored the same way.

Older codes have a plain `seed` and no token. They keep working: lookups check both forms, and
`backfill()` upgrades them in place.

Everything that needs a seed goes through this module (`seed_of`, `reveal`, `find_by_seed`), so the
storage form can change without touching the callers.
"""
import base64
import logging
import re
import secrets
from datetime import datetime
from typing import Optional

from pymongo.errors import BulkWriteError, DuplicateKeyError

import crypto
from database import get_db

logger = logging.getLogger(__name__)

TOKEN_BYTES = 12                                  # 96 bits -> 20 characters
TOKEN_PATTERN = re.compile(r"^[A-Z2-7]{20}$")
SEED_LIMIT = 2 ** 31
DEFAULT_PATTERN_SIZE, DEFAULT_BLOCK_SIZE = 512, 16

# Code statuses. A code is ACTIVE for verification until it reaches one of DEACTIVATED.
ALLOCATED, RELEASED = "ALLOCATED", "RELEASED"                     # given to a print job / its file was downloaded
PRINTED_OK, REJECTED, VOIDED = "PRINTED_OK", "REJECTED", "VOIDED"
UNUSED_RETURNED, UNACCOUNTED = "UNUSED_RETURNED", "UNACCOUNTED"
IN_MARKET, FLAGGED, BLOCKED, RECALLED = "IN_MARKET", "FLAGGED", "BLOCKED", "RECALLED"
LEGACY_ACTIVE = "LEGACY_ACTIVE"
PENDING = (ALLOCATED, RELEASED)                                   # not yet accounted for by the vendor
DEACTIVATED = (REJECTED, VOIDED, UNUSED_RETURNED, UNACCOUNTED, BLOCKED)
SETTLED = (PRINTED_OK, REJECTED, VOIDED, UNUSED_RETURNED, UNACCOUNTED)

_SECRET_FIELDS = ("seed", "seed_enc", "seed_hash", "token_enc", "token_hash")


def engine_version() -> str:
    import cdp_engine
    return getattr(cdp_engine, "ENGINE_VERSION", "unversioned")


def new_token() -> str:
    return base64.b32encode(secrets.token_bytes(TOKEN_BYTES)).decode().rstrip("=")


# ── Creating codes ────────────────────────────────────────────────────────

def _unused_seeds(count: int) -> list[int]:
    """`count` random seeds that no existing code (old or new form) already uses.

    31 bits is a small space: at 1 lakh codes a month, two codes drawing the same seed is expected
    within a year, which would make one label verify as the other. Every candidate is checked here,
    and the unique index on seed_hash catches the rare race between two requests."""
    import cdp_engine
    from_db = get_db().patterns
    chosen: list[int] = []
    taken: set[int] = set()
    while len(chosen) < count:
        candidates = {secrets.randbelow(SEED_LIMIT) for _ in range((count - len(chosen)) + 8)} - taken
        # About 1 seed in 123 has printed codes that also read as another seed if swapped: not used.
        candidates = {s for s in candidates if not cdp_engine.is_swap_ambiguous(s)}
        if not candidates:
            continue
        hashes = {crypto.blind_index("seed", str(s)): s for s in candidates}
        clash = {hashes[row["seed_hash"]] for row in from_db.find({"seed_hash": {"$in": list(hashes)}}, {"seed_hash": 1})
                 if row.get("seed_hash") in hashes}
        clash |= {row["seed"] for row in from_db.find({"seed": {"$in": list(candidates)}}, {"seed": 1})}
        for seed in candidates - clash:
            if len(chosen) < count:
                chosen.append(seed)
                taken.add(seed)
    return chosen


def protect(brand_id: Optional[int], seed: int, token: Optional[str] = None) -> dict:
    """The fields a code record stores in place of a readable seed and token."""
    fields = {"seed_enc": crypto.encrypt(brand_id, str(seed)), "seed_hash": crypto.blind_index("seed", str(seed))}
    if token:
        fields["token_enc"] = crypto.encrypt(brand_id, token)
        fields["token_hash"] = crypto.blind_index("token", token)
    return fields


def new_codes(brand_id: Optional[int], count: int, label_format: str = "classic") -> list[dict]:
    """`count` fresh identities, ready to merge into pattern records. Each dict holds the stored
    fields plus the generation settings; none carries the readable seed or token.

    For a colour-matrix label ("NH-C1") the 31-bit seed is the label ID printed in the grids, and the
    pattern is drawn from the keyed matrix seed instead; the record keeps the key version and a keyed
    hash of that seed, so a scan can check it rebuilt the same one."""
    import matrix_keys
    version = matrix_keys.current_version() if label_format == matrix_keys.FORMAT else None
    out = []
    for seed in _unused_seeds(count):
        record = {**protect(brand_id, seed, new_token()),
                  "pattern_size": DEFAULT_PATTERN_SIZE, "block_size": DEFAULT_BLOCK_SIZE,
                  "engine_version": engine_version()}
        if version is not None:
            record.update(label_format=matrix_keys.FORMAT, matrix_key_version=version,
                          matrix_seed_hash=matrix_seed_hash(matrix_keys.seed_for(seed, version)))
        out.append(record)
    return out


def matrix_seed_hash(matrix_seed: bytes) -> str:
    return crypto.blind_index("matrix", matrix_seed.hex())


def matrix_seed_matches(pattern: dict, matrix_seed: bytes) -> bool:
    """Whether a rebuilt matrix seed is the one this record was issued with."""
    stored = pattern.get("matrix_seed_hash")
    return bool(stored) and stored in crypto.blind_indexes("matrix", matrix_seed.hex())


# ── Reading codes ─────────────────────────────────────────────────────────

def seed_of(pattern: dict) -> int:
    """The seed of a code record, whichever form it is stored in."""
    if pattern.get("seed_enc"):
        return int(crypto.decrypt(pattern.get("brand_id"), pattern["seed_enc"]))
    return int(pattern["seed"])


def token_of(pattern: dict) -> Optional[str]:
    return crypto.decrypt(pattern.get("brand_id"), pattern["token_enc"]) if pattern.get("token_enc") else None


def reveal(pattern: dict) -> dict:
    """A copy of the record with `seed` (and `token`) filled in, for drawing a label.
    Never send the result to a client."""
    out = dict(pattern)
    out["seed"] = seed_of(pattern)
    token = token_of(pattern)
    if token:
        out["token"] = token
    return out


def public(pattern: dict) -> dict:
    """The record without anything that identifies the code, for API responses."""
    return {k: v for k, v in pattern.items() if k not in _SECRET_FIELDS}


def find_by_seed(seed: int, projection: Optional[dict] = None) -> Optional[dict]:
    """The code that has this seed. Checks the keyed hash, then the old plain field."""
    patterns = get_db().patterns
    row = patterns.find_one({"seed_hash": {"$in": crypto.blind_indexes("seed", str(seed))}}, projection)
    return row or patterns.find_one({"seed": seed}, projection)


def find_by_token(token: str, projection: Optional[dict] = None) -> Optional[dict]:
    """The code a scanned QR token belongs to, or None. Malformed tokens are refused without a query."""
    token = (token or "").strip().upper()
    if not TOKEN_PATTERN.match(token):
        return None
    return get_db().patterns.find_one({"token_hash": {"$in": crypto.blind_indexes("token", token)}}, projection)


# ── Upgrading older records ───────────────────────────────────────────────

def backfill() -> dict:
    """Give every code that has a plain seed an encrypted seed, a token and a status.

    Safe to run again at any time: it only touches records still in the old form. Codes with no
    brand are skipped (their key would be the platform's, and they get a brand at startup)."""
    patterns = get_db().patterns
    done = skipped = 0
    for row in list(patterns.find({"seed": {"$exists": True}, "seed_enc": {"$exists": False}, "brand_id": {"$ne": None}})):
        changes = {**protect(row["brand_id"], int(row["seed"]), new_token()),
                   "engine_version": row.get("engine_version") or "legacy",
                   "gen_params": {"pattern_size": row.get("pattern_size", DEFAULT_PATTERN_SIZE),
                                  "block_size": row.get("block_size", DEFAULT_BLOCK_SIZE)}}
        if not row.get("status"):
            changes["status"] = LEGACY_ACTIVE
        try:
            patterns.update_one({"id": row["id"]}, {"$set": changes, "$unset": {"seed": ""}})
            done += 1
        except DuplicateKeyError:
            # Two old labels share a seed (possible at this size). Leave both as they are and say so.
            logger.warning("code %s shares its seed with another code; left unconverted", row["id"])
            skipped += 1
    return {"converted": done, "skipped": skipped}


def insert_many(records: list[dict]) -> None:
    """Insert new code records, turning a unique-index clash into a plain error the caller can retry."""
    try:
        get_db().patterns.insert_many(records, ordered=True)
    except (BulkWriteError, DuplicateKeyError) as exc:
        raise RuntimeError("Two codes drew the same identity at once; please try again.") from exc


def job_counts(job_id: int) -> dict:
    """What happened to a job's codes, from the vendor's accounting (`outcome`), which never changes
    after it is declared. A code's `status` keeps moving once it is in the market (IN_MARKET,
    FLAGGED...), so counting by status would make printed codes vanish from the books.

    pending = allocated or released and not yet declared. The invariant at close is
    assigned = printed_ok + rejected + voided + unused_returned + unaccounted (pending is then 0)."""
    counts = {"assigned": 0, "pending": 0, "printed_ok": 0, "rejected": 0, "voided": 0,
              "unused_returned": 0, "unaccounted": 0, "in_market": 0}
    for row in get_db().patterns.aggregate([{"$match": {"print_job_id": job_id}},
                                            {"$group": {"_id": {"o": "$outcome", "s": "$status"}, "n": {"$sum": 1}}}]):
        outcome, status, n = row["_id"].get("o"), row["_id"].get("s"), row["n"]
        counts["assigned"] += n
        counts[outcome if outcome else "pending"] += n
        if status == IN_MARKET:
            counts["in_market"] += n
    return counts


def now() -> datetime:
    return datetime.utcnow()


def find_by_serial(serial: Optional[str], fields: dict) -> Optional[dict]:
    """A label by its serial, whatever its capitals: to a person "ac-1" and "AC-1" are the same. An exact match comes first."""
    serial = (serial or "").strip()
    if not serial:
        return None
    patterns = get_db().patterns
    return patterns.find_one({"serial_number": serial}, fields) or patterns.find_one(
        {"serial_number": {"$regex": f"^{re.escape(serial)}$", "$options": "i"}}, fields)
