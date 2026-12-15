"""One-time upgrades of data made by earlier versions. Run at startup; safe to run again.

  1. Each old "partner" account becomes its own vendor organisation, with that account as its
     vendor admin and an active engagement with the brand that created it. (One vendor per account:
     merging same-named companies across brands would be a guess. Godmode can tidy later.)
  2. Each old print job gets the vendor of its partner, and the lifecycle status "accepted"
     ("ready" before), marked `legacy` so label accounting is not demanded of work that was never
     tracked that way.
  3. Codes still holding a plain seed get an encrypted seed, a QR token and a status.

Several server instances may start at once, so the whole run holds a short-lived lock.
"""
import logging
from datetime import datetime, timedelta

from pymongo.errors import DuplicateKeyError

import audit
import codes
from database import get_db, get_next_id

logger = logging.getLogger(__name__)
LOCK_MINUTES = 10


def _acquire() -> bool:
    coll = get_db().migrations
    now = datetime.utcnow()
    try:
        coll.insert_one({"_id": "lock", "at": now})
        return True
    except DuplicateKeyError:
        held = coll.find_one({"_id": "lock"}) or {}
        if held.get("at") and held["at"] < now - timedelta(minutes=LOCK_MINUTES):
            coll.delete_one({"_id": "lock", "at": held["at"]})   # a crashed run's lock: take it over
            return _acquire()
        return False


def _release() -> None:
    get_db().migrations.delete_one({"_id": "lock"})


def _ensure_engagement(brand_id, vendor_id, who: str) -> bool:
    db = get_db()
    if brand_id is None or vendor_id is None:
        return False
    if db.engagements.find_one({"brand_id": brand_id, "vendor_id": vendor_id}):
        return False
    db.engagements.insert_one({"id": get_next_id("engagements"), "brand_id": brand_id, "vendor_id": vendor_id,
                               "status": "active", "created_at": datetime.utcnow(), "created_by": who})
    return True


def partners_to_vendors() -> dict:
    db = get_db()
    made = 0
    for account in list(db.accounts.find({"role": "partner"}, {"_id": 0})):
        vendor = {"id": get_next_id("vendors"), "name": account.get("company") or account.get("name") or account["username"],
                  "status": "active", "created_at": datetime.utcnow(), "migrated_from_account": account["id"]}
        db.vendors.insert_one(dict(vendor))
        db.accounts.update_one({"id": account["id"]}, {"$set": {"role": "vendor_admin", "vendor_id": vendor["id"],
                                                                 "brand_id": None, "permissions": []}})
        _ensure_engagement(account.get("brand_id"), vendor["id"], "migration")
        db.sessions.delete_many({"account_id": account["id"]})   # sign in again as a vendor admin
        made += 1
    return {"vendors_created": made}


def legacy_jobs() -> dict:
    db = get_db()
    changed = 0
    for job in list(db.print_jobs.find({"vendor_id": {"$exists": False}}, {"_id": 0})):
        partner = db.accounts.find_one({"id": job.get("partner_account_id")}, {"_id": 0}) if job.get("partner_account_id") else None
        vendor_id = partner.get("vendor_id") if partner else None
        vendor = db.vendors.find_one({"id": vendor_id}, {"_id": 0, "name": 1}) if vendor_id else None
        changes = {"vendor_id": vendor_id, "vendor_name": vendor["name"] if vendor else job.get("partner_name"),
                   "press_id": None, "press_name": None, "legacy": True, "declarations": job.get("declarations", []),
                   "status": "accepted" if vendor_id else "draft"}
        db.print_jobs.update_one({"id": job["id"]}, {"$set": changes, "$unset": {"partner_account_id": "", "partner_name": ""}})
        if vendor_id:
            _ensure_engagement(job["brand_id"], vendor_id, "migration")
        db.patterns.update_many({"print_job_id": job["id"], "vendor_id": {"$exists": False}}, {"$set": {"vendor_id": vendor_id}})
        changed += 1
    return {"jobs_updated": changed}


def run() -> dict:
    """Run every upgrade. Returns what each did; {} when another instance holds the lock."""
    if not _acquire():
        return {}
    try:
        summary = {**partners_to_vendors(), **legacy_jobs(), "codes": codes.backfill()}
        if summary["vendors_created"] or summary["jobs_updated"] or summary["codes"]["converted"]:
            audit.record(None, "migration.run", "startup", after=summary, actor={"username": "migration"})
            logger.info("migration: %s", summary)
        return summary
    finally:
        _release()
