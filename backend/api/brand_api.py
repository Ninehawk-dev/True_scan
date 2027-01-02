"""Brand dashboard API, plus the public offer hooks the shopper webapp uses.

Every /api/brand/* route resolves which brand it acts on through brand_scope():
brand accounts act on their own brand; Godmode names one with ?brand_id=.
Brand members only reach the areas their permissions allow.
"""
from collections import defaultdict
from datetime import date, datetime, timedelta
from typing import Any, Callable, Literal, Optional
from zoneinfo import ZoneInfo

from fastapi import APIRouter, Body, HTTPException, Query, Request
from pydantic import BaseModel, ConfigDict, Field, ValidationError, model_validator

import activity
import audit
import codes
import config
import scan_decision
import scan_history
from auth import PERMISSIONS, create_account, current_account, hash_password
from database import get_db, get_next_id

router = APIRouter()


# ── Access ────────────────────────────────────────────────────────────────

def brand_scope(request: Request, permission: Optional[str] = None, brand_id: Optional[int] = None) -> int:
    """The brand this request may act on, or an HTTP error explaining why not."""
    account = current_account(request)
    if account is None:
        raise HTTPException(401, "Sign in required")
    role = account["role"]
    if role == "godmode":
        if brand_id is None:
            raise HTTPException(400, "Choose a brand with ?brand_id=")
        if not get_db().brands.find_one({"id": brand_id}):
            raise HTTPException(404, "Brand not found")
        return brand_id
    if role in ("brand_admin", "brand_member"):
        if brand_id is not None and brand_id != account.get("brand_id"):
            raise HTTPException(403, "That brand isn't yours")
        if role == "brand_member" and permission and permission not in account.get("permissions", []):
            raise HTTPException(403, "Your brand admin hasn't given you access to this")
        return account["brand_id"]
    raise HTTPException(403, "Printing vendors can't open this")


def require_brand_admin(request: Request, brand_id: Optional[int] = None) -> int:
    account = current_account(request)
    if account is None:
        raise HTTPException(401, "Sign in required")
    if account["role"] not in ("godmode", "brand_admin"):
        raise HTTPException(403, "Only a brand admin can do this")
    return brand_scope(request, None, brand_id)


# ── Helpers ───────────────────────────────────────────────────────────────

def _iso(value: Any) -> Any:
    return value.isoformat() if hasattr(value, "isoformat") else value


def _brand_patterns(brand_id: int) -> dict[int, dict]:
    return {p["id"]: p for p in get_db().patterns.find({"brand_id": brand_id}, {"_id": 0})}


def _brand_scans(brand_id: int) -> list[dict]:
    return list(get_db().verifications.find({"brand_id": brand_id}, {"_id": 0}))


def _product_name(pattern: Optional[dict]) -> str:
    return ((pattern or {}).get("product") or {}).get("name") or "No product details"


def _genuine(scan: dict) -> bool:
    return scan.get("verdict") == "AUTHENTIC"


def _looks_copied(scan: dict) -> bool:
    """The shopper was told "Copy suspected": the label itself read like a copy, not the photo of it."""
    return not _genuine(scan) and scan.get("reason") in scan_decision.LABEL_REASONS


_km = scan_history.km


# ── Scan location ─────────────────────────────────────────────────────────

def clean_location(lat: Optional[float], lng: Optional[float], accuracy_m: Optional[float],
                   status: str) -> tuple[Optional[dict], str]:
    """A scan's GPS position as stored, and its status: shared, declined, unavailable, timeout or unknown.
    `timeout` means the shopper's phone did not give a position in time; it is kept apart from `declined`
    (the shopper said no) so a brand can tell a refusal from a phone with a weak signal."""
    if lat is not None and lng is not None and -90 <= lat <= 90 and -180 <= lng <= 180 and not (lat == 0 and lng == 0):
        accuracy = round(accuracy_m) if accuracy_m is not None and 0 <= accuracy_m <= 100_000 else None
        return {"lat": round(lat, 6), "lng": round(lng, 6), "accuracy_m": accuracy}, "shared"
    return None, status if status in ("declined", "unavailable", "timeout") else "unknown"


# ── Copied-label alerts ───────────────────────────────────────────────────

FAILED_SCANS_24H = 3       # this many "could not verify" scans within 24 h flags a label
GEO_KM, GEO_HOURS = scan_history.GEO_KM, scan_history.GEO_HOURS  # or two located scans this far apart within this time

ALERT_STATUSES = ("new", "investigating", "closed")
# Answers that are no mismatch: the photo was too poor to judge, or the label is out of use and the shopper was told so.
_SAYS_NOTHING_OF_THE_LABEL = (*scan_decision.PHOTO_REASONS, scan_decision.NO_CLEAR_PHOTO, scan_decision.WITHDRAWN)


def _label_status(pattern: dict) -> str:
    """Where a label stands for shoppers, as the dashboard shows it. The same split as scan_result.registration."""
    status = pattern.get("status")
    if status == codes.FLAGGED:
        return "flagged"
    if status == codes.BLOCKED:
        return "blocked"
    if status in codes.DEACTIVATED:
        return "withdrawn"
    if status in codes.PENDING:
        return "not_active"
    return "active"


def _recalled(brand_id: int, labels) -> set[int]:
    """Which of these labels a live recall covers: whoever scans one reads the recall notice, not the normal answer."""
    from api.recall_api import _covers                     # recall_api needs this module, so not at the top
    live = [r["scope"] for r in get_db().recalls.find({"brand_id": brand_id, "status": "active"}, {"_id": 0, "scope": 1})]
    return {p["id"] for p in labels if any(_covers(scope, p) for scope in live)} if live else set()


def _one_copy_answer(pattern: dict, scans: list[dict]) -> bool:
    """Whether a label in use was answered Registered, and Copy suspected exactly once, since its flag was last
    cleared. Too little to warn shoppers (scan_history flags it at the second one), but the brand should know."""
    since = pattern.get("flag_cleared_at")
    counted = [s for s in scans if since is None or s["created_at"] > since]
    return (_label_status(pattern) == "active" and any(_genuine(s) for s in counted)
            and sum(_looks_copied(s) for s in counted) == 1)


def _about_the_label(scan: dict) -> bool:
    """A failed scan that says something about the label, and not about a dark or shaky photo of it.
    Scans from before reasons were recorded have none, and count."""
    return not scan.get("retake_requested") and (
        scan.get("reason") is None or scan["reason"] in scan_decision.LABEL_REASONS)


def _came_back(note: dict, pattern: dict, failed: list[dict]) -> bool:
    """Whether something happened since the brand closed this alert: the label failed again, or got a new
    flag. A label that is out of use stays closed, because whoever scans it is already told so."""
    since = note.get("updated_at")
    if note.get("status") != "closed" or since is None or _label_status(pattern) not in ("active", "flagged"):
        return False
    flagged_at = pattern.get("flagged_at")
    return bool(flagged_at and flagged_at > since) or any(
        s["created_at"] > since and _about_the_label(s) for s in failed)


def compute_alerts(brand_id: int) -> list[dict]:
    db = get_db()
    patterns = _brand_patterns(brand_id)
    by_pattern: dict[int, list[dict]] = defaultdict(list)
    for scan in _brand_scans(brand_id):
        if scan.get("pattern_id") in patterns:
            by_pattern[scan["pattern_id"]].append(scan)
    notes = {s["pattern_id"]: s for s in db.alert_statuses.find({"brand_id": brand_id}, {"_id": 0})}
    recalled = _recalled(brand_id, [patterns[pid] for pid in by_pattern])

    alerts = []
    for pid, scans in by_pattern.items():
        scans.sort(key=lambda s: s["created_at"])
        reasons, severity = [], None

        pattern = patterns[pid]
        # Scans refused because the brand blocked the label say nothing new about it. A label switched off at the
        # printer is another matter: somebody is scanning one that should never have left.
        switched_off = _label_status(pattern) == "withdrawn"
        refused = [s for s in scans if switched_off and s.get("reason") == scan_decision.WITHDRAWN]
        # A dark or shaky photo matched nothing because nothing could be seen: three of them are no alarm.
        mismatched = [s for s in scans if not _genuine(s) and s.get("reason") not in _SAYS_NOTHING_OF_THE_LABEL]
        failed = [s for s in scans if not _genuine(s)
                  and (switched_off or s.get("reason") != scan_decision.WITHDRAWN)]
        if refused:
            # The first one already says it: the brand heard nothing until the third scan in a day.
            reasons.append("Scanned although it is switched off" + (f", {len(refused)} times" if len(refused) > 1 else ""))
            severity = "high"
        most, start = 0, 0
        for end, scan in enumerate(mismatched):
            while scan["created_at"] - mismatched[start]["created_at"] > timedelta(hours=24):
                start += 1
            most = max(most, end - start + 1)
        if most >= FAILED_SCANS_24H:
            reasons.append(f"{most} scans did not match within 24 h")
            severity = "high"
        if _one_copy_answer(pattern, scans):
            reasons.append("Copy suspected on one scan, Registered on another")
            severity = severity or "medium"

        located = [s for s in scans if s.get("location")]
        spread = max((_km(a["location"], b["location"]) for i, a in enumerate(located) for b in located[i + 1:]), default=None)
        fastest = None
        for a, b in zip(located, located[1:]):
            km = _km(a["location"], b["location"])
            hours = (b["created_at"] - a["created_at"]).total_seconds() / 3600
            if km > GEO_KM and hours <= GEO_HOURS and (fastest is None or km > fastest[0]):
                fastest = (km, hours)
        if fastest:
            minutes = round(fastest[1] * 60)
            gap = f"{minutes} min" if minutes < 60 else f"{fastest[1]:.1f} h"
            reasons.append(f"Scanned {round(fastest[0]):,} km apart within {gap}")
            severity = severity or "medium"

        only_blocked = False
        # A label scan history flagged (or that was blocked from here) stays listed, so it can be acted on.
        for why in pattern.get("flag_reasons") or []:
            # Its "Scanned 400 km apart" and the one above are the same fact: say it once.
            if why not in reasons and not (fastest and why.startswith("Scanned ")):
                reasons.append(why)
        if pattern.get("status") == codes.FLAGGED or pattern.get("status_before_block"):
            severity = "high"
            if not reasons:
                only_blocked = bool(pattern.get("status_before_block"))
                reasons.append("Blocked from the dashboard" if only_blocked else "Flagged by scan history")

        if reasons:
            note = notes.get(pid) or {}
            back = _came_back(note, pattern, failed)
            alerts.append({
                "pattern_id": pid, "serial": pattern.get("serial_number"), "product": _product_name(pattern),
                "batch_no": (pattern.get("product") or {}).get("batch_no"),
                "scans": len(scans), "failed": len(failed),
                "spread_km": round(spread) if spread is not None else None,
                "first_seen": _iso(scans[0]["created_at"]), "last_seen": _iso(scans[-1]["created_at"]),
                "severity": severity, "reasons": reasons,
                # Nothing is left to look at when the brand blocked it by hand and nothing else happened.
                "status": "new" if back else note.get("status", "closed" if only_blocked else "new"),
                # When the brand closed it, if it has come back since.
                "closed_before": _iso(note["updated_at"]) if back else None,
                "label_status": _label_status(pattern), "recalled": pid in recalled,
            })
    # The serious ones first, and the latest first among those.
    alerts.sort(key=lambda a: a["last_seen"], reverse=True)
    alerts.sort(key=lambda a: a["severity"] != "high")
    return alerts


class StatusBody(BaseModel):
    status: Literal["new", "investigating", "closed"]


@router.get("/api/brand/alerts")
def list_alerts(request: Request, brand_id: Optional[int] = Query(None)):
    return compute_alerts(brand_scope(request, "scans", brand_id))


@router.patch("/api/brand/alerts/{pattern_id}")
def set_alert_status(pattern_id: int, body: StatusBody, request: Request, brand_id: Optional[int] = Query(None)):
    scope = brand_scope(request, "scans", brand_id)
    db = get_db()
    if not db.patterns.find_one({"id": pattern_id, "brand_id": scope}):
        raise HTTPException(404, "Label not found")
    one = {"brand_id": scope, "pattern_id": pattern_id}
    before = (db.alert_statuses.find_one(one, {"_id": 0}) or {}).get("status", "new")
    db.alert_statuses.update_one(one, {"$set": {"status": body.status, "updated_at": datetime.utcnow()}}, upsert=True)
    audit.record(request, "alert.status", f"brand:{scope}/pattern:{pattern_id}", before={"status": before}, after={"status": body.status})
    return {"pattern_id": pattern_id, "status": body.status}


class LabelActionBody(BaseModel):
    action: Literal["block", "unblock", "clear_flag"]


@router.post("/api/brand/labels/{pattern_id}/action")
def label_action(pattern_id: int, body: LabelActionBody, request: Request, brand_id: Optional[int] = Query(None)):
    """Block a label (shoppers are told it was withdrawn), undo that, or clear a scan-history flag.
    It changes what every shopper is told, so it is for brand admins, after a fresh sign-in check."""
    import mfa
    scope = require_brand_admin(request, brand_id)
    mfa.require_step_up(request)
    db = get_db()
    label = db.patterns.find_one({"id": pattern_id, "brand_id": scope}, {"_id": 0})
    if not label:
        raise HTTPException(404, "Label not found")
    try:
        change = scan_history.ACTIONS[body.action](label)
    except scan_history.LabelActionError as exc:
        raise HTTPException(409, str(exc)) from exc
    # Only if nobody changed the label meanwhile (a scan can flag it at any moment).
    done = db.patterns.update_one({"id": pattern_id, "status": label.get("status")}, change)
    if not done.modified_count:
        raise HTTPException(409, "The label changed while you were looking. Reload and try again.")
    after = db.patterns.find_one({"id": pattern_id}, {"_id": 0})
    audit.record(request, f"label.{body.action}", f"brand:{scope}/pattern:{pattern_id}",
                 before={"status": label.get("status")}, after={"status": after.get("status")})
    return {"pattern_id": pattern_id, "label_status": _label_status(after)}


# ── Overview ──────────────────────────────────────────────────────────────

@router.get("/api/brand/overview")
def overview(request: Request, brand_id: Optional[int] = Query(None), days: int = Query(30, ge=1, le=365),
             tz_offset_minutes: int = Query(0, ge=-720, le=840)):
    scope = brand_scope(request, "scans", brand_id)
    db = get_db()
    offset = timedelta(minutes=tz_offset_minutes)
    today = (datetime.utcnow() + offset).date()
    # Whole days on the viewer's own calendar, today included: the tiles, the chart and the list of scans
    # opened from them then all count the same scans.
    since = today - timedelta(days=days - 1)
    patterns = _brand_patterns(scope)
    scans = [s for s in _brand_scans(scope) if (s["created_at"] + offset).date() >= since]

    buckets = {(today - timedelta(days=i)).isoformat(): {"genuine": 0, "not_verified": 0} for i in range(days)}
    for scan in scans:
        day = (scan["created_at"] + offset).date().isoformat()
        if day in buckets:
            buckets[day]["genuine" if _genuine(scan) else "not_verified"] += 1

    reports = list(db.reports.find({"brand_id": scope}, {"_id": 0}))
    warranties = list(db.warranties.find({"pattern_id": {"$in": list(patterns)}}, {"_id": 0})) if patterns else []
    located = sorted((s for s in scans if s.get("location")), key=lambda s: s["created_at"], reverse=True)[:300]
    brand = db.brands.find_one({"id": scope}, {"_id": 0}) or {}
    # Still to be looked at. A blocked label is dealt with: shoppers are told it was withdrawn.
    waiting = [a for a in compute_alerts(scope) if a["status"] != "closed" and a["label_status"] in ("active", "flagged")]

    return {
        "brand": {"id": scope, "name": brand.get("name"), "sample": bool(brand.get("sample"))},
        "days": days,
        "kpis": {
            "scans": len(scans),
            "genuine": sum(_genuine(s) for s in scans),
            "not_verified": sum(not _genuine(s) for s in scans),
            # The three kinds of "not matched". Each scan is in one of them, so they add up to not_verified.
            "copy_suspected": sum(_looks_copied(s) for s in scans),
            "suspicious": sum(not _genuine(s) and not _looks_copied(s) and s.get("verdict") != "COUNTERFEIT" for s in scans),
            "counterfeit": sum(s.get("verdict") == "COUNTERFEIT" and not _looks_copied(s) for s in scans),
            "labels_scanned": len({s.get("pattern_id") for s in scans if s.get("pattern_id") is not None}),
            "scans_without_location": sum(not s.get("location") for s in scans),
            "open_reports": sum(r.get("status", "new") != "closed" for r in reports),
            "new_warranties": sum((w["created_at"] + offset).date() >= since for w in warranties),
        },
        "series": [{"date": day, **counts} for day, counts in sorted(buckets.items())],
        "points": [{"lat": s["location"]["lat"], "lng": s["location"]["lng"], "accuracy_m": s["location"].get("accuracy_m"),
                    "genuine": _genuine(s), "serial": patterns.get(s.get("pattern_id"), {}).get("serial_number"),
                    "created_at": _iso(s["created_at"])} for s in located],
        "attention": waiting[:5],
        "attention_total": len(waiting),
    }


# ── Scans ─────────────────────────────────────────────────────────────────

def _scan_row(scan: dict, patterns: dict[int, dict]) -> dict:
    pattern = patterns.get(scan.get("pattern_id"))
    return {
        "id": scan["id"], "created_at": _iso(scan["created_at"]), "pattern_id": scan.get("pattern_id"),
        "serial": (pattern or {}).get("serial_number"), "product": _product_name(pattern) if pattern else None,
        "batch_no": ((pattern or {}).get("product") or {}).get("batch_no"),
        "verdict": scan.get("verdict"), "confidence": scan.get("confidence"),
        "location": scan.get("location"), "location_status": scan.get("location_status", "unknown"),
        # Why a scan wasn't confirmed (scan_decision reason code), and on which photo of the scan it
        # was decided. Both are absent on scans taken before reasons were recorded.
        "reason": scan.get("reason"), "session_try": scan.get("session_try"),
    }


# The result filter: everything that matched, everything that didn't, or one of the three kinds of "didn't",
# split as on the overview.
_RESULTS: dict[str, Callable[[dict], bool]] = {
    "all": lambda s: True,
    "genuine": _genuine,
    "not_verified": lambda s: not _genuine(s),
    "copy_suspected": _looks_copied,
    "not_confirmed": lambda s: not _genuine(s) and not _looks_copied(s) and s.get("verdict") != "COUNTERFEIT",
    "not_registered": lambda s: s.get("verdict") == "COUNTERFEIT" and not _looks_copied(s),
}


@router.get("/api/brand/scans")
def list_scans(request: Request, brand_id: Optional[int] = Query(None),
               result: Literal["all", "genuine", "not_verified", "copy_suspected", "not_confirmed", "not_registered"] = Query("all"),
               location: Literal["any", "shared", "not_shared"] = Query("any"),
               since: Optional[date] = Query(None), until: Optional[date] = Query(None),
               tz_offset_minutes: int = Query(0, ge=-720, le=840),
               q: str = Query("", max_length=100), limit: int = Query(50, ge=1, le=500), offset: int = Query(0, ge=0)):
    """Newest first. `since` and `until` are days on the viewer's own calendar, both included; `q` looks in
    the label's number, its product and its batch."""
    scope = brand_scope(request, "scans", brand_id)
    patterns = _brand_patterns(scope)
    shift = timedelta(minutes=tz_offset_minutes)
    scans = [s for s in _brand_scans(scope)
             if (since is None or (s["created_at"] + shift).date() >= since)
             and (until is None or (s["created_at"] + shift).date() <= until)]
    rows = [_scan_row(s, patterns) for s in sorted(scans, key=lambda s: s["created_at"], reverse=True)]
    rows = [r for r in rows if _RESULTS[result](r)]
    if location != "any":
        rows = [r for r in rows if bool(r["location"]) == (location == "shared")]
    if q.strip():
        needle = q.strip().lower()
        rows = [r for r in rows if any(needle in (r[k] or "").lower() for k in ("serial", "product", "batch_no"))]
    return {"total": len(rows), "scans": rows[offset:offset + limit]}


@router.get("/api/brand/qr-checks")
def list_qr_checks(request: Request, brand_id: Optional[int] = Query(None),
                   limit: int = Query(20, ge=1, le=200), offset: int = Query(0, ge=0)):
    """People who opened the printed QR address. Kept apart from the camera scans above: a QR look is not a
    pattern verdict, so it never counts as genuine or not verified."""
    scope = brand_scope(request, "scans", brand_id)
    db = get_db()
    patterns = _brand_patterns(scope)
    checks = sorted(db.qr_scans.find({"brand_id": scope}, {"_id": 0}), key=lambda c: (c["created_at"], c["id"]), reverse=True)
    return {"total": len(checks), "checks": [{
        "id": c["id"], "created_at": _iso(c["created_at"]), "state": c.get("state", "registered"),
        "serial": (patterns.get(c.get("pattern_id")) or {}).get("serial_number"),
        "product": _product_name(patterns.get(c.get("pattern_id"))) if c.get("pattern_id") in patterns else None,
        "location": c.get("location"), "location_status": c.get("location_status", "unknown"),
    } for c in checks[offset:offset + limit]]}


@router.get("/api/brand/scans/{vid}")
def scan_detail(vid: int, request: Request, brand_id: Optional[int] = Query(None)):
    scope = brand_scope(request, "scans", brand_id)
    scan = get_db().verifications.find_one({"id": vid, "brand_id": scope}, {"_id": 0})
    if not scan:
        raise HTTPException(404, "Scan not found")
    patterns = _brand_patterns(scope)
    row = _scan_row(scan, patterns)
    label = patterns.get(scan.get("pattern_id"))
    cells = (scan.get("matrix") or {}).get("cells")
    row.update({
        # How the label stands for shoppers now, so it can be blocked or cleared from the scan itself.
        "label_status": _label_status(label) if label else None,
        "recalled": bool(label and _recalled(scope, [label])),
        # Which cells of the two colour grids were misread (cdp_engine._matrix_front): 192 characters,
        # top grid first. Absent on classic labels, older scans and grids that did not decode.
        "cells": cells if isinstance(cells, str) and len(cells) == 192 else None,
        "scores": {k: scan.get(f"score_{k}") for k in ("moire", "color", "correlation", "gradient")},
        "photo_url": scan.get("captured_url") if str(scan.get("captured_url", "")).startswith("https://") else None,
        "retake_requested": scan.get("retake_requested", False),
    })
    return row


# ── Shopper reports ───────────────────────────────────────────────────────

@router.get("/api/brand/reports")
def list_reports(request: Request, brand_id: Optional[int] = Query(None)):
    scope = brand_scope(request, "scans", brand_id)
    reports = sorted(get_db().reports.find({"brand_id": scope}, {"_id": 0}), key=lambda r: r["created_at"], reverse=True)
    from api.report_api import report_row     # that module needs this one first
    return [report_row(r) for r in reports]


@router.patch("/api/brand/reports/{rid}")
def set_report_status(rid: int, body: StatusBody, request: Request, brand_id: Optional[int] = Query(None)):
    scope = brand_scope(request, "scans", brand_id)
    report = get_db().reports.find_one({"id": rid, "brand_id": scope}, {"_id": 0})
    if not report:
        raise HTTPException(404, "Report not found")
    get_db().reports.update_one({"id": rid}, {"$set": {"status": body.status}})
    audit.record(request, "report.status", f"brand:{scope}/report:{rid}", before={"status": report.get("status", "new")},
                 after={"status": body.status})
    return {"id": rid, "status": body.status}


# ── Products & labels ─────────────────────────────────────────────────────

# Filled in by app.py: the label generator and file renderers live there.
_label_tools: dict[str, Callable] = {}


def register_label_tools(**tools: Callable) -> None:
    _label_tools.update(tools)


def _scan_counts(brand_id: int) -> tuple[dict, dict, dict]:
    counts, genuine, last = defaultdict(int), defaultdict(int), {}
    for scan in _brand_scans(brand_id):
        pid = scan.get("pattern_id")
        counts[pid] += 1
        genuine[pid] += _genuine(scan)
        if pid not in last or scan["created_at"] > last[pid]:
            last[pid] = scan["created_at"]
    return counts, genuine, last


@router.get("/api/brand/products")
def list_products(request: Request, brand_id: Optional[int] = Query(None)):
    scope = brand_scope(request, "labels", brand_id)
    counts, genuine, _ = _scan_counts(scope)
    groups: dict[str, dict] = {}
    for pattern in _brand_patterns(scope).values():
        name = _product_name(pattern)
        product = pattern.get("product") or {}
        group = groups.setdefault(name, {"name": name, "brand": product.get("brand"), "batches": set(), "labels": 0,
                                         "scans": 0, "genuine": 0, "expiry_date": None})
        group["labels"] += 1
        group["scans"] += counts[pattern["id"]]
        group["genuine"] += genuine[pattern["id"]]
        if product.get("batch_no"):
            group["batches"].add(product["batch_no"])
        if product.get("expiry_date") and (group["expiry_date"] is None or product["expiry_date"] > group["expiry_date"]):
            group["expiry_date"] = product["expiry_date"]
    out = []
    for group in groups.values():
        group["batches"] = sorted(group["batches"])
        group["genuine_rate"] = round(group["genuine"] / group["scans"], 3) if group["scans"] else None
        out.append(group)
    return sorted(out, key=lambda g: (-g["labels"], g["name"]))


@router.get("/api/brand/product-names")
def list_product_names(request: Request, brand_id: Optional[int] = Query(None)):
    """Names and batches only, for whoever runs the offers and the shopper screen: they choose a product
    there without being given the labels themselves."""
    scope = brand_scope(request, "offers", brand_id)
    found: dict[str, set] = defaultdict(set)
    for pattern in _brand_patterns(scope).values():
        product = pattern.get("product") or {}
        if product.get("name"):
            found[product["name"]].add(product.get("batch_no"))
    return [{"name": name, "batches": sorted(b for b in batches if b)} for name, batches in sorted(found.items())]


@router.get("/api/brand/labels")
def list_labels(request: Request, brand_id: Optional[int] = Query(None), product: str = Query("", max_length=200)):
    scope = brand_scope(request, "labels", brand_id)
    counts, _, last = _scan_counts(scope)
    labels = [p for p in _brand_patterns(scope).values() if not product or _product_name(p) == product]
    labels.sort(key=lambda p: p["created_at"], reverse=True)
    recalled = _recalled(scope, labels)
    return [{"id": p["id"], "serial": p.get("serial_number"), "product": _product_name(p),
             "batch_no": (p.get("product") or {}).get("batch_no"), "created_at": _iso(p["created_at"]),
             "label_status": _label_status(p), "recalled": p["id"] in recalled,
             "scans": counts[p["id"]], "last_scan": _iso(last.get(p["id"]))} for p in labels]


@router.post("/api/brand/labels")
def create_label(request: Request, body: dict = Body(...), brand_id: Optional[int] = Query(None)):
    scope = brand_scope(request, "labels", brand_id)
    model, create = _label_tools["pattern_model"], _label_tools["create"]
    try:
        data = model(**{k: v for k, v in body.items() if k != "brand_id"}, brand_id=scope)
    except ValidationError as exc:
        raise HTTPException(422, exc.errors(include_url=False, include_context=False))
    if data.product is None:
        raise HTTPException(422, "Product details are required for brand labels")
    serial = data.serial_number.strip()
    # Shoppers' reports and recalls find a label by its serial, so no two labels may share one (the same rule as
    # for print jobs). Written in other capitals it is still the same serial to a person.
    if codes.find_by_serial(serial, {"_id": 1}):
        raise HTTPException(409, f"Serial {serial} already exists. Choose another.")
    made = create(data)
    audit.record(request, "label.create", f"brand:{scope}/pattern:{made['id']}", after={"serials": made["serial_number"]})
    return made


_FILES = {
    "pattern-png": lambda pid, size: _label_tools["pattern_png"](pid),
    "label-png": lambda pid, size: _label_tools["label_png"](pid, 512),
    "label-pdf": lambda pid, size: _label_tools["label_pdf"](pid, size),
    "pattern-matrix-png": lambda pid, size: _label_tools["matrix_png"](pid, 512),
    "pattern-matrix-pdf": lambda pid, size: _label_tools["matrix_pdf"](pid, size),
}


@router.get("/api/brand/labels/{pid}/files/{kind}")
def label_file(pid: int, kind: str, request: Request, brand_id: Optional[int] = Query(None),
               size_mm: float = Query(7.5, gt=0, le=100)):
    scope = brand_scope(request, "labels", brand_id)
    if kind not in _FILES:
        raise HTTPException(404, "Unknown file type")
    if not get_db().patterns.find_one({"id": pid, "brand_id": scope}):
        raise HTTPException(404, "Label not found")
    file = _FILES[kind](pid, size_mm)
    # A label file is a working code: who took it is on record before it leaves, as for a print job's files.
    audit.record(request, "label.download", f"brand:{scope}/pattern:{pid}", after={"file": kind})
    return file


# ── Warranties ────────────────────────────────────────────────────────────

@router.get("/api/brand/warranties")
def list_warranties(request: Request, brand_id: Optional[int] = Query(None)):
    scope = brand_scope(request, "warranties", brand_id)
    patterns = _brand_patterns(scope)
    if not patterns:
        return []
    warranties = sorted(get_db().warranties.find({"pattern_id": {"$in": list(patterns)}}, {"_id": 0}),
                        key=lambda w: w["created_at"], reverse=True)
    return [{"id": w["id"], "name": w.get("name"), "email": w.get("email"), "purchase_date": w.get("purchase_date"),
             "created_at": _iso(w["created_at"]), "serial": patterns[w["pattern_id"]].get("serial_number"),
             "product": _product_name(patterns[w["pattern_id"]])} for w in warranties]


# ── Team ──────────────────────────────────────────────────────────────────

class TeamMemberBody(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True)

    username: str = Field(min_length=3, max_length=254, pattern=r"^[^\s]+$")
    name: Optional[str] = Field(None, max_length=120)
    company: Optional[str] = Field(None, max_length=120)
    role: Literal["brand_admin", "brand_member"]
    permissions: list[Literal["labels", "scans", "warranties", "offers"]] = Field(default_factory=list)
    password: str = Field(min_length=10, max_length=200)


class TeamMemberPatch(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True)

    name: Optional[str] = Field(None, max_length=120)
    role: Optional[Literal["brand_admin", "brand_member"]] = None
    permissions: Optional[list[Literal["labels", "scans", "warranties", "offers"]]] = None
    new_password: Optional[str] = Field(None, min_length=10, max_length=200)


def _keep_one_admin(scope: int, leaving_id: int) -> None:
    """A brand must always have an admin: refuse to remove or demote the last one."""
    if get_db().accounts.count_documents({"brand_id": scope, "role": "brand_admin", "id": {"$ne": leaving_id},
                                          "status": {"$ne": "suspended"}}) == 0:
        raise HTTPException(409, "A brand needs at least one admin. Make someone else an admin first.")


def team_row(account: dict) -> dict:
    row = {k: _iso(account.get(k)) for k in ("id", "username", "name", "company", "role", "permissions",
                                            "must_change_password", "created_at")}
    row["status"] = account.get("status", "active")
    row["mfa_enrolled"] = bool(account.get("totp_enrolled"))
    return row


@router.get("/api/brand/team")
def list_team(request: Request, brand_id: Optional[int] = Query(None)):
    scope = require_brand_admin(request, brand_id)
    accounts = sorted(get_db().accounts.find({"brand_id": scope}, {"_id": 0}), key=lambda a: a["created_at"])
    return [team_row(a) for a in accounts]


@router.post("/api/brand/team")
def add_team_member(body: TeamMemberBody, request: Request, brand_id: Optional[int] = Query(None)):
    scope = require_brand_admin(request, brand_id)
    creator = current_account(request)
    account = create_account(
        username=body.username, password=body.password, role=body.role, brand_id=scope, name=body.name,
        company=body.company, permissions=body.permissions if body.role == "brand_member" else
        (list(PERMISSIONS) if body.role == "brand_admin" else []),
        created_by=creator["id"],
    )
    audit.record(request, "team.add", f"brand:{scope}/account:{account['id']}", after={"username": account["username"], "role": account["role"]})
    return team_row(account)


@router.patch("/api/brand/team/{aid}")
def update_team_member(aid: int, body: TeamMemberPatch, request: Request, brand_id: Optional[int] = Query(None)):
    scope = require_brand_admin(request, brand_id)
    db = get_db()
    account = db.accounts.find_one({"id": aid, "brand_id": scope}, {"_id": 0})
    if not account:
        raise HTTPException(404, "Team member not found")
    me = current_account(request)
    if me["id"] == aid and body.role is not None and body.role != account["role"]:
        raise HTTPException(400, "You can't change your own role")
    if account["role"] == "brand_admin" and body.role == "brand_member":
        _keep_one_admin(scope, aid)
    changes: dict[str, Any] = {}
    if body.name is not None:
        changes["name"] = body.name
    role = body.role or account["role"]
    if body.role is not None:
        changes["role"] = body.role
    if body.permissions is not None or body.role is not None:
        changes["permissions"] = (body.permissions if body.permissions is not None else account.get("permissions", [])) \
            if role == "brand_member" else (list(PERMISSIONS) if role == "brand_admin" else [])
    if body.new_password:
        changes.update({"password_hash": hash_password(body.new_password), "must_change_password": True})
    if changes:
        db.accounts.update_one({"id": aid}, {"$set": changes})
        audit.record(request, "team.update", f"brand:{scope}/account:{aid}", before={"role": account["role"], "permissions": account.get("permissions", [])},
                     after={k: v for k, v in changes.items() if k != "password_hash"} | ({"password_reset": True} if body.new_password else {}))
        if body.new_password or body.role is not None:
            db.sessions.delete_many({"account_id": aid}) if hasattr(db.sessions, "delete_many") else \
                [db.sessions.delete_one({"token_hash": s["token_hash"]}) for s in db.sessions.find({"account_id": aid})]
    return team_row({**account, **changes})


@router.delete("/api/brand/team/{aid}")
def remove_team_member(aid: int, request: Request, brand_id: Optional[int] = Query(None)):
    scope = require_brand_admin(request, brand_id)
    if current_account(request)["id"] == aid:
        raise HTTPException(400, "You can't remove yourself")
    db = get_db()
    target = db.accounts.find_one({"id": aid, "brand_id": scope})
    if not target:
        raise HTTPException(404, "Team member not found")
    if target["role"] == "brand_admin":
        _keep_one_admin(scope, aid)
    db.accounts.delete_one({"id": aid})
    for session in db.sessions.find({"account_id": aid}):
        db.sessions.delete_one({"token_hash": session["token_hash"]})
    audit.record(request, "team.remove", f"brand:{scope}/account:{aid}", before={"username": target["username"], "role": target["role"]})
    return {"ok": True}


@router.post("/api/brand/team/{aid}/suspend")
def suspend_team_member(aid: int, request: Request, brand_id: Optional[int] = Query(None)):
    """Switch someone off without deleting them: they can't sign in, and their sessions end."""
    from api.godmode_api import guard_last_admin
    from auth import end_sessions_of
    import mfa
    scope = require_brand_admin(request, brand_id)
    mfa.require_step_up(request)
    if current_account(request)["id"] == aid:
        raise HTTPException(400, "You can't suspend yourself")
    db = get_db()
    target = db.accounts.find_one({"id": aid, "brand_id": scope}, {"_id": 0})
    if not target:
        raise HTTPException(404, "Team member not found")
    if target.get("status") == "suspended":
        return team_row(target)
    guard_last_admin(target)
    changes = {"status": "suspended", "suspended_at": datetime.utcnow()}
    db.accounts.update_one({"id": aid}, {"$set": changes})
    end_sessions_of(aid)
    audit.record(request, "team.suspend", f"brand:{scope}/account:{aid}", before={"status": "active"},
                 after={"username": target["username"], "status": "suspended"})
    return team_row({**target, **changes})


@router.post("/api/brand/team/{aid}/reactivate")
def reactivate_team_member(aid: int, request: Request, brand_id: Optional[int] = Query(None)):
    import mfa
    scope = require_brand_admin(request, brand_id)
    mfa.require_step_up(request)
    db = get_db()
    target = db.accounts.find_one({"id": aid, "brand_id": scope}, {"_id": 0})
    if not target:
        raise HTTPException(404, "Team member not found")
    db.accounts.update_one({"id": aid}, {"$set": {"status": "active"}, "$unset": {"suspended_at": ""}})
    audit.record(request, "team.reactivate", f"brand:{scope}/account:{aid}", before={"status": target.get("status", "active")},
                 after={"username": target["username"], "status": "active"})
    return team_row({**target, "status": "active"})


@router.get("/api/brand/activity")
def brand_activity(request: Request, brand_id: Optional[int] = Query(None), limit: int = Query(50, ge=1, le=200),
                   prefix: Optional[str] = Query(None, max_length=60), actor: Optional[str] = Query(None, max_length=120),
                   before_seq: Optional[int] = Query(None, ge=1)):
    """What happened in this brand: its own people's actions and anything done to the brand itself.
    Brand admins only. Network addresses and hash-chain internals are not shown."""
    scope = require_brand_admin(request, brand_id)
    team = activity.people(list(get_db().accounts.find({"brand_id": scope}, {"_id": 0, "username": 1, "name": 1})))
    events = audit.search(limit=limit, brand_id=scope, action_prefix=prefix or None, actor=actor or None,
                          usernames=activity.usernames_called(actor or "", team), before_seq=before_seq)
    names = activity.names_for(events)
    vendors = {v["id"]: v["name"] for v in get_db().vendors.find({}, {"_id": 0, "id": 1, "name": 1})}
    rows = []
    for e in events:
        a = e.get("actor") or {}
        # Its own people by username; the platform and a printing vendor only as such, not who there did it.
        who = a.get("username")
        if a.get("role") == "godmode":
            who = "Platform admin"
        elif a.get("vendor_id") is not None:
            who = vendors.get(a["vendor_id"], "Printing vendor")
        rows.append({"seq": e["seq"], "at": e["at"], "actor": who, "actor_name": team.get(a.get("username")),
                     "role": a.get("role"), "action": e["action"],
                     "target": e.get("target"), "names": activity.targets_of(e, names),
                     "before": e.get("before"), "after": e.get("after")})
    return {"events": rows, "next_before": rows[-1]["seq"] if len(rows) == limit else None}


# ── Offers ────────────────────────────────────────────────────────────────

_URL = r"^https://\S+$"


def _blank_to_none(values: dict) -> dict:
    return {k: (None if v == "" else v) for k, v in values.items()}


class OfferBody(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True)

    headline: str = Field(min_length=1, max_length=80)
    message: Optional[str] = Field(None, max_length=240)
    coupon_code: Optional[str] = Field(None, max_length=40)
    cta_url: Optional[str] = Field(None, max_length=300, pattern=_URL)
    starts_on: date
    ends_on: date
    # Product names from the labels' Product Details; empty means every product.
    product_names: list[str] = Field(default_factory=list)
    active: bool = True

    @model_validator(mode="after")
    def _ends_after_start(self):
        if self.ends_on < self.starts_on:
            raise ValueError("ends_on must not be before starts_on")
        return self


class OfferPatch(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True)

    headline: Optional[str] = Field(None, min_length=1, max_length=80)
    message: Optional[str] = Field(None, max_length=240)
    coupon_code: Optional[str] = Field(None, max_length=40)
    cta_url: Optional[str] = Field(None, max_length=300, pattern=_URL)
    starts_on: Optional[date] = None
    ends_on: Optional[date] = None
    product_names: Optional[list[str]] = None
    active: Optional[bool] = None


# When two offers fit the same label, shoppers see the one made last. Changing or pausing an older one does
# not move it in front, so what shoppers see never depends on which offer somebody happened to open.
_NEWEST_FIRST = [("created_at", -1), ("id", -1)]


def _offer_out(offer: dict) -> dict:
    out = {k: v for k, v in offer.items() if k != "_id"}
    for key in ("created_at", "updated_at"):
        out[key] = _iso(out.get(key))
    return out


@router.get("/api/brand/offers")
def list_offers(request: Request, brand_id: Optional[int] = Query(None)):
    scope = brand_scope(request, "offers", brand_id)
    offers = get_db().offers.find({"brand_id": scope}, {"_id": 0}).sort(_NEWEST_FIRST)
    return [_offer_out(offer) for offer in offers]


@router.post("/api/brand/offers")
def create_offer(body: OfferBody, request: Request, brand_id: Optional[int] = Query(None)):
    scope = brand_scope(request, "offers", brand_id)
    now = datetime.utcnow()
    offer = {"id": get_next_id("offers"), "brand_id": scope, **_blank_to_none(body.model_dump(mode="json")),
             "views": 0, "clicks": 0, "copies": 0, "created_at": now, "updated_at": now}
    get_db().offers.insert_one(dict(offer))
    audit.record(request, "offer.create", f"brand:{scope}/offer:{offer['id']}",
                 after={k: offer[k] for k in ("headline", "starts_on", "ends_on", "active")})
    return _offer_out(offer)


@router.patch("/api/brand/offers/{oid}")
def update_offer(oid: int, body: OfferPatch, request: Request, brand_id: Optional[int] = Query(None)):
    scope = brand_scope(request, "offers", brand_id)
    db = get_db()
    offer = db.offers.find_one({"id": oid, "brand_id": scope}, {"_id": 0})
    if not offer:
        raise HTTPException(404, "Offer not found")
    changes = _blank_to_none(body.model_dump(mode="json", exclude_unset=True))
    if changes.get("headline") is None and "headline" in changes:
        raise HTTPException(422, "headline can't be empty")
    if changes.get("starts_on", offer["starts_on"]) > changes.get("ends_on", offer["ends_on"]):
        raise HTTPException(422, "ends_on must not be before starts_on")
    changed = {k: v for k, v in changes.items() if offer.get(k) != v}
    changes["updated_at"] = datetime.utcnow()
    db.offers.update_one({"id": oid}, {"$set": changes})
    if changed:
        audit.record(request, "offer.update", f"brand:{scope}/offer:{oid}", before={k: offer.get(k) for k in changed}, after=changed)
    return _offer_out({**offer, **changes})


@router.delete("/api/brand/offers/{oid}")
def delete_offer(oid: int, request: Request, brand_id: Optional[int] = Query(None)):
    scope = brand_scope(request, "offers", brand_id)
    db = get_db()
    offer = db.offers.find_one({"id": oid, "brand_id": scope}, {"_id": 0})
    if not offer:
        raise HTTPException(404, "Offer not found")
    db.offers.delete_one({"id": oid})
    audit.record(request, "offer.delete", f"brand:{scope}/offer:{oid}", before={"headline": offer["headline"]})
    return {"ok": True}


class OfferEventBody(BaseModel):
    type: Literal["view", "click", "copy"]


_EVENT_COUNTERS = {"view": "views", "click": "clicks", "copy": "copies"}


@router.post("/api/offers/{oid}/events")
def offer_event(oid: int, body: OfferEventBody):
    """Public: the webapp counts an offer being seen, clicked or its code copied. Anonymous by design."""
    db = get_db()
    if not db.offers.find_one({"id": oid}):
        raise HTTPException(404, "Offer not found")
    db.offers.update_one({"id": oid}, {"$inc": {_EVENT_COUNTERS[body.type]: 1}})
    return {"ok": True}


def brand_name_for(pattern: Optional[dict]) -> Optional[str]:
    if not pattern or pattern.get("brand_id") is None:
        return None
    brand = get_db().brands.find_one({"id": pattern["brand_id"]}, {"_id": 0})
    return brand.get("name") if brand else None


def offer_today() -> str:
    """Today's date where the offers run (config.OFFER_TIMEZONE), not on the server's UTC clock."""
    try:
        zone = ZoneInfo(config.OFFER_TIMEZONE)
    except Exception:
        zone = ZoneInfo("Asia/Kolkata")
    return datetime.now(zone).date().isoformat()


def active_offer_for(pattern: Optional[dict]) -> Optional[dict]:
    """The offer to show after a genuine scan of this label: live today, matching its product."""
    if not pattern or pattern.get("brand_id") is None:
        return None
    today = offer_today()
    product_name = (pattern.get("product") or {}).get("name")
    offers = get_db().offers.find({"brand_id": pattern["brand_id"], "active": True}, {"_id": 0}).sort(_NEWEST_FIRST)
    for offer in offers:
        if offer["starts_on"] <= today <= offer["ends_on"] and (not offer.get("product_names") or product_name in offer["product_names"]):
            return {"id": offer["id"], "brand_name": brand_name_for(pattern) or "", "headline": offer["headline"],
                    "message": offer.get("message"), "coupon_code": offer.get("coupon_code"), "cta_url": offer.get("cta_url")}
    return None
