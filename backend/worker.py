"""Background worker: runs the queued jobs from jobqueue.py.

Start it next to the web server with:  python worker.py
(On Render it is a separate background-worker service built from the same image.)

Handlers register with @handler("some.type"). A handler receives the job's payload and returns a
small dict (stored as the result) or nothing. Raising an exception marks the attempt failed; the
queue retries it later and parks it as "dead" after too many tries.
"""
import logging
import os
import socket
import time
from datetime import datetime, timedelta
from typing import Callable, Optional

import config
import jobqueue
from database import init_db

logger = logging.getLogger("worker")

HANDLERS: dict[str, Callable[[dict], Optional[dict]]] = {}


def handler(job_type: str):
    def register(fn):
        HANDLERS[job_type] = fn
        return fn
    return register


@handler("audit.anchor")
def _audit_anchor(payload: dict) -> dict:
    import audit
    return audit.export_anchor() or {}


@handler("codes.close_job")
def _close_job(payload: dict) -> dict:
    # Imported here: it pulls in the print-job module, which the worker only needs for this job.
    from api import print_api
    return print_api.close_job_now(payload["job_id"], payload.get("by"))


LOCATION_KEEP_DAYS = 365   # the shopper app tells people a scan's location is kept for 12 months


def clear_old_locations(now: Optional[datetime] = None) -> int:
    """Remove the GPS position from scans older than the promised 12 months. The scan itself (verdict,
    label, time) stays; only where it happened is dropped. Returns how many scans were cleared."""
    from database import get_db
    cutoff = (now or datetime.utcnow()) - timedelta(days=LOCATION_KEEP_DAYS)
    result = get_db().verifications.update_many(
        {"created_at": {"$lt": cutoff}, "location": {"$ne": None}},
        {"$set": {"location": None, "location_status": "expired"}},
    )
    return result.modified_count


@handler("scans.clear_old_locations")
def _clear_old_locations(payload: dict) -> dict:
    return {"cleared": clear_old_locations()}


@handler("scans.clear_old_attempts")
def _clear_old_attempts(payload: dict) -> dict:
    # Each photo of a scan is kept as numbers for scan_attempts.KEEP_DAYS, then removed.
    import scan_attempts
    return {"removed": scan_attempts.clear_old()}


def schedule_recurring(now: Optional[datetime] = None) -> None:
    """Queue the jobs that repeat. The idempotency key names the hour (or the day), so asking again
    within it (from this worker or another) queues nothing new."""
    now = now or datetime.utcnow()
    jobqueue.enqueue("audit.anchor", idempotency_key=f"audit.anchor:{now:%Y%m%d%H}")
    jobqueue.enqueue("scans.clear_old_locations", idempotency_key=f"scans.clear_old_locations:{now:%Y%m%d}")
    jobqueue.enqueue("scans.clear_old_attempts", idempotency_key=f"scans.clear_old_attempts:{now:%Y%m%d}")


def run_once(worker_id: str) -> bool:
    """Run one due job. Returns False when there was nothing to do."""
    job = jobqueue.claim(worker_id, types=list(HANDLERS))
    if job is None:
        return False
    if job["attempts"] > job.get("max_attempts", 5):
        jobqueue.fail({**job, "attempts": job["max_attempts"]}, "gave up after repeated lease timeouts")
        return True
    try:
        result = HANDLERS[job["type"]](job.get("payload") or {})
        jobqueue.complete(job["id"], result if isinstance(result, dict) else None)
        logger.info("job %s (%s) done", job["id"], job["type"])
    except Exception as exc:   # a failing job must never stop the worker
        status = jobqueue.fail(job, f"{type(exc).__name__}: {exc}")
        logger.exception("job %s (%s) failed, now %s", job["id"], job["type"], status)
    return True


def main() -> None:
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s %(message)s")
    for warning in config.validate():
        logger.warning(warning)
    init_db()
    worker_id = f"{socket.gethostname()}:{os.getpid()}"
    logger.info("worker %s started with handlers %s", worker_id, sorted(HANDLERS))
    last_schedule = 0.0
    while True:
        if time.monotonic() - last_schedule > 300:
            schedule_recurring()
            last_schedule = time.monotonic()
        if not run_once(worker_id):
            time.sleep(2)


if __name__ == "__main__":
    main()
