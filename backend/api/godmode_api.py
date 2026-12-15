"""Godmode-only platform API: brands and every account. The auth middleware already
restricts these paths to Godmode; nothing here is reachable by brand accounts."""
from collections import defaultdict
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


@router.get("/api/godmode/brands")
def list_brands():
    db = get_db()
    since = datetime.utcnow() - timedelta(days=30)
    labels, scans = defaultdict(int), defaultdict(int)
    for pattern in db.patterns.find({}, {"_id": 0, "brand_id": 1}):
        labels[pattern.get("brand_id")] += 1
    for scan in db.verifications.find({}, {"_id": 0, "brand_id": 1, "created_at": 1}):
        if scan.get("created_at") and scan["created_at"] >= since:
            scans[scan.get("brand_id")] += 1
    people = defaultdict(lambda: defaultdict(int))
    for account in db.accounts.find({}, {"_id": 0, "brand_id": 1, "role": 1}):
        people[account.get("brand_id")][account.get("role")] += 1
    brands = sorted(db.brands.find({}, {"_id": 0}), key=lambda b: b["created_at"])
    return [{"id": b["id"], "name": b["name"], "sample": bool(b.get("sample")), "created_at": _iso(b["created_at"]),
             "labels": labels[b["id"]], "scans_30d": scans[b["id"]], "admins": people[b["id"]]["brand_admin"],
             "members": people[b["id"]]["brand_member"],
             "vendors": db.engagements.count_documents({"brand_id": b["id"], "status": "active"})} for b in brands]


class BrandBody(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True)

    name: str = Field(min_length=1, max_length=80)
    admin_username: str = Field(min_length=3, max_length=254, pattern=r"^[^\s]+$")
    admin_name: Optional[str] = Field(None, max_length=120)
    admin_password: str = Field(min_length=10, max_length=200)


@router.post("/api/godmode/brands")
def create_brand(body: BrandBody, request: Request):
    db = get_db()
    if any(b["name"].lower() == body.name.lower() for b in db.brands.find({}, {"_id": 0, "name": 1})):
        raise HTTPException(409, "A brand with that name already exists")
    brand = {"id": get_next_id("brands"), "name": body.name, "sample": False, "created_at": datetime.utcnow()}
    admin = create_account(username=body.admin_username, password=body.admin_password, role="brand_admin",
                           brand_id=brand["id"], name=body.admin_name, permissions=list(PERMISSIONS), created_by="godmode")
    db.brands.insert_one(dict(brand))
    audit.record(request, "brand.create", f"brand:{brand['id']}", after={"name": body.name, "admin": admin["username"]})
    return {"brand": {**brand, "created_at": _iso(brand["created_at"])}, "admin": admin}


@router.get("/api/godmode/accounts")
def list_accounts():
    db = get_db()
    brand_names = {b["id"]: b["name"] for b in db.brands.find({}, {"_id": 0, "id": 1, "name": 1})}
    accounts = sorted(db.accounts.find({}, {"_id": 0}), key=lambda a: a["created_at"])
    vendor_names = {v["id"]: v["name"] for v in db.vendors.find({}, {"_id": 0, "id": 1, "name": 1})}
    return [{"id": a["id"], "username": a["username"], "name": a.get("name"), "company": a.get("company"),
             "role": a["role"], "brand_id": a.get("brand_id"), "brand": brand_names.get(a.get("brand_id")),
             "vendor_id": a.get("vendor_id"), "vendor": vendor_names.get(a.get("vendor_id")),
             "mfa_enrolled": bool(a.get("totp_enrolled")),
             "permissions": a.get("permissions", []), "created_at": _iso(a["created_at"])} for a in accounts]


@router.delete("/api/godmode/accounts/{aid}")
def delete_account(aid: int, request: Request):
    db = get_db()
    target = db.accounts.find_one({"id": aid})
    if not target:
        raise HTTPException(404, "Account not found")
    db.accounts.delete_one({"id": aid})
    db.sessions.delete_many({"account_id": aid})
    audit.record(request, "account.delete", f"account:{aid}", before={"username": target["username"], "role": target["role"]})
    return {"ok": True}
