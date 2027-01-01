"""Godmode's console: a record page for every brand and vendor, account tools, what is happening
across all brands, the activity log, and the health of the system itself.

Rules that hold for everything here:
  * Godmode only. The auth middleware already refuses these paths to everyone else.
  * Every change is written to the audit log, and the ones that could do real damage (suspending,
    adding an admin, exporting the log) ask for a fresh authenticator code when Godmode has one set.
  * Suspend, don't delete. A suspended account or organisation cannot sign in; nothing is lost and
    it can be switched back on. Shoppers scanning that brand's labels are not affected.
"""
import csv
import io
import json
import os
from collections import defaultdict
from datetime import datetime, timedelta
from typing import Literal, Optional

from fastapi import APIRouter, HTTPException, Query, Request
from fastapi.responses import Response
from pydantic import BaseModel, ConfigDict, Field

import activity
import audit
import codes
import config
import jobqueue
import mfa
from api.brand_api import compute_alerts
from api.godmode_api import clean_name, count_by, guard_last_admin
from auth import PERMISSIONS, create_account, end_sessions_of
from database import get_db
import database

router = APIRouter()


def _iso(value):
    return value.isoformat() if hasattr(value, "isoformat") else value


def _status(doc: dict) -> str:
    return doc.get("status", "active")


def _account_row(a: dict) -> dict:
    return {"id": a["id"], "username": a["username"], "name": a.get("name"), "role": a["role"],
            "permissions": a.get("permissions", []), "status": _status(a), "mfa_enrolled": bool(a.get("totp_enrolled")),
            "must_change_password": bool(a.get("must_change_password")), "created_at": _iso(a.get("created_at"))}


def _job_row(job: dict, brand_names: dict, vendor_names: dict) -> dict:
    counts = None if job.get("legacy") else codes.job_counts(job["id"])
    due = _iso(job.get("due_on"))
    # A brand that prints for itself never closes its job: once every label is declared it isn't late any more.
    working = bool(job.get("vendor_id")) or bool(counts and counts["pending"])
    overdue = bool(due) and job.get("status") != "closed" and working and str(due)[:10] < datetime.utcnow().date().isoformat()
    return {"id": job["id"], "name": job["name"], "brand_id": job["brand_id"], "brand_name": brand_names.get(job["brand_id"]),
            "vendor_id": job.get("vendor_id"), "vendor_name": vendor_names.get(job.get("vendor_id")),
            "status": job.get("status", "draft"), "legacy": bool(job.get("legacy")), "quantity": job["quantity"],
            "counts": counts, "needs_attention": bool(job.get("needs_attention")), "overdue": overdue,
            "due_on": due, "created_at": _iso(job["created_at"])}


def _names():
    db = get_db()
    return ({b["id"]: b["name"] for b in db.brands.find({}, {"_id": 0, "id": 1, "name": 1})},
            {v["id"]: v["name"] for v in db.vendors.find({}, {"_id": 0, "id": 1, "name": 1})})


def _unique_name(collection, name: str, own_id: int) -> None:
    if any(o["id"] != own_id and clean_name(o["name"]).lower() == name.lower() for o in collection.find({}, {"_id": 0, "id": 1, "name": 1})):
        raise HTTPException(409, "That name is already taken")


# ── Brand records ─────────────────────────────────────────────────────────

def _brand(bid: int) -> dict:
    brand = get_db().brands.find_one({"id": bid}, {"_id": 0})
    if not brand:
        raise HTTPException(404, "Brand not found")
    return brand


@router.get("/api/godmode/brands/{bid}")
def brand_record(bid: int):
    db = get_db()
    brand = _brand(bid)
    _, vendor_names = _names()
    since = datetime.utcnow() - timedelta(days=30)
    scans = list(db.verifications.find({"brand_id": bid, "created_at": {"$gte": since}}, {"_id": 0, "created_at": 1, "verdict": 1}))
    days = {(datetime.utcnow().date() - timedelta(days=i)).isoformat(): {"genuine": 0, "not_verified": 0} for i in range(30)}
    for s in scans:
        day = s["created_at"].date().isoformat()
        if day in days:
            days[day]["genuine" if s.get("verdict") == "AUTHENTIC" else "not_verified"] += 1
    jobs = sorted(db.print_jobs.find({"brand_id": bid}, {"_id": 0}), key=lambda j: j["created_at"], reverse=True)
    brand_names = {bid: brand["name"]}
    engagements = sorted(db.engagements.find({"brand_id": bid}, {"_id": 0}), key=lambda e: e["created_at"])
    return {
        "brand": {"id": bid, "name": brand["name"], "status": _status(brand), "sample": bool(brand.get("sample")),
                  "created_at": _iso(brand["created_at"])},
        "stats": {"labels": db.patterns.count_documents({"brand_id": bid}), "scans_30d": len(scans),
                  "genuine_30d": sum(s.get("verdict") == "AUTHENTIC" for s in scans),
                  "qr_checks_30d": db.qr_scans.count_documents({"brand_id": bid, "created_at": {"$gte": since}}),
                  "open_reports": db.reports.count_documents({"brand_id": bid, "status": {"$ne": "closed"}}),
                  "jobs_open": sum(j.get("status") != "closed" for j in jobs)},
        "series": [{"date": d, **c} for d, c in sorted(days.items())],
        "team": [_account_row(a) for a in sorted(db.accounts.find({"brand_id": bid}, {"_id": 0}), key=lambda a: a["created_at"])],
        "vendors": [{"vendor_id": e["vendor_id"], "vendor_name": vendor_names.get(e["vendor_id"]), "status": e["status"],
                     "since": _iso(e["created_at"]),
                     "jobs": sum(j.get("vendor_id") == e["vendor_id"] for j in jobs)} for e in engagements],
        "jobs": [_job_row(j, brand_names, vendor_names) for j in jobs[:20]],
    }


class OrgPatch(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True)
    name: Optional[str] = Field(None, min_length=1, max_length=120)
    status: Optional[Literal["active", "suspended"]] = None


def _patch_org(request: Request, kind: str, collection, doc: dict, body: OrgPatch, account_key: str) -> dict:
    changes: dict = {}
    name = clean_name(body.name) if body.name is not None else None
    if name is not None and name != doc["name"]:
        _unique_name(collection, name, doc["id"])
        changes["name"] = name
    if body.status is not None and body.status != _status(doc):
        mfa.require_step_up(request)
        changes["status"] = body.status
    if not changes:
        return doc
    collection.update_one({"id": doc["id"]}, {"$set": changes})
    if changes.get("status") == "suspended":
        for a in get_db().accounts.find({account_key: doc["id"]}, {"_id": 0, "id": 1}):
            end_sessions_of(a["id"])
    audit.record(request, f"{kind}.update", f"{kind}:{doc['id']}",
                 before={k: doc.get(k, "active" if k == "status" else None) for k in changes}, after=changes)
    return {**doc, **changes}


@router.patch("/api/godmode/brands/{bid}")
def update_brand(bid: int, body: OrgPatch, request: Request):
    brand = _brand(bid)
    out = _patch_org(request, "brand", get_db().brands, brand, body, "brand_id")
    return {"id": bid, "name": out["name"], "status": _status(out)}


class AdminBody(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True)
    username: str = Field(min_length=3, max_length=254, pattern=r"^[^\s]+$")
    name: Optional[str] = Field(None, max_length=120)
    password: str = Field(min_length=10, max_length=200)


@router.post("/api/godmode/brands/{bid}/admins")
def add_brand_admin(bid: int, body: AdminBody, request: Request):
    mfa.require_step_up(request)
    brand = _brand(bid)
    admin = create_account(username=body.username, password=body.password, role="brand_admin", brand_id=bid,
                           name=body.name, permissions=list(PERMISSIONS), created_by="godmode")
    audit.record(request, "brand.admin.add", f"brand:{bid}/account:{admin['id']}", after={"username": admin["username"], "brand": brand["name"]})
    return {"admin": admin}


# ── Vendor records ────────────────────────────────────────────────────────

def _vendor(vid: int) -> dict:
    vendor = get_db().vendors.find_one({"id": vid}, {"_id": 0})
    if not vendor:
        raise HTTPException(404, "Vendor not found")
    return vendor


@router.get("/api/godmode/vendors/{vid}")
def vendor_record(vid: int):
    db = get_db()
    vendor = _vendor(vid)
    brand_names, vendor_names = _names()
    jobs = sorted(db.print_jobs.find({"vendor_id": vid}, {"_id": 0}), key=lambda j: j["created_at"], reverse=True)
    engagements = sorted(db.engagements.find({"vendor_id": vid}, {"_id": 0}), key=lambda e: e["created_at"])
    return {
        "vendor": {"id": vid, "name": vendor["name"], "status": _status(vendor), "created_at": _iso(vendor["created_at"]),
                   "added_by_brand_name": brand_names.get(vendor.get("added_by_brand"))},
        "stats": {"presses": db.presses.count_documents({"vendor_id": vid}),
                  "presses_pending": db.presses.count_documents({"vendor_id": vid, "status": "pending"}),
                  "brands": sum(e["status"] == "active" for e in engagements),
                  "jobs": len(jobs), "jobs_open": sum(j.get("status") != "closed" for j in jobs)},
        "team": [_account_row(a) for a in sorted(db.accounts.find({"vendor_id": vid}, {"_id": 0}), key=lambda a: a["created_at"])],
        "presses": [{k: _iso(v) for k, v in p.items()} for p in sorted(db.presses.find({"vendor_id": vid}, {"_id": 0}),
                                                                      key=lambda p: p["created_at"], reverse=True)],
        "brands": [{"brand_id": e["brand_id"], "brand_name": brand_names.get(e["brand_id"]), "status": e["status"],
                    "since": _iso(e["created_at"])} for e in engagements],
        "jobs": [_job_row(j, brand_names, vendor_names) for j in jobs[:20]],
    }


@router.patch("/api/godmode/vendors/{vid}")
def update_vendor(vid: int, body: OrgPatch, request: Request):
    vendor = _vendor(vid)
    out = _patch_org(request, "vendor", get_db().vendors, vendor, body, "vendor_id")
    return {"id": vid, "name": out["name"], "status": _status(out)}


@router.post("/api/godmode/vendors/{vid}/admins")
def add_vendor_admin(vid: int, body: AdminBody, request: Request):
    mfa.require_step_up(request)
    vendor = _vendor(vid)
    admin = create_account(username=body.username, password=body.password, role="vendor_admin", brand_id=None, vendor_id=vid,
                           name=body.name, company=vendor["name"], created_by="godmode")
    audit.record(request, "vendor.admin.add", f"vendor:{vid}/account:{admin['id']}", after={"username": admin["username"], "vendor": vendor["name"]})
    return {"admin": admin}


# ── Account tools ─────────────────────────────────────────────────────────

def _account(aid: int) -> dict:
    account = get_db().accounts.find_one({"id": aid}, {"_id": 0})
    if not account:
        raise HTTPException(404, "Account not found")
    return account


@router.post("/api/godmode/accounts/{aid}/suspend")
def suspend_account(aid: int, request: Request):
    mfa.require_step_up(request)
    target = _account(aid)
    if _status(target) == "suspended":
        return {"ok": True, "status": "suspended"}
    guard_last_admin(target)
    get_db().accounts.update_one({"id": aid}, {"$set": {"status": "suspended", "suspended_at": datetime.utcnow()}})
    end_sessions_of(aid)
    audit.record(request, "account.suspend", audit.account_target(target), before={"status": "active"}, after={"username": target["username"], "status": "suspended"})
    return {"ok": True, "status": "suspended"}


@router.post("/api/godmode/accounts/{aid}/reactivate")
def reactivate_account(aid: int, request: Request):
    mfa.require_step_up(request)
    target = _account(aid)
    get_db().accounts.update_one({"id": aid}, {"$set": {"status": "active"}, "$unset": {"suspended_at": ""}})
    audit.record(request, "account.reactivate", audit.account_target(target), before={"status": _status(target)}, after={"username": target["username"], "status": "active"})
    return {"ok": True, "status": "active"}


class ResetPasswordBody(BaseModel):
    temp_password: str = Field(min_length=10, max_length=200)


@router.post("/api/godmode/accounts/{aid}/reset-password")
def reset_password(aid: int, body: ResetPasswordBody, request: Request):
    """For someone locked out. They get a temporary password and must choose their own at next sign-in."""
    from auth import hash_password
    mfa.require_step_up(request)
    target = _account(aid)
    get_db().accounts.update_one({"id": aid}, {"$set": {"password_hash": hash_password(body.temp_password), "must_change_password": True}})
    end_sessions_of(aid)
    audit.record(request, "account.password.reset", audit.account_target(target), after={"username": target["username"]})
    return {"ok": True}


# ── Audited "view as brand" ───────────────────────────────────────────────

class ViewAsBody(BaseModel):
    brand_id: int


@router.post("/api/godmode/view-as")
def view_as(body: ViewAsBody, request: Request):
    brand = _brand(body.brand_id)
    audit.record(request, "godmode.view_brand", f"brand:{brand['id']}", after={"brand": brand["name"]})
    return {"ok": True, "brand": {"id": brand["id"], "name": brand["name"]}}


# ── Oversight ─────────────────────────────────────────────────────────────

@router.get("/api/godmode/print-jobs")
def all_print_jobs(status: Optional[Literal["draft", "offered", "accepted", "in_progress", "closed"]] = Query(None),
                   brand_id: Optional[int] = Query(None), vendor_id: Optional[int] = Query(None),
                   attention: bool = Query(False), limit: int = Query(200, ge=1, le=500)):
    query: dict = {}
    if status:
        query["status"] = status
    if brand_id is not None:
        query["brand_id"] = brand_id
    if vendor_id is not None:
        query["vendor_id"] = vendor_id
    brand_names, vendor_names = _names()
    rows = [_job_row(j, brand_names, vendor_names)
            for j in sorted(get_db().print_jobs.find(query, {"_id": 0}), key=lambda j: j["created_at"], reverse=True)[:limit * 3]]
    if attention:
        rows = [r for r in rows if r["needs_attention"] or r["overdue"]]
    return rows[:limit]


def _verdict_counts(since: datetime) -> dict:
    out: dict = defaultdict(lambda: {"total": 0, "counterfeit": 0, "suspicious": 0})
    pipeline = [{"$match": {"created_at": {"$gte": since}}},
                {"$group": {"_id": {"b": "$brand_id", "v": "$verdict"}, "n": {"$sum": 1}}}]
    for row in get_db().verifications.aggregate(pipeline):
        brand, verdict = row["_id"].get("b"), row["_id"].get("v")
        out[brand]["total"] += row["n"]
        if verdict == "COUNTERFEIT":
            out[brand]["counterfeit"] += row["n"]
        elif verdict == "SUSPICIOUS":
            out[brand]["suspicious"] += row["n"]
    return out


@router.get("/api/godmode/signals")
def signals():
    """What looks wrong across all brands: copied-looking labels, counterfeit scans, unaccounted labels."""
    db = get_db()
    brand_names, vendor_names = _names()
    now = datetime.utcnow()
    flagged = []
    for bid, name in brand_names.items():
        for alert in compute_alerts(bid):
            if alert["status"] != "closed":
                flagged.append({**alert, "brand_id": bid, "brand_name": name})
    # The serious ones first, and the latest first among them, so a cut list never loses this morning's.
    flagged.sort(key=lambda a: a["last_seen"], reverse=True)
    flagged.sort(key=lambda a: a["severity"] != "high")
    d7, d30 = _verdict_counts(now - timedelta(days=7)), _verdict_counts(now - timedelta(days=30))
    by_brand = [{"brand_id": bid, "brand_name": brand_names.get(bid), "d7": d7.get(bid, {"total": 0, "counterfeit": 0, "suspicious": 0}),
                 "d30": d30[bid]} for bid in d30]
    by_brand.sort(key=lambda r: (-(r["d30"]["counterfeit"] + r["d30"]["suspicious"]), r["brand_name"] or ""))
    unaccounted = [_job_row(j, brand_names, vendor_names)
                   for j in sorted(db.print_jobs.find({"status": "closed", "needs_attention": True}, {"_id": 0}),
                                   key=lambda j: j["created_at"], reverse=True)]
    return {"flagged": flagged[:100], "by_brand": by_brand, "unaccounted": unaccounted}


# ── Home in one call ──────────────────────────────────────────────────────

def _item(key, tone, title, detail, to):
    return {"key": key, "tone": tone, "title": title, "detail": detail, "to": to}


def _plural(n: int, one: str, many: Optional[str] = None) -> str:
    return f"{n} {one if n == 1 else (many or one + 's')}"


def _latest_changes(count: int = 5) -> list[dict]:
    """The newest things people did. Sign-ins and platform visits are left out: they would fill the list."""
    events = [e for e in audit.recent(60) if not e["action"].startswith(("auth.", "godmode.", "audit."))][:count]
    names = activity.names_for(events)
    return [{**e, "names": activity.targets_of(e, names)} for e in events]


def _late_jobs(brand_names: dict, vendor_names: dict) -> list[dict]:
    rows = [_job_row(j, brand_names, vendor_names)
            for j in get_db().print_jobs.find({"status": {"$ne": "closed"}, "due_on": {"$ne": None}}, {"_id": 0})]
    return sorted((r for r in rows if r["overdue"]), key=lambda r: str(r["due_on"]))


@router.get("/api/godmode/overview")
def overview():
    db = get_db()
    now = datetime.utcnow()
    since = now - timedelta(days=30)
    brand_names, vendor_names = _names()
    scans = list(db.verifications.find({"created_at": {"$gte": since}}, {"_id": 0, "created_at": 1, "verdict": 1}))
    days = {(now.date() - timedelta(days=i)).isoformat(): {"genuine": 0, "not_verified": 0} for i in range(30)}
    for s in scans:
        day = s["created_at"].date().isoformat()
        if day in days:
            days[day]["genuine" if s.get("verdict") == "AUTHENTIC" else "not_verified"] += 1

    items = []
    pending = db.presses.count_documents({"status": "pending"})
    if pending:
        items.append(_item("presses", "warn", f"{_plural(pending, 'press', 'presses')} waiting for your approval",
                           "A vendor cannot accept print jobs until its press is approved.", "/godmode/presses"))
    brand_admins = count_by(db.accounts, "$brand_id", {"role": "brand_admin", "status": {"$ne": "suspended"}})
    vendor_admins = count_by(db.accounts, "$vendor_id", {"role": "vendor_admin", "status": {"$ne": "suspended"}})
    orphans = [(n, f"brands/{i}") for i, n in brand_names.items() if not brand_admins.get(i)]
    orphans += [(n, f"vendors/{i}") for i, n in vendor_names.items() if not vendor_admins.get(i)]
    for name, record in orphans[:5]:      # one line each, so the button leads to the right record
        items.append(_item(f"orphans:{record}", "warn", f"{name} has no active admin", "Nobody can sign in to manage it.",
                           f"/godmode/{record}?tab=team"))
    if len(orphans) > 5:
        items.append(_item("orphans", "warn", f"{_plural(len(orphans) - 5, 'more organisation')} with no active admin",
                           "Look for “no active admin” in the lists of brands and printing vendors.", "/godmode/brands"))
    late = _late_jobs(brand_names, vendor_names)
    if late:
        first = ", ".join(f"{j['name']} ({j['brand_name'] or 'brand'})" for j in late[:3])
        items.append(_item("late", "warn", f"{_plural(len(late), 'print job')} past the due date",
                           f"Not finished yet: {first}{' and more' if len(late) > 3 else ''}.", "/godmode/print-jobs?attention=1"))
    unseen = sum(a["severity"] == "high" and a["status"] == "new" for bid in brand_names for a in compute_alerts(bid))
    if unseen:
        items.append(_item("flagged", "bad", f"{_plural(unseen, 'label')} with a serious alert nobody has looked at",
                           "It may have been copied. The brand decides what to do; check that they have seen it." if unseen == 1
                           else "They may have been copied. The brand decides what to do; check that they have seen them.", "/godmode/signals"))
    unplaced = db.reports.count_documents({"brand_id": None, "status": "new"})
    if unplaced:
        items.append(_item("reports", "warn", f"{_plural(unplaced, 'shopper report')} with no known brand",
                           "The shopper's code isn't one of ours, so no brand can see it. Read it, and pass it on if you know the brand.",
                           "/godmode/signals#reports"))
    no_mfa = db.accounts.count_documents({"role": {"$in": ["brand_admin", "vendor_admin"]}, "totp_enrolled": {"$ne": True},
                                          "status": {"$ne": "suspended"}})
    notes = []
    if no_mfa:      # worth knowing, but nothing for staff to do
        notes.append(_item("mfa", "warn", f"{_plural(no_mfa, 'admin')} without an authenticator",
                           "They are asked to set one up at their next sign-in. Nothing to do unless they are stuck.", "/godmode/people?state=no-mfa"))
    attention_jobs = db.print_jobs.count_documents({"status": "closed", "needs_attention": True})
    if attention_jobs:
        items.append(_item("unaccounted", "bad", f"{_plural(attention_jobs, 'closed job')} with unaccounted labels",
                           "Those labels were switched off at close. Check with the vendor.", "/godmode/print-jobs?attention=1"))
    dead = jobqueue.counts().get("dead", 0)
    if dead:
        items.append(_item("dead", "bad", f"{_plural(dead, 'background task')} failed for good",
                           "Something the system tried to do in the background kept failing.", "/godmode/system"))
    chain = audit.verify_chain(limit=1000)
    if not chain["ok"]:
        items.append(_item("audit", "bad", "The activity log has been altered",
                           f"It no longer matches itself from event {chain.get('broken_at', '?')}. Treat this as a security incident.",
                           "/godmode/activity"))
    return {
        "totals": {"brands": len(brand_names), "vendors": len(vendor_names), "labels": db.patterns.count_documents({}),
                   "scans_30d": len(scans), "qr_checks_30d": db.qr_scans.count_documents({"created_at": {"$gte": since}}),
                   "people": db.accounts.count_documents({"brand_id": {"$ne": None}}),
                   "brands_suspended": db.brands.count_documents({"status": "suspended"}),
                   "vendors_suspended": db.vendors.count_documents({"status": "suspended"})},
        "series": [{"date": d, **c} for d, c in sorted(days.items())],
        "attention": items,
        "notes": notes,
        "latest": _latest_changes(),
        "pending_presses": pending,
    }


# ── Activity log ──────────────────────────────────────────────────────────

def _filters(prefix, actor, target, brand_id, vendor_id, since, until, before_seq) -> dict:
    return {"action_prefix": prefix or None, "actor": actor or None, "target": target or None, "brand_id": brand_id,
            "vendor_id": vendor_id, "since": since or None, "until": until or None, "before_seq": before_seq}


@router.get("/api/godmode/audit")
def read_audit(limit: int = Query(100, ge=1, le=500), prefix: Optional[str] = Query(None, max_length=60),
               actor: Optional[str] = Query(None, max_length=120), target: Optional[str] = Query(None, max_length=120),
               brand_id: Optional[int] = Query(None), vendor_id: Optional[int] = Query(None),
               since: Optional[str] = Query(None, max_length=40), until: Optional[str] = Query(None, max_length=40),
               before_seq: Optional[int] = Query(None, ge=1)):
    events = audit.search(limit=limit, **_filters(prefix, actor, target, brand_id, vendor_id, since, until, before_seq))
    names = activity.names_for(events)
    return {"events": [{**e, "names": activity.targets_of(e, names)} for e in events], "chain": audit.verify_chain(),
            "next_before": events[-1]["seq"] if len(events) == limit else None}


def _cell(value) -> str:
    """One CSV cell. A value that starts like a formula is neutralised so opening the file in a
    spreadsheet cannot run it."""
    text = "" if value is None else (value if isinstance(value, str) else json.dumps(value, sort_keys=True, default=str))
    return "'" + text if text[:1] in ("=", "+", "-", "@", "\t", "\r") else text


@router.get("/api/godmode/audit/export.csv")
def export_audit(request: Request, prefix: Optional[str] = Query(None, max_length=60), actor: Optional[str] = Query(None, max_length=120),
                 target: Optional[str] = Query(None, max_length=120), brand_id: Optional[int] = Query(None),
                 vendor_id: Optional[int] = Query(None), since: Optional[str] = Query(None, max_length=40),
                 until: Optional[str] = Query(None, max_length=40)):
    mfa.require_step_up(request)
    events = audit.search(limit=5000, **_filters(prefix, actor, target, brand_id, vendor_id, since, until, None))
    out = io.StringIO()
    writer = csv.writer(out)
    writer.writerow(["seq", "at", "actor", "role", "action", "target", "ip", "request_id", "before", "after", "hash"])
    for e in events:
        a = e.get("actor") or {}
        writer.writerow([_cell(x) for x in (e["seq"], e["at"], a.get("username"), a.get("role"), e["action"], e.get("target"),
                                             e.get("ip"), e.get("request_id"), e.get("before"), e.get("after"), e["hash"])])
    audit.record(request, "audit.export", None, after={"rows": len(events)})
    return Response(out.getvalue(), media_type="text/csv",
                    headers={"Content-Disposition": 'attachment; filename="truescan-activity-log.csv"'})


@router.get("/api/godmode/security")
def security_summary():
    """Sign-in trouble in the last 7 days, from the log."""
    since = (datetime.utcnow() - timedelta(days=7)).isoformat()
    out = {}
    for kind in ("failed", "blocked", "suspended"):
        events = audit.search(limit=200, action_prefix=f"auth.login.{kind}", since=since)
        out[kind] = {"count": len(events), "recent": [{"seq": e["seq"], "at": e["at"], "who": (e.get("actor") or {}).get("username"),
                                                       "ip": e.get("ip")} for e in events[:10]]}
    return out


# ── System ────────────────────────────────────────────────────────────────

def _anchor_age_minutes() -> Optional[int]:
    path = config.AUDIT_ANCHOR_FILE
    if not path or not os.path.isfile(path):
        return None
    try:
        with open(path, "rb") as f:
            f.seek(0, os.SEEK_END)
            f.seek(max(0, f.tell() - 2048))
            last = f.read().decode("utf-8", "ignore").strip().splitlines()[-1]
        return int((datetime.utcnow() - datetime.fromisoformat(json.loads(last)["at"])).total_seconds() // 60)
    except (ValueError, KeyError, IndexError, OSError):
        return None


def _check(key: str, label: str, ok: bool, good: str, bad: str, fix: str) -> dict:
    return {"key": key, "label": label, "ok": ok, "detail": good if ok else bad, "fix": None if ok else fix}


@router.get("/api/godmode/system")
def system(request: Request):
    """Read-only. It says whether things are set up, never what the secret values are."""
    db = get_db()
    db_ok = database.is_db_available()
    last_anchor_job = next(iter(db.jobs.find({"type": "audit.anchor", "status": "done"}, {"_id": 0, "finished_at": 1})
                                .sort("finished_at", -1).limit(1)), None)
    worker_age = int((datetime.utcnow() - last_anchor_job["finished_at"]).total_seconds() // 60) if last_anchor_job else None
    last = next(iter(db.audit_events.find({}, {"_id": 0, "seq": 1, "at": 1}).sort("seq", -1).limit(1)), None)
    https = request.headers.get("x-forwarded-proto", request.url.scheme) == "https"
    checks = [
        _check("https", "Secure connection (HTTPS)", https, "Traffic is encrypted.",
               "Passwords and sessions travel unencrypted.", "Point a domain at the server and add a certificate."),
        _check("godmode_mfa", "Godmode authenticator", bool(config.GODMODE_TOTP_SECRET), "Godmode asks for a code at sign-in.",
               "Godmode signs in with a password alone.", "Set GODMODE_TOTP_SECRET on the server and restart."),
        _check("mfa_enforced", "Authenticator required for admins", mfa.enforced(), "Brand and vendor admins must use one.",
               "Admins are not being asked for a code.", "Remove MFA_ENFORCE=off from the server settings."),
        _check("verify_url", "Verification address for QR labels",
               bool(config.VERIFY_BASE_URL) and not config.verify_address_is_test(),
               "QR labels point to your domain.",
               "QR labels point to a test address. Do not print them for sale: a printed QR address can never be changed."
               if config.VERIFY_BASE_URL else "QR labels can't be placed yet.",
               "Set VERIFY_BASE_URL to a domain you own."),
        _check("production", "Running in production mode", config.IS_PRODUCTION, "Production safety checks are on.",
               "Development mode: keys and database may be temporary.", "Set APP_ENV=production."),
        _check("worker", "Background worker", worker_age is not None and worker_age <= 180,
               f"Last ran {worker_age} min ago.", "The worker has not run recently." if worker_age is None else f"The worker last ran {worker_age} min ago.",
               "Check that the truescan-worker container is running."),
    ]
    return {"db": {"ok": db_ok, "kind": "mongodb" if db_ok else "offline-local", "error": database._db_error},
            "queue": jobqueue.counts(), "engine_version": codes.engine_version(),
            "audit": {"last_seq": last["seq"] if last else 0, "last_at": last["at"] if last else None,
                      "anchor_age_minutes": _anchor_age_minutes()},
            "checks": checks}
