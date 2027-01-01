"""Printing vendors as organisations: who they are, which brands they work for, which presses they
run on, and their own team.

  Godmode   creates a vendor (and its first admin), approves presses, resets a lost authenticator.
  Brand     (admins only) chooses which vendors it works with: an "engagement". It can also add a
            vendor of its own, which other brands are not shown.
  Vendor    (admins only) registers presses and adds its own operators.

The jobs themselves are in print_api.py, because they share its helpers.
"""
from datetime import datetime
from typing import Literal, Optional

from fastapi import APIRouter, HTTPException, Query, Request
from pydantic import BaseModel, ConfigDict, Field

import activity
import audit
import authz
import mfa
from api.brand_api import require_brand_admin
from api.godmode_api import clean_name
from auth import create_account, current_account
from database import get_db, get_next_id

router = APIRouter()


def _iso(value):
    return value.isoformat() if hasattr(value, "isoformat") else value


def _row(doc: dict) -> dict:
    return {k: _iso(v) for k, v in doc.items() if k != "_id"}


# ── Godmode: vendors ──────────────────────────────────────────────────────

class VendorBody(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True)
    name: str = Field(min_length=1, max_length=120)
    admin_username: str = Field(min_length=3, max_length=254, pattern=r"^[^\s]+$")
    admin_name: Optional[str] = Field(None, max_length=120)
    admin_password: str = Field(min_length=10, max_length=200)


@router.get("/api/godmode/vendors")
def list_vendors():
    db = get_db()
    out = []
    brands = {b["id"]: b["name"] for b in db.brands.find({}, {"_id": 0, "id": 1, "name": 1})}
    for vendor in sorted(db.vendors.find({}, {"_id": 0}), key=lambda v: v["created_at"]):
        out.append({**_row(vendor),
                    "added_by_brand_name": brands.get(vendor.get("added_by_brand")),
                    "admins": db.accounts.count_documents({"vendor_id": vendor["id"], "role": "vendor_admin", "status": {"$ne": "suspended"}}),
                    "operators": db.accounts.count_documents({"vendor_id": vendor["id"], "role": "vendor_operator"}),
                    "brands": db.engagements.count_documents({"vendor_id": vendor["id"], "status": "active"}),
                    "presses": db.presses.count_documents({"vendor_id": vendor["id"]}),
                    "jobs": db.print_jobs.count_documents({"vendor_id": vendor["id"]})})
    return out


def _vendor_called(name: str) -> Optional[dict]:
    return next((v for v in get_db().vendors.find({}, {"_id": 0}) if clean_name(v["name"]).lower() == name.lower()), None)


def _open_vendor(body: VendorBody, created_by: str, brand_id: Optional[int] = None) -> tuple[dict, dict]:
    """(the new vendor, its first admin). `brand_id` is the brand that added it, when it wasn't the platform."""
    vendor = {"id": get_next_id("vendors"), "name": clean_name(body.name), "status": "active", "created_at": datetime.utcnow()}
    if brand_id is not None:
        vendor["added_by_brand"] = brand_id
    admin = create_account(username=body.admin_username, password=body.admin_password, role="vendor_admin",
                           brand_id=None, vendor_id=vendor["id"], name=body.admin_name, company=vendor["name"],
                           created_by=created_by)
    get_db().vendors.insert_one(dict(vendor))
    return vendor, admin


@router.post("/api/godmode/vendors")
def create_vendor(body: VendorBody, request: Request):
    mfa.require_step_up(request)
    if _vendor_called(clean_name(body.name)):
        raise HTTPException(409, "A vendor with that name already exists")
    vendor, admin = _open_vendor(body, "godmode")
    audit.record(request, "vendor.create", f"vendor:{vendor['id']}", after={"name": vendor["name"], "admin": admin["username"]})
    return {"vendor": _row(vendor), "admin": admin}


@router.get("/api/godmode/presses")
def list_all_presses(status: Optional[Literal["pending", "approved", "rejected"]] = Query(None)):
    db = get_db()
    names = {v["id"]: v["name"] for v in db.vendors.find({}, {"_id": 0, "id": 1, "name": 1})}
    query = {"status": status} if status else {}
    return [{**_row(p), "vendor_name": names.get(p["vendor_id"])}
            for p in sorted(db.presses.find(query, {"_id": 0}), key=lambda p: p["created_at"], reverse=True)]


class PressDecision(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True)
    decision: Literal["approved", "rejected"]
    note: Optional[str] = Field(None, max_length=300)


@router.post("/api/godmode/presses/{press_id}/decision")
def decide_press(press_id: int, body: PressDecision, request: Request):
    mfa.require_step_up(request)
    db = get_db()
    press = db.presses.find_one({"id": press_id}, {"_id": 0})
    if not press:
        raise HTTPException(404, "Press not found")
    changes = {"status": body.decision, "decided_at": datetime.utcnow(), "decision_note": body.note,
               "decided_by": current_account(request)["username"]}
    db.presses.update_one({"id": press_id}, {"$set": changes})
    audit.record(request, f"press.{body.decision}", f"press:{press_id}/vendor:{press['vendor_id']}", before={"status": press["status"]},
                 after={"status": body.decision, "note": body.note})
    return _row({**press, **changes})


@router.post("/api/godmode/accounts/{aid}/reset-mfa")
def reset_mfa(aid: int, request: Request):
    """For a lost phone: removes the account's authenticator and signs it out; it enrols again."""
    mfa.require_step_up(request)
    account = get_db().accounts.find_one({"id": aid}, {"_id": 0, "id": 1, "username": 1, "brand_id": 1, "vendor_id": 1})
    if not account:
        raise HTTPException(404, "Account not found")
    mfa.reset(aid)
    audit.record(request, "auth.mfa.reset", audit.account_target(account), after={"username": account["username"]})
    return {"ok": True}


# The activity log (GET /api/godmode/audit) lives in platform_api.py, with its filters and export.

# ── Brand: engagements ────────────────────────────────────────────────────

def _engagement_out(e: dict, vendor_names: dict) -> dict:
    return {**_row(e), "vendor_name": vendor_names.get(e["vendor_id"])}


@router.get("/api/brand/vendors")
def brand_vendors(request: Request, brand_id: Optional[int] = Query(None)):
    """The vendors this brand works with (and has worked with)."""
    from api.brand_api import brand_scope
    scope = brand_scope(request, "labels", brand_id)
    db = get_db()
    names = {v["id"]: v["name"] for v in db.vendors.find({}, {"_id": 0, "id": 1, "name": 1})}
    rows = sorted(db.engagements.find({"brand_id": scope}, {"_id": 0}), key=lambda e: e["created_at"])
    approved: dict = {}
    for p in db.presses.find({"status": "approved"}, {"_id": 0, "vendor_id": 1, "name": 1, "technology": 1}):
        approved.setdefault(p["vendor_id"], []).append({"name": p["name"], "technology": p["technology"]})
    return [_engagement_out(e, names) | {
                "jobs": db.print_jobs.count_documents({"brand_id": scope, "vendor_id": e["vendor_id"]}),
                "jobs_open": db.print_jobs.count_documents({"brand_id": scope, "vendor_id": e["vendor_id"], "status": {"$ne": "closed"}}),
                "presses": approved.get(e["vendor_id"], [])}
            for e in rows]


@router.get("/api/brand/vendors/directory")
def vendor_directory(request: Request, brand_id: Optional[int] = Query(None)):
    """Vendors on the platform that this brand could engage: id and name only. A vendor that another
    brand added is left out, so nobody learns who prints for someone else."""
    from api.brand_api import brand_scope
    scope = brand_scope(request, "labels", brand_id)
    db = get_db()
    engaged = {e["vendor_id"] for e in db.engagements.find({"brand_id": scope, "status": "active"}, {"vendor_id": 1})}
    return [{"id": v["id"], "name": v["name"]} for v in sorted(db.vendors.find({"status": "active"}, {"_id": 0}), key=lambda v: v["name"].lower())
            if v["id"] not in engaged and _may_choose(request, scope, v)]


def _may_choose(request: Request, brand_id: int, vendor: dict) -> bool:
    """A vendor the platform opened is there for every brand. One that a brand added is there for that brand,
    for the platform (which can connect it to another brand) and for a brand it has worked with before."""
    return (vendor.get("added_by_brand") in (None, brand_id) or current_account(request)["role"] == "godmode"
            or bool(get_db().engagements.find_one({"brand_id": brand_id, "vendor_id": vendor["id"]})))


def _start_engagement(request: Request, brand_id: int, vendor_id: int) -> dict:
    engagement = {"id": get_next_id("engagements"), "brand_id": brand_id, "vendor_id": vendor_id, "status": "active",
                  "created_at": datetime.utcnow(), "created_by": current_account(request)["username"]}
    get_db().engagements.insert_one(dict(engagement))
    return engagement


class EngageBody(BaseModel):
    vendor_id: int


@router.post("/api/brand/vendors")
def engage_vendor(body: EngageBody, request: Request, brand_id: Optional[int] = Query(None)):
    scope = require_brand_admin(request, brand_id)
    mfa.require_step_up(request)
    db = get_db()
    vendor = db.vendors.find_one({"id": body.vendor_id, "status": "active"}, {"_id": 0})
    if not vendor or not _may_choose(request, scope, vendor):
        raise HTTPException(404, "Vendor not found")
    existing = db.engagements.find_one({"brand_id": scope, "vendor_id": body.vendor_id}, {"_id": 0})
    if existing and existing["status"] == "active":
        raise HTTPException(409, "You already work with this vendor")
    if existing:
        changes = {"status": "active", "reactivated_at": datetime.utcnow(), "reactivated_by": current_account(request)["username"]}
        db.engagements.update_one({"brand_id": scope, "vendor_id": body.vendor_id}, {"$set": changes})
        engagement = {**existing, **changes}
    else:
        engagement = _start_engagement(request, scope, body.vendor_id)
    audit.record(request, "engagement.create", f"brand:{scope}/vendor:{body.vendor_id}", after={"status": "active"})
    return _engagement_out(engagement, {vendor["id"]: vendor["name"]})


@router.post("/api/brand/vendors/new")
def add_own_vendor(body: VendorBody, request: Request, brand_id: Optional[int] = Query(None)):
    """A printing company that isn't on TrueScan yet: opens its account with a first admin and starts
    working with it. Its presses still wait for the platform's approval, like every vendor's."""
    scope = require_brand_admin(request, brand_id)
    mfa.require_step_up(request)
    known = _vendor_called(clean_name(body.name))
    if known:
        if get_db().engagements.find_one({"brand_id": scope, "vendor_id": known["id"], "status": "active"}):
            raise HTTPException(409, f"You already work with {known['name']}")
        if known["status"] == "active" and _may_choose(request, scope, known):
            raise HTTPException(409, f"{known['name']} is already on TrueScan. Choose it from the list instead.")
        raise HTTPException(409, "A printing vendor with this name is already on TrueScan. Ask TrueScan to connect you.")
    vendor, admin = _open_vendor(body, current_account(request)["username"], scope)
    target = f"brand:{scope}/vendor:{vendor['id']}"
    audit.record(request, "vendor.create", target, after={"name": vendor["name"], "admin": admin["username"]})
    engagement = _start_engagement(request, scope, vendor["id"])
    audit.record(request, "engagement.create", target, after={"status": "active"})
    return {"vendor": {"id": vendor["id"], "name": vendor["name"]}, "admin": {"username": admin["username"]},
            "engagement": _engagement_out(engagement, {vendor["id"]: vendor["name"]})}


@router.delete("/api/brand/vendors/{vendor_id}")
def revoke_engagement(vendor_id: int, request: Request, brand_id: Optional[int] = Query(None)):
    """Ends the engagement. The vendor can still declare and close jobs it already holds."""
    scope = require_brand_admin(request, brand_id)
    mfa.require_step_up(request)
    db = get_db()
    engagement = db.engagements.find_one({"brand_id": scope, "vendor_id": vendor_id, "status": "active"}, {"_id": 0})
    if not engagement:
        raise HTTPException(404, "You don't work with this vendor")
    db.engagements.update_one({"brand_id": scope, "vendor_id": vendor_id},
                              {"$set": {"status": "revoked", "revoked_at": datetime.utcnow(),
                                        "revoked_by": current_account(request)["username"]}})
    audit.record(request, "engagement.revoke", f"brand:{scope}/vendor:{vendor_id}", before={"status": "active"},
                 after={"status": "revoked"})
    return {"ok": True}


# ── Vendor: presses and team ──────────────────────────────────────────────

class PressBody(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True)
    name: str = Field(min_length=1, max_length=120)
    technology: Literal["offset", "flexo", "gravure", "digital_toner", "digital_inkjet", "other"]
    dpi: Optional[int] = Field(None, ge=72, le=4800)
    substrate: Optional[str] = Field(None, max_length=120)
    notes: Optional[str] = Field(None, max_length=500)


@router.get("/api/vendor/presses")
def vendor_presses(request: Request):
    account = authz.require_vendor(request, "job:read")
    return [_row(p) for p in sorted(get_db().presses.find({"vendor_id": account["vendor_id"]}, {"_id": 0, "decided_by": 0}),
                                    key=lambda p: p["created_at"], reverse=True)]


@router.post("/api/vendor/presses")
def add_press(body: PressBody, request: Request):
    account = authz.require_vendor(request, "press:manage")
    press = {"id": get_next_id("presses"), "vendor_id": account["vendor_id"], **body.model_dump(),
             "status": "pending", "created_at": datetime.utcnow(), "created_by": account["username"]}
    get_db().presses.insert_one(dict(press))
    audit.record(request, "press.register", f"press:{press['id']}/vendor:{press['vendor_id']}", after={"name": body.name, "technology": body.technology})
    return _row(press)


class OperatorBody(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True)
    username: str = Field(min_length=3, max_length=254, pattern=r"^[^\s]+$")
    name: Optional[str] = Field(None, max_length=120)
    password: str = Field(min_length=10, max_length=200)
    role: Literal["vendor_admin", "vendor_operator"] = "vendor_operator"


def _team_row(a: dict) -> dict:
    row = {k: _iso(a.get(k)) for k in ("id", "username", "name", "role", "must_change_password", "created_at")}
    row["status"] = a.get("status", "active")
    row["mfa_enrolled"] = bool(a.get("totp_enrolled"))
    return row


def _own_member(request: Request, aid: int) -> tuple[dict, dict]:
    """(the signed-in vendor admin, the team member `aid`), or an error. Same vendor only."""
    account = authz.require_vendor(request, "team:manage")
    target = get_db().accounts.find_one({"id": aid, "vendor_id": account["vendor_id"]}, {"_id": 0})
    if not target:
        raise HTTPException(404, "Team member not found")
    return account, target


@router.post("/api/vendor/team/{aid}/suspend")
def suspend_operator(aid: int, request: Request):
    """Switch someone off without deleting them: they can't sign in, and their sessions end."""
    from api.godmode_api import guard_last_admin
    from auth import end_sessions_of
    account, target = _own_member(request, aid)
    mfa.require_step_up(request)
    if account["id"] == aid:
        raise HTTPException(400, "You can't suspend yourself")
    if target.get("status") == "suspended":
        return _team_row(target)
    guard_last_admin(target)
    changes = {"status": "suspended", "suspended_at": datetime.utcnow()}
    get_db().accounts.update_one({"id": aid}, {"$set": changes})
    end_sessions_of(aid)
    audit.record(request, "vendor.team.suspend", f"account:{aid}", before={"status": "active"},
                 after={"username": target["username"], "status": "suspended"})
    return _team_row({**target, **changes})


@router.post("/api/vendor/team/{aid}/reactivate")
def reactivate_operator(aid: int, request: Request):
    _, target = _own_member(request, aid)
    mfa.require_step_up(request)
    get_db().accounts.update_one({"id": aid}, {"$set": {"status": "active"}, "$unset": {"suspended_at": ""}})
    audit.record(request, "vendor.team.reactivate", f"account:{aid}", before={"status": target.get("status", "active")},
                 after={"username": target["username"], "status": "active"})
    return _team_row({**target, "status": "active"})


class ResetBody(BaseModel):
    temp_password: str = Field(min_length=10, max_length=200)


@router.post("/api/vendor/team/{aid}/reset-password")
def reset_operator_password(aid: int, body: ResetBody, request: Request):
    """For someone locked out: a temporary password they must replace at their next sign-in."""
    from auth import end_sessions_of, hash_password
    _, target = _own_member(request, aid)
    mfa.require_step_up(request)
    get_db().accounts.update_one({"id": aid}, {"$set": {"password_hash": hash_password(body.temp_password), "must_change_password": True}})
    end_sessions_of(aid)
    audit.record(request, "vendor.team.password_reset", f"account:{aid}", after={"username": target["username"]})
    return _team_row({**target, "must_change_password": True})


def _display_actor(actor: dict, brand_names: dict) -> str:
    """Who to show for an event. A vendor sees its own people by username, but other organisations only
    by name: it never learns who a brand's or the platform's staff are."""
    role = actor.get("role")
    if role in ("vendor_admin", "vendor_operator"):
        return actor.get("username") or "—"
    if role == "godmode":
        return "Platform admin"
    if role in ("brand_admin", "brand_member"):
        return brand_names.get(actor.get("brand_id"), "A brand")
    return "System"


@router.get("/api/vendor/activity")
def vendor_activity(request: Request, limit: int = Query(50, ge=1, le=200), prefix: Optional[str] = Query(None, max_length=60),
                    actor: Optional[str] = Query(None, max_length=120), before_seq: Optional[int] = Query(None, ge=1)):
    """What happened in this vendor: its own people's actions, and what brands or the platform did to it."""
    account = authz.require_vendor(request, "team:manage")
    db = get_db()
    brand_names = {b["id"]: b["name"] for b in db.brands.find({}, {"_id": 0, "id": 1, "name": 1})}
    # Names of its own people only: see _display_actor.
    team = activity.people(list(db.accounts.find({"vendor_id": account["vendor_id"]}, {"_id": 0, "username": 1, "name": 1})))
    events = audit.search(limit=limit, vendor_id=account["vendor_id"], action_prefix=prefix or None, actor=actor or None,
                          usernames=activity.usernames_called(actor or "", team), before_seq=before_seq)
    names = activity.names_for(events)
    rows = [{"seq": e["seq"], "at": e["at"], "actor": _display_actor(e.get("actor") or {}, brand_names),
             "actor_name": team.get((e.get("actor") or {}).get("username")),
             "role": (e.get("actor") or {}).get("role"), "action": e["action"], "target": e.get("target"),
             "names": activity.targets_of(e, names),
             # What a brand or the platform had before is theirs (a job's earlier vendor, for one).
             "before": e.get("before") if (e.get("actor") or {}).get("vendor_id") == account["vendor_id"] else None,
             "after": e.get("after")} for e in events]
    return {"events": rows, "next_before": rows[-1]["seq"] if len(rows) == limit else None}


@router.post("/api/vendor/presses/{press_id}/resubmit")
def resubmit_press(press_id: int, request: Request, body: Optional[PressBody] = None):
    """Send a rejected press for approval again, optionally with corrected details, or correct one that is
    still waiting. An approved press stays as it was approved."""
    account = authz.require_vendor(request, "press:manage")
    db = get_db()
    press = db.presses.find_one({"id": press_id, "vendor_id": account["vendor_id"]}, {"_id": 0})
    if not press:
        raise HTTPException(404, "Press not found")
    if press["status"] == "pending" and body is not None:
        details = body.model_dump()
        if not db.presses.update_one({"id": press_id, "status": "pending"}, {"$set": details}).matched_count:
            raise HTTPException(409, "This press was decided on just now. Reload to see the answer.")
        audit.record(request, "press.correct", f"press:{press_id}/vendor:{press['vendor_id']}",
                     before={k: press.get(k) for k in details}, after=details)
        return _row({**press, **details})
    if press["status"] != "rejected":
        raise HTTPException(409, "Only a press that was not approved can be sent again")
    changes = {"status": "pending", "decision_note": None, "decided_at": None, "decided_by": None,
               "previous_decision_note": press.get("decision_note"), "resubmitted_at": datetime.utcnow()}
    if body is not None:
        changes.update(body.model_dump())
    db.presses.update_one({"id": press_id}, {"$set": changes})
    audit.record(request, "press.resubmit", f"press:{press_id}/vendor:{press['vendor_id']}", before={"status": "rejected", "note": press.get("decision_note")},
                 after={"status": "pending", "name": changes.get("name", press["name"])})
    return _row({**press, **changes})


@router.get("/api/vendor/team")
def vendor_team(request: Request):
    account = authz.require_vendor(request, "team:manage")
    rows = sorted(get_db().accounts.find({"vendor_id": account["vendor_id"]}, {"_id": 0}), key=lambda a: a["created_at"])
    return [_team_row(a) for a in rows]


@router.post("/api/vendor/team")
def add_operator(body: OperatorBody, request: Request):
    account = authz.require_vendor(request, "team:manage")
    created = create_account(username=body.username, password=body.password, role=body.role, brand_id=None,
                             vendor_id=account["vendor_id"], name=body.name, created_by=account["id"])
    audit.record(request, "vendor.team.add", f"account:{created['id']}", after={"username": created["username"], "role": body.role})
    return _team_row(created)


@router.delete("/api/vendor/team/{aid}")
def remove_operator(aid: int, request: Request):
    account = authz.require_vendor(request, "team:manage")
    if account["id"] == aid:
        raise HTTPException(400, "You can't remove yourself")
    db = get_db()
    target = db.accounts.find_one({"id": aid, "vendor_id": account["vendor_id"]}, {"_id": 0})
    if not target:
        raise HTTPException(404, "Team member not found")
    if target["role"] == "vendor_admin" and db.accounts.count_documents(
            {"vendor_id": account["vendor_id"], "role": "vendor_admin", "id": {"$ne": aid},
             "status": {"$ne": "suspended"}}) == 0:
        raise HTTPException(409, "A vendor needs at least one admin")
    db.accounts.delete_one({"id": aid})
    db.sessions.delete_many({"account_id": aid})
    audit.record(request, "vendor.team.remove", f"account:{aid}", before={"username": target["username"], "role": target["role"]})
    return {"ok": True}
