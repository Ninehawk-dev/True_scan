"""What one label's scans, taken together, say about copies of it, and what then happens to the label.

A single scan judges one photo. A copy that scans well, or a label copied many times, shows only
across scans: the same label answered Registered on one pack and Copy suspected on others, copies
of it turning up again and again, or the same label checked in two places too far apart to be one
pack. When one of those rules fires after a scan, the label is set to FLAGGED:

  - it stays active: a shopper holding the original still gets "Registered", with a warning that
    other scans of this label looked like copies, and no offer;
  - the brand sees it under Alerts, and can Block it (shoppers are then told it was withdrawn) or
    Clear the flag (scans before that moment no longer count towards a new flag).

One copy-suspected answer on a label that also registers does not flag it: a single wrong answer, or
one photocopy, marked a good label and warned every later buyer of the original. The brand alone is
told of it, under Alerts (one_copy_answer); the second one flags the label.

Only answers count here, never retakes, and only reasons that point at the label (scan_decision
LABEL_REASONS), so a shopper's dark or shaky photos never flag a label. All limits are below.
"""
import math
from datetime import datetime, timedelta
from typing import Optional

import audit
import codes
import scan_decision
import scan_result
from database import get_db

# This many copy-suspected answers, ever, flag a label that has also been answered Registered.
COPIES_BESIDE_ORIGINAL = 2
# This many copy-suspected answers for one label within COPIES_HOURS flags it.
COPIES_IN_WINDOW = 3
COPIES_HOURS = 24
# Two located scans further apart than GEO_KM within GEO_HOURS cannot be one pack.
GEO_KM, GEO_HOURS = 100, 6

# A label is flagged only from these statuses: never one that is pending, withdrawn or blocked.
FLAGGABLE = (codes.PRINTED_OK, codes.IN_MARKET, codes.LEGACY_ACTIVE)

_SYSTEM = {"username": "scan history", "role": "system"}


def km(a: dict, b: dict) -> float:
    """Great-circle distance between two stored scan locations."""
    lat1, lng1, lat2, lng2 = map(math.radians, (a["lat"], a["lng"], b["lat"], b["lng"]))
    h = math.sin((lat2 - lat1) / 2) ** 2 + math.cos(lat1) * math.cos(lat2) * math.sin((lng2 - lng1) / 2) ** 2
    return 6371.0 * 2 * math.asin(math.sqrt(h))


def _copy_suspected(scan: dict) -> bool:
    return scan.get("state") == scan_result.NOT_CONFIRMED and scan.get("reason") in scan_decision.LABEL_REASONS


def reasons_for(pattern_id: int, since: Optional[datetime] = None) -> list[str]:
    """Why this label's answered scans (after `since`, when given) point at copies; empty when they don't."""
    query: dict = {"pattern_id": pattern_id, "retake_requested": {"$ne": True}}
    if since is not None:
        query["created_at"] = {"$gt": since}
    scans = sorted(get_db().verifications.find(query, {"_id": 0, "state": 1, "reason": 1, "location": 1,
                                                       "created_at": 1}),
                   key=lambda s: s["created_at"])
    reasons = []

    copies = [s for s in scans if _copy_suspected(s)]
    if len(copies) >= COPIES_BESIDE_ORIGINAL and any(s.get("state") == scan_result.REGISTERED for s in scans):
        reasons.append(f"Copy suspected on {len(copies)} scans and Registered on another")

    most, start = 0, 0
    for end, scan in enumerate(copies):
        while scan["created_at"] - copies[start]["created_at"] > timedelta(hours=COPIES_HOURS):
            start += 1
        most = max(most, end - start + 1)
    if most >= COPIES_IN_WINDOW:
        reasons.append(f"{most} copy-suspected scans within {COPIES_HOURS} h")

    located = [s for s in scans if s.get("location")]
    for a, b in zip(located, located[1:]):
        hours = (b["created_at"] - a["created_at"]).total_seconds() / 3600
        distance = km(a["location"], b["location"])
        if distance > GEO_KM and hours <= GEO_HOURS:
            reasons.append(f"Scanned {round(distance):,} km apart within {GEO_HOURS} h")
            break
    return reasons


def check(pattern_id: int) -> Optional[str]:
    """Run the rules for one label after a scan of it, flag it when one fires, and return the label's
    status as it now stands (None when there is no such label)."""
    db = get_db()
    label = db.patterns.find_one({"id": pattern_id}, {"_id": 0, "id": 1, "status": 1, "brand_id": 1,
                                                       "flag_cleared_at": 1})
    if not label:
        return None
    stored = label.get("status")
    status = stored or codes.LEGACY_ACTIVE           # older codes without a status count as active
    if status not in FLAGGABLE:
        return status
    reasons = reasons_for(pattern_id, label.get("flag_cleared_at"))
    if not reasons:
        return status
    changed = db.patterns.update_one(
        {"id": pattern_id, "status": stored},
        {"$set": {"status": codes.FLAGGED, "flagged_at": datetime.utcnow(), "flag_reasons": reasons,
                  "status_before_flag": status}})
    if changed.modified_count:
        audit.record(None, "label.flag", f"brand:{label.get('brand_id')}/pattern:{pattern_id}", before={"status": status},
                     after={"status": codes.FLAGGED, "reasons": reasons},
                     actor={**_SYSTEM, "brand_id": label.get("brand_id")})
        return codes.FLAGGED
    # Another scan changed the label at the same moment: report what it is now.
    now = db.patterns.find_one({"id": pattern_id}, {"_id": 0, "status": 1}) or {}
    return now.get("status") or codes.LEGACY_ACTIVE


# ── What the brand can do about a flagged label ──────────────────────────────

class LabelActionError(Exception):
    """The action does not fit the label's current status."""


def block(label: dict) -> dict:
    """Withdraw a label: every later scan of it is answered "withdrawn"."""
    status = label.get("status") or codes.LEGACY_ACTIVE
    if status not in FLAGGABLE + (codes.FLAGGED,):
        raise LabelActionError("Only a label that is in use or flagged can be blocked.")
    return {"$set": {"status": codes.BLOCKED, "blocked_at": datetime.utcnow(), "status_before_block": status}}


def unblock(label: dict) -> dict:
    """Undo a block made here: the label returns to the status it had."""
    if label.get("status") != codes.BLOCKED or not label.get("status_before_block"):
        raise LabelActionError("This label wasn't blocked from the dashboard, so it can't be unblocked here.")
    return {"$set": {"status": label["status_before_block"]}, "$unset": {"blocked_at": "", "status_before_block": ""}}


def clear_flag(label: dict) -> dict:
    """The brand has looked and is satisfied: scans so far no longer count towards a flag."""
    if label.get("status") != codes.FLAGGED:
        raise LabelActionError("This label isn't flagged.")
    return {"$set": {"status": label.get("status_before_flag") or codes.IN_MARKET, "flag_cleared_at": datetime.utcnow()},
            "$unset": {"flag_reasons": "", "flagged_at": "", "status_before_flag": ""}}


ACTIONS = {"block": block, "unblock": unblock, "clear_flag": clear_flag}
