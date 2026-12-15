"""A small job queue kept in MongoDB, for work that should not run inside a web request.

Why MongoDB and not Redis: at this volume (thousands of codes a day) it is plenty, and it adds no
new service to run. A worker claims a job with one atomic update, so two workers never take the
same one. A claim is a lease: if the worker dies, the lease runs out and another picks the job up.
A job that keeps failing is retried with a growing delay and finally parked as "dead" for a person
to look at, instead of retrying forever.

Statuses: queued -> running -> done | queued (retry) | dead
"""
from datetime import datetime, timedelta
from typing import Optional

from pymongo import ReturnDocument
from pymongo.errors import DuplicateKeyError

from database import get_db, get_next_id

DEFAULT_LEASE_S = 120
BACKOFF_BASE_S = 5


def enqueue(job_type: str, payload: Optional[dict] = None, *, run_at: Optional[datetime] = None,
            idempotency_key: Optional[str] = None, max_attempts: int = 5) -> int:
    """Add a job. With an idempotency key, adding the same key twice returns the first job's id,
    so a retried request cannot queue the same work twice."""
    now = datetime.utcnow()
    doc = {"id": get_next_id("jobs"), "type": job_type, "payload": payload or {}, "status": "queued",
           "run_at": run_at or now, "attempts": 0, "max_attempts": max_attempts, "lease_until": None,
           "created_at": now}
    if idempotency_key:
        doc["idempotency_key"] = idempotency_key   # left out when absent: the unique index is sparse
    try:
        get_db().jobs.insert_one(dict(doc))
    except DuplicateKeyError:
        existing = get_db().jobs.find_one({"idempotency_key": idempotency_key}, {"_id": 0, "id": 1})
        return existing["id"]
    return doc["id"]


def claim(worker_id: str, lease_s: int = DEFAULT_LEASE_S, types: Optional[list[str]] = None) -> Optional[dict]:
    """Take the oldest job that is due, or one whose worker stopped renewing its lease."""
    now = datetime.utcnow()
    query: dict = {"$or": [{"status": "queued", "run_at": {"$lte": now}},
                           {"status": "running", "lease_until": {"$lt": now}}]}
    if types:
        query["type"] = {"$in": types}
    job = get_db().jobs.find_one_and_update(
        query,
        {"$set": {"status": "running", "worker": worker_id, "lease_until": now + timedelta(seconds=lease_s),
                  "started_at": now}, "$inc": {"attempts": 1}},
        sort=[("run_at", 1)], return_document=ReturnDocument.AFTER)
    if job:
        job.pop("_id", None)
    return job


def complete(job_id: int, result: Optional[dict] = None) -> None:
    get_db().jobs.update_one({"id": job_id}, {"$set": {"status": "done", "finished_at": datetime.utcnow(),
                                                       "lease_until": None, "result": result or {}}})


def fail(job: dict, error: str) -> str:
    """Record a failure. Returns the job's new status: "queued" (will retry) or "dead"."""
    dead = job["attempts"] >= job.get("max_attempts", 5)
    changes = {"last_error": error[:500], "lease_until": None}
    if dead:
        changes.update({"status": "dead", "finished_at": datetime.utcnow()})
    else:
        delay = BACKOFF_BASE_S * (2 ** (job["attempts"] - 1))
        changes.update({"status": "queued", "run_at": datetime.utcnow() + timedelta(seconds=delay)})
    get_db().jobs.update_one({"id": job["id"]}, {"$set": changes})
    return "dead" if dead else "queued"


def counts() -> dict:
    out = {}
    for status in ("queued", "running", "done", "dead"):
        out[status] = get_db().jobs.count_documents({"status": status})
    return out
