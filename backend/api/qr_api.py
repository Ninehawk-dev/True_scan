"""The page behind the QR printed on a label: GET what is known about a token, and record that someone looked.

A QR code can be copied by anyone with a phone, so this page never says "genuine". It says what the platform
knows about the label the QR names: that it was issued, for which product and batch, whether it has been
withdrawn, and how often it has been checked. The camera scan of the SecureCode pattern is a further check
that a QR alone cannot give; the shopper app offers it next to this answer. How well it separates an original
from a copy is still being measured, so nothing here claims it does.

Public, like a scan: auth.py lets POST /api/q/* through without a sign-in and limits it per address. The checks are kept in their own collection
(`qr_scans`) and do not feed the pattern-verdict statistics, which would otherwise read every QR look as a
"could not verify".
"""
from datetime import datetime
from typing import Optional

from fastapi import APIRouter, Request
from pydantic import BaseModel, ConfigDict, Field

import codes
from api.brand_api import brand_name_for, clean_location
from database import get_db, get_next_id

router = APIRouter()


class QrCheck(BaseModel):
    """Where the check happened, as the shopper app collects it. All optional: location is never required."""
    model_config = ConfigDict(str_strip_whitespace=True)
    lat: Optional[float] = None
    lng: Optional[float] = None
    accuracy_m: Optional[float] = None
    location_status: str = Field("unknown", max_length=20)


def _state(pattern: dict) -> str:
    status = pattern.get("status")
    if status in codes.DEACTIVATED:
        return "withdrawn"
    if status in codes.PENDING:
        return "not_active"      # the same answer the camera check gives until the printer declares it printed
    if status == codes.FLAGGED:
        return "flagged"
    return "registered"


@router.post("/api/q/{token}")
def check_qr(token: str, body: QrCheck, request: Request):
    pattern = codes.find_by_token(token)
    if not pattern:
        # Nothing is recorded for a token we never issued: it would only let strangers fill the database.
        return {"state": "not_registered"}
    db = get_db()
    location, location_status = clean_location(body.lat, body.lng, body.accuracy_m, body.location_status)
    state = _state(pattern)
    before = db.verifications.count_documents({"pattern_id": pattern["id"]}) + db.qr_scans.count_documents({"pattern_id": pattern["id"]})
    db.qr_scans.insert_one({
        "id": get_next_id("qr_scans"), "pattern_id": pattern["id"], "brand_id": pattern.get("brand_id"),
        "location": location, "location_status": location_status, "state": state, "created_at": datetime.utcnow(),
    })
    product = pattern.get("product") or {}
    return {
        "state": state,
        "serial": pattern.get("serial_number"),
        "product": {k: product.get(k) for k in ("name", "brand", "volume", "batch_no", "mfg_date", "expiry_date", "mrp", "origin",
                                                "description", "fssai_license")} if product else None,
        "brand_name": brand_name_for(pattern),
        # Includes this check: 1 means nobody had looked at this label before.
        "times_checked": before + 1,
        "first_check": before == 0,
        "location_status": location_status,
    }
