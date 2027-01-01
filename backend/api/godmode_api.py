"""Godmode-only platform API: brands and every account. The auth middleware already
restricts these paths to Godmode; nothing here is reachable by brand accounts.

Brand and vendor records, oversight, security and system pages are in platform_api.py."""
from datetime import datetime, timedelta
from typing import Optional

from fastapi import APIRouter, HTTPException, Request
from pydantic import BaseModel, ConfigDict, Field

import audit
from auth import PERMISSIONS, create_account
from database import get_db, get_next_id

router = APIRouter()


def _iso(value):
    return value.isoformat() if hasattr(value, "isoformat") else value


def clean_name(name: str) -> str:
    """One space between words, so "Sunrise  Snacks" can't stand beside "Sunrise Snacks" and look the same."""
    return " ".join(name.split())


def count_by(collection, key, match: Optional[dict] = None) -> dict:
    """{value: how many documents} computed in the database, so a big collection is never pulled into Python."""
    pipeline = ([{"$match": match}] if match else []) + [{"$group": {"_id": key, "n": {"$sum": 1}}}]
    return {row["_id"]: row["n"] for row in collection.aggregate(pipeline)}


def guard_last_admin(target: dict) -> None:
    """A brand or vendor must always keep one *active* admin: refuse to suspend or remove the last."""
    db = get_db()
    role = target.get("role")
    if role == "brand_admin":
        scope = {"brand_id": target["brand_id"]}
    elif role == "vendor_admin":
        scope = {"vendor_id": target["vendor_id"]}
    else:
        return
    others = db.accounts.count_documents({**scope, "role": role, "id": {"$ne": target["id"]}, "status": {"$ne": "suspended"}})
    if others == 0:
        raise HTTPException(409, "That is the only active admin. Add another admin first, so the organisation is never locked out.")


@router.get("/api/godmode/brands")
def list_brands():
    db = get_db()
    since = datetime.utcnow() - timedelta(days=30)
    labels = count_by(db.patterns, "$brand_id")
    scans = count_by(db.verifications, "$brand_id", {"created_at": {"$gte": since}})
    members = count_by(db.accounts, "$brand_id", {"role": "brand_member"})
    engaged = count_by(db.engagements, "$brand_id", {"status": "active"})
    # Suspended people don't count as admins: a brand whose only admin is suspended is stuck all the same.
    active_admins = count_by(db.accounts, "$brand_id", {"role": "brand_admin", "status": {"$ne": "suspended"}})
    brands = sorted(db.brands.find({}, {"_id": 0}), key=lambda b: b["created_at"])
    return [{"id": b["id"], "name": b["name"], "sample": bool(b.get("sample")), "created_at": _iso(b["created_at"]),
             "status": b.get("status", "active"),
             "labels": labels.get(b["id"], 0), "scans_30d": scans.get(b["id"], 0),
             "admins": active_admins.get(b["id"], 0),
             "members": members.get(b["id"], 0),
             "vendors": engaged.get(b["id"], 0)} for b in brands]


class BrandBody(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True)

    name: str = Field(min_length=1, max_length=80)
    admin_username: str = Field(min_length=3, max_length=254, pattern=r"^[^\s]+$")
    admin_name: Optional[str] = Field(None, max_length=120)
    admin_password: str = Field(min_length=10, max_length=200)


@router.post("/api/godmode/brands")
def create_brand(body: BrandBody, request: Request):
    db = get_db()
    name = clean_name(body.name)
    if any(clean_name(b["name"]).lower() == name.lower() for b in db.brands.find({}, {"_id": 0, "name": 1})):
        raise HTTPException(409, "A brand with that name already exists")
    brand = {"id": get_next_id("brands"), "name": name, "sample": False, "status": "active", "created_at": datetime.utcnow()}
    admin = create_account(username=body.admin_username, password=body.admin_password, role="brand_admin",
                           brand_id=brand["id"], name=body.admin_name, permissions=list(PERMISSIONS), created_by="godmode")
    db.brands.insert_one(dict(brand))
    audit.record(request, "brand.create", f"brand:{brand['id']}", after={"name": name, "admin": admin["username"]})
    return {"brand": {**brand, "created_at": _iso(brand["created_at"])}, "admin": admin}


@router.get("/api/godmode/accounts")
def list_accounts():
    db = get_db()
    brands = {b["id"]: b for b in db.brands.find({}, {"_id": 0, "id": 1, "name": 1, "status": 1})}
    accounts = sorted(db.accounts.find({}, {"_id": 0}), key=lambda a: a["created_at"])
    vendors = {v["id"]: v for v in db.vendors.find({}, {"_id": 0, "id": 1, "name": 1, "status": 1})}

    def org(a: dict) -> dict:
        return brands.get(a.get("brand_id")) or vendors.get(a.get("vendor_id")) or {}

    return [{"id": a["id"], "username": a["username"], "name": a.get("name"), "company": a.get("company"),
             "role": a["role"], "brand_id": a.get("brand_id"), "brand": brands.get(a.get("brand_id"), {}).get("name"),
             "vendor_id": a.get("vendor_id"), "vendor": vendors.get(a.get("vendor_id"), {}).get("name"),
             # Nobody in a suspended organisation can sign in, whatever their own account says.
             "org_status": org(a).get("status", "active"),
             "mfa_enrolled": bool(a.get("totp_enrolled")), "status": a.get("status", "active"),
             "must_change_password": bool(a.get("must_change_password")),
             "permissions": a.get("permissions", []), "created_at": _iso(a["created_at"])} for a in accounts]


@router.delete("/api/godmode/accounts/{aid}")
def delete_account(aid: int, request: Request):
    db = get_db()
    target = db.accounts.find_one({"id": aid})
    if not target:
        raise HTTPException(404, "Account not found")
    guard_last_admin(target)
    db.accounts.delete_one({"id": aid})
    db.sessions.delete_many({"account_id": aid})
    audit.record(request, "account.delete", audit.account_target(target), before={"username": target["username"], "role": target["role"]})
    return {"ok": True}
