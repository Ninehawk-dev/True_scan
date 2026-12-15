"""Rate limits that hold across several server instances.

Counters live in MongoDB (`rate_limits`), not in memory, so two web instances share one count and
a restart does not forget it. Each counter is one fixed time window; MongoDB deletes it after the
window ends (a TTL index on `expires_at`).
"""
import time
from datetime import datetime, timedelta
from typing import Optional

from fastapi import HTTPException, Request
from pymongo import ReturnDocument
from pymongo.errors import DuplicateKeyError

from database import get_db
from netutil import client_ip


def hit(key: str, limit: int, window_s: int) -> tuple[bool, int]:
    """Count one use of `key`. Returns (allowed, seconds_until_the_window_resets)."""
    now = time.time()
    window = int(now // window_s)
    reset_in = max(int((window + 1) * window_s - now), 1)
    doc_key = f"{key}|{window_s}|{window}"
    expires = datetime.utcnow() + timedelta(seconds=reset_in + 5)
    for _ in range(3):
        try:
            doc = get_db().rate_limits.find_one_and_update(
                {"key": doc_key}, {"$inc": {"count": 1}, "$setOnInsert": {"expires_at": expires}},
                upsert=True, return_document=ReturnDocument.AFTER)
            return doc["count"] <= limit, reset_in
        except DuplicateKeyError:
            continue   # two requests created the counter at once; the next try finds it
    return True, reset_in   # never block a real person because the counter could not be written


def peek(key: str, limit: int, window_s: int) -> bool:
    """True when `key` has already used up its allowance, without counting a use."""
    now = time.time()
    doc = get_db().rate_limits.find_one({"key": f"{key}|{window_s}|{int(now // window_s)}"})
    return bool(doc and doc["count"] >= limit)


def clear(key: str, window_s: int) -> None:
    now = time.time()
    get_db().rate_limits.delete_one({"key": f"{key}|{window_s}|{int(now // window_s)}"})


def enforce(request: Request, bucket: str, limit: int, window_s: int, who: Optional[str] = None) -> None:
    """Raise 429 (with Retry-After) once the caller has used `limit` requests in the window.
    The caller is the client address, or `who` when given (for example a username)."""
    identity = who if who is not None else (client_ip(request) or "unknown")
    allowed, reset_in = hit(f"{bucket}:{identity}", limit, window_s)
    if not allowed:
        raise HTTPException(429, "Too many requests. Please wait a moment and try again.",
                            headers={"Retry-After": str(reset_in)})
