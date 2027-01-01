"""Batch recalls: a brand marks a batch as recalled, and shoppers scanning it are told.

Added alongside verification, not inside it: /api/verify is untouched and knows nothing about
recalls. The scanner asks this module separately after a genuine result, so a recall can never
change, delay or break a verification.

The shopper-facing wording lives here so it reads the same for every brand. A brand writes only
the reason, and picks what shoppers should do from a fixed set.
"""
from datetime import date, datetime
from typing import Literal, Optional

from fastapi import APIRouter, HTTPException, Query, Request
from pydantic import BaseModel, ConfigDict, Field, model_validator

import audit
from auth import current_account
from api.brand_api import brand_scope, require_brand_admin
from database import get_db, get_next_id

router = APIRouter()

# The most serious first. When a label is covered by more than one recall, shoppers read the first of these
# that applies: a later quality notice must never hide "Don't use this product".
SEVERITIES = ("safety", "withdrawal", "quality")

# What was recalled, in one word: a whole batch or product, or single packs.
WHAT = {"batch": "batch", "product": "product", "serials": "pack"}

# Fixed headings: the brand supplies the reason, never the alarm.
HEADLINES = {
    "safety": "Don't use this product",
    "quality": "A notice about this {what}",
    "withdrawal": "This {what} is no longer sold",
}

# What shoppers should do, in wording that stays the same across brands.
ACTIONS = {
    "return_refund": "stop using it, keep the pack, and return it to where you bought it for a refund.",
    "contact_replacement": "contact {brand} for a replacement.",
    "stop_dispose": "stop using it and dispose of it safely.",
    "contact_brand": "contact {brand} before using it.",
    "none_needed": "nothing, if you have already used it. Contact {brand} if you still have an unopened pack.",
}


def _iso(value):
    return value.isoformat() if hasattr(value, "isoformat") else value


class Scope(BaseModel):
    """Which labels a recall covers."""
    model_config = ConfigDict(str_strip_whitespace=True)

    kind: Literal["batch", "serials", "product"]
    product_name: Optional[str] = Field(None, max_length=200)
    batch_no: Optional[str] = Field(None, max_length=100)
    from_serial: Optional[str] = Field(None, max_length=60)
    to_serial: Optional[str] = Field(None, max_length=60)

    @model_validator(mode="after")
    def _complete(self):
        if self.kind == "batch" and not self.batch_no:
            raise ValueError("a batch recall needs the batch number")
        if self.kind == "product" and not self.product_name:
            raise ValueError("a product recall needs the product name")
        if self.kind == "serials" and not (self.from_serial and self.to_serial):
            raise ValueError("a serial recall needs the first and last serial")
        if self.kind == "serials" and self.from_serial.upper() > self.to_serial.upper():
            raise ValueError("the first serial must come before the last")
        return self


class RecallBody(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True)

    severity: Literal["safety", "quality", "withdrawal"]
    scope: Scope
    # The brand's own sentence on why. Shown as theirs, so it stays plain and specific.
    reason: str = Field(min_length=10, max_length=200)
    action: Literal["return_refund", "contact_replacement", "stop_dispose", "contact_brand", "none_needed"]
    contact_label: Optional[str] = Field(None, max_length=60)
    contact_url: Optional[str] = Field(None, max_length=300, pattern=r"^(https://\S+|mailto:\S+|tel:\+?[\d\s-]+)$")
    notice_url: Optional[str] = Field(None, max_length=300, pattern=r"^https://\S+$")
    recalled_on: Optional[date] = None


class RecallPatch(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True)

    reason: Optional[str] = Field(None, min_length=10, max_length=200)
    action: Optional[Literal["return_refund", "contact_replacement", "stop_dispose", "contact_brand", "none_needed"]] = None
    contact_label: Optional[str] = Field(None, max_length=60)
    contact_url: Optional[str] = Field(None, max_length=300, pattern=r"^(https://\S+|mailto:\S+|tel:\+?[\d\s-]+)$")
    notice_url: Optional[str] = Field(None, max_length=300, pattern=r"^https://\S+$")
    status: Optional[Literal["active", "closed"]] = None


def _scope_label(scope: dict) -> str:
    if scope["kind"] == "batch":
        return f"batch {scope['batch_no']}"
    if scope["kind"] == "product":
        return scope["product_name"] or "this product"
    if scope["from_serial"] == scope["to_serial"]:
        return f"code {scope['from_serial']}"
    return f"serials {scope['from_serial']} to {scope['to_serial']}"


def _covers(scope: dict, pattern: dict) -> bool:
    """Whether a recall's scope covers one label. Capitals never matter: a recall typed in small letters
    must reach the same packs."""
    product = pattern.get("product") or {}
    if scope["kind"] == "product":
        return (product.get("name") or "").strip().lower() == (scope.get("product_name") or "").strip().lower()
    if scope["kind"] == "batch":
        if (product.get("batch_no") or "").strip().lower() != (scope.get("batch_no") or "").strip().lower():
            return False
        wanted = (scope.get("product_name") or "").strip().lower()
        return not wanted or (product.get("name") or "").strip().lower() == wanted
    serial = (pattern.get("serial_number") or "").upper()
    return bool(serial) and scope["from_serial"].strip().upper() <= serial <= scope["to_serial"].strip().upper()


def _recall_out(recall: dict) -> dict:
    return {k: _iso(v) for k, v in recall.items() if k != "_id"} | {"scope_label": _scope_label(recall["scope"])}


def _audit(recall: dict, what: str, request: Request, detail: Optional[dict] = None) -> None:
    """Recalls are legally sensitive: every change is kept, and nothing here is ever edited. It also goes to
    the activity log, where the brand looks for who did what."""
    account = current_account(request) or {}
    get_db().recall_events.insert_one({
        "id": get_next_id("recall_events"), "recall_id": recall["id"], "what": what,
        "by": account.get("username"), "detail": detail or {}, "at": datetime.utcnow(),
    })
    audit.record(request, f"recall.{what}", f"brand:{recall['brand_id']}/recall:{recall['id']}",
                 after={"covers": _scope_label(recall["scope"]), "severity": recall["severity"]})


# ── Brand side ────────────────────────────────────────────────────────────

def _brand_labels(brand_id: int) -> list[dict]:
    """What _covers needs to know about each of a brand's labels."""
    return list(get_db().patterns.find({"brand_id": brand_id}, {"_id": 0, "product": 1, "serial_number": 1}))


@router.get("/api/brand/recalls")
def list_recalls(request: Request, brand_id: Optional[int] = Query(None)):
    scope = brand_scope(request, "labels", brand_id)
    recalls = sorted(get_db().recalls.find({"brand_id": scope}, {"_id": 0}), key=lambda r: r["created_at"], reverse=True)
    labels = _brand_labels(scope) if recalls else []
    return [_recall_out(r) | {"labels": sum(_covers(r["scope"], p) for p in labels)} for r in recalls]


@router.post("/api/brand/recalls")
def create_recall(body: RecallBody, request: Request, brand_id: Optional[int] = Query(None)):
    """Publish a recall. Shoppers scanning a covered label see it on their next scan."""
    scope = require_brand_admin(request, brand_id)
    db = get_db()
    covers = body.scope.model_dump(mode="json")
    # A mistyped batch or serial would publish a recall no shopper ever sees, and nobody would notice.
    covered = sum(_covers(covers, p) for p in _brand_labels(scope))
    if not covered:
        raise HTTPException(422, "None of your labels match this. Check the batch, product or serial numbers.")
    recall = {
        "id": get_next_id("recalls"), "brand_id": scope, "severity": body.severity,
        "scope": covers, "reason": body.reason, "action": body.action,
        "contact_label": body.contact_label, "contact_url": body.contact_url, "notice_url": body.notice_url,
        "recalled_on": (body.recalled_on or date.today()).isoformat(), "status": "active", "seen": 0,
        "created_at": datetime.utcnow(), "created_by": current_account(request)["username"], "closed_at": None,
    }
    db.recalls.insert_one(dict(recall))
    _audit(recall, "published", request, {"severity": body.severity, "scope": recall["scope"]})
    return _recall_out(recall) | {"labels": covered}


@router.patch("/api/brand/recalls/{rid}")
def update_recall(rid: int, body: RecallPatch, request: Request, brand_id: Optional[int] = Query(None)):
    scope = require_brand_admin(request, brand_id)
    db = get_db()
    recall = db.recalls.find_one({"id": rid, "brand_id": scope}, {"_id": 0})
    if not recall:
        raise HTTPException(404, "Recall not found")
    changes = body.model_dump(mode="json", exclude_unset=True)
    what = "changed"
    if changes.get("status") == "closed" and recall["status"] != "closed":
        changes["closed_at"], what = datetime.utcnow(), "closed"
    if changes.get("status") == "active":
        changes["closed_at"] = None
        what = "reopened" if recall["status"] == "closed" else what
    if changes:
        db.recalls.update_one({"id": rid}, {"$set": changes})
        _audit(recall, what, request, changes)
    return _recall_out({**recall, **changes}) | {"labels": sum(_covers(recall["scope"], p) for p in _brand_labels(scope))}


@router.get("/api/brand/recalls/{rid}/events")
def recall_events(rid: int, request: Request, brand_id: Optional[int] = Query(None)):
    """Who published or changed this recall, and when."""
    scope = brand_scope(request, "labels", brand_id)
    if not get_db().recalls.find_one({"id": rid, "brand_id": scope}):
        raise HTTPException(404, "Recall not found")
    events = sorted(get_db().recall_events.find({"recall_id": rid}, {"_id": 0}), key=lambda e: e["at"], reverse=True)
    return [{k: _iso(v) for k, v in e.items()} for e in events]


@router.get("/api/brand/recalls/{rid}/labels")
def recall_labels(rid: int, request: Request, brand_id: Optional[int] = Query(None)):
    """How many of the brand's labels this recall covers, and how many have been scanned."""
    scope = brand_scope(request, "labels", brand_id)
    db = get_db()
    recall = db.recalls.find_one({"id": rid, "brand_id": scope}, {"_id": 0})
    if not recall:
        raise HTTPException(404, "Recall not found")
    covered = [p for p in db.patterns.find({"brand_id": scope}, {"_id": 0}) if _covers(recall["scope"], p)]
    ids = {p["id"] for p in covered}
    scanned = {v.get("pattern_id") for v in db.verifications.find({"brand_id": scope}, {"_id": 0, "pattern_id": 1})
               if v.get("pattern_id") in ids}
    return {"labels": len(covered), "labels_scanned": len(scanned), "shoppers_told": recall.get("seen", 0)}


# ── What a shopper sees ───────────────────────────────────────────────────

@router.get("/api/recalls/for-label")
def recall_for_label(serial: str = Query(..., max_length=60), count: bool = Query(True)):
    """The most serious active recall covering this label (the latest of those), in the words shoppers see.
    Public, like a scan."""
    db = get_db()
    pattern = db.patterns.find_one({"serial_number": serial}, {"_id": 0})
    if not pattern:
        return {"recall": None}
    brand = db.brands.find_one({"id": pattern.get("brand_id")}, {"_id": 0, "name": 1}) or {}
    brand_name = brand.get("name") or "the brand"
    active = sorted(db.recalls.find({"brand_id": pattern.get("brand_id"), "status": "active"}, {"_id": 0}),
                    key=lambda r: r["created_at"], reverse=True)
    for recall in sorted(active, key=lambda r: SEVERITIES.index(r["severity"])):
        if not _covers(recall["scope"], pattern):
            continue
        if count:
            db.recalls.update_one({"id": recall["id"]}, {"$inc": {"seen": 1}})
        what = WHAT[recall["scope"]["kind"]]
        return {"recall": {
            "id": recall["id"],
            "severity": recall["severity"],
            "headline": HEADLINES[recall["severity"]].format(what=what),
            "verified_line": f"{brand_name} has recalled this {what}.",
            "reason": recall["reason"],
            "action": ACTIONS[recall["action"]].format(brand=brand_name),
            "scope_label": _scope_label(recall["scope"]),
            "serial": serial,
            "recalled_on": recall["recalled_on"],
            "brand_name": brand_name,
            "contact_label": recall.get("contact_label") or f"Contact {brand_name}",
            "contact_url": recall.get("contact_url"),
            "notice_url": recall.get("notice_url"),
        }}
    return {"recall": None}
