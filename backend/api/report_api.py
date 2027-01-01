"""A shopper's report about a product: taking it in, its photos, and the ones no brand can be found for.

A report about a label we know goes to that label's brand (api/brand_api.py lists those). Anyone can also
report a product whose code we don't know, and those are often the ones that matter most: they are kept
without a brand and TrueScan staff read them here, and can pass one on to the brand it is about.

Photos are made smaller, written again as plain JPEG (which drops the place and the phone a camera writes
into its files) and kept on this server's own disk. They are only ever sent to someone allowed to read the
report.
"""
import base64
import binascii
import io
import logging
import os
import shutil
import tempfile
from datetime import datetime
from typing import Annotated, Literal, Optional

from fastapi import APIRouter, HTTPException, Request
from fastapi.responses import FileResponse
from pydantic import BaseModel, ConfigDict, Field

import audit
import codes
import config
from api.brand_api import brand_scope
from database import get_db, get_next_id, keep_private_file, private_file_path

logger = logging.getLogger("uvicorn.error")
router = APIRouter()

MAX_PHOTOS = 3
MAX_PHOTO_CHARS = 4_000_000       # one photo as base64: about 3 MB, far more than the app's smaller copy needs
MAX_PHOTO_PIXELS = 40_000_000
PHOTO_SIDE = 1600
# This endpoint is open to everyone, so photos stop being kept long before they could fill the disk that the
# print files and the artwork also need. The report itself is always saved.
MIN_FREE_BYTES = 1024 ** 3


class ReportCreate(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True)

    code: Optional[str] = Field(None, max_length=100)
    # In the shopper's own words, asked when the code is not one we know.
    product: Optional[str] = Field(None, max_length=200)
    issue_type: str = Field(min_length=1, max_length=40)
    store: Optional[str] = Field(None, max_length=200)
    notes: Optional[str] = Field(None, max_length=2000)
    photos: list[Annotated[str, Field(max_length=MAX_PHOTO_CHARS)]] = Field(default_factory=list, max_length=MAX_PHOTOS)


def _plain_jpeg(data: str) -> bytes:
    """One sent photo as a smaller JPEG with nothing in it but the picture."""
    from PIL import Image, ImageOps
    try:
        with Image.open(io.BytesIO(base64.b64decode(data.split(",", 1)[-1], validate=True))) as photo:
            if photo.size[0] * photo.size[1] > MAX_PHOTO_PIXELS:
                raise ValueError("too many pixels")
            picture = ImageOps.exif_transpose(photo).convert("RGB")
            picture.thumbnail((PHOTO_SIDE, PHOTO_SIDE))
            out = io.BytesIO()
            picture.save(out, "JPEG", quality=82)
            return out.getvalue()
    except (binascii.Error, ValueError, OSError, SyntaxError, Image.DecompressionBombError) as exc:
        raise HTTPException(422, "One of the photos couldn't be opened. Remove it, or choose another, and send again.") from exc


def _keep_photos(ref: str, photos: list[bytes]) -> list[str]:
    """Where each photo is kept. A full or broken disk loses the photos, never the report."""
    kept: list[str] = []
    try:
        if photos and shutil.disk_usage(config.DATA_DIR).free < MIN_FREE_BYTES:
            raise OSError("not enough free disk space for report photos")
        for n, photo in enumerate(photos, start=1):
            with tempfile.NamedTemporaryFile(suffix=".jpg", delete=False, dir=config.DATA_DIR) as tmp:
                tmp.write(photo)
            try:
                kept.append(keep_private_file(tmp.name, "reports", f"{ref}-{n}.jpg")["secure_url"])
            finally:
                os.remove(tmp.name)
    except OSError as exc:
        logger.warning("Photos of report %s not kept: %s", ref, exc)
    return kept


@router.post("/api/reports")
def create_report(body: ReportCreate):
    """A shopper's report. Returns the reference shown to them, and how many of their photos were kept."""
    db = get_db()
    photos = [_plain_jpeg(p) for p in body.photos]
    rid = get_next_id("reports")
    ref = f"TS-RP-{rid:05d}"
    # Link the report to its label's brand so it shows on that brand's dashboard.
    # The shopper app writes every code in capitals, and a serial may hold small letters.
    pattern = codes.find_by_serial(body.code, {"_id": 0, "id": 1, "brand_id": 1})
    kept = _keep_photos(ref, photos)
    db.reports.insert_one({"id": rid, "ref": ref, **body.model_dump(exclude={"photos"}), "photos": kept, "status": "new",
                           "pattern_id": pattern["id"] if pattern else None,
                           "brand_id": pattern.get("brand_id") if pattern else None,
                           "created_at": datetime.utcnow()})
    return {"ref": ref, "photos": len(kept), "to_brand": bool(pattern and pattern.get("brand_id"))}


def report_row(r: dict) -> dict:
    """One report as the brand and the staff read it."""
    return {"id": r["id"], "ref": r.get("ref"), "code": r.get("code"), "product": r.get("product"), "issue_type": r.get("issue_type"),
            "store": r.get("store"), "notes": r.get("notes"), "photos": len(r.get("photos") or []), "status": r.get("status", "new"),
            "created_at": r["created_at"].isoformat()}


def _photo(report: Optional[dict], n: int) -> FileResponse:
    photos = (report or {}).get("photos") or []
    if not 1 <= n <= len(photos):
        raise HTTPException(404, "Photo not found")
    path = private_file_path(photos[n - 1])
    if not os.path.isfile(path):
        raise HTTPException(404, "This photo is no longer on the server")
    return FileResponse(path, media_type="image/jpeg", headers={"Cache-Control": "private, no-store"})


@router.get("/api/brand/reports/{rid}/photos/{n}")
def brand_report_photo(rid: int, n: int, request: Request, brand_id: Optional[int] = None):
    scope = brand_scope(request, "scans", brand_id)
    return _photo(get_db().reports.find_one({"id": rid, "brand_id": scope}, {"_id": 0}), n)


# ── Reports no brand could be found for (TrueScan staff; the sign-in check keeps others out) ──

def _unplaced(rid: int) -> dict:
    report = get_db().reports.find_one({"id": rid, "brand_id": None}, {"_id": 0})
    if not report:
        raise HTTPException(404, "Report not found")
    return report


@router.get("/api/godmode/reports")
def unplaced_reports():
    """The reports with no brand, the newest first."""
    return [report_row(r) for r in sorted(get_db().reports.find({"brand_id": None}, {"_id": 0}), key=lambda r: r["created_at"], reverse=True)[:200]]


@router.get("/api/godmode/reports/{rid}/photos/{n}")
def unplaced_report_photo(rid: int, n: int):
    return _photo(_unplaced(rid), n)


class ReportPatch(BaseModel):
    status: Optional[Literal["new", "investigating", "closed"]] = None
    brand_id: Optional[int] = None


@router.patch("/api/godmode/reports/{rid}")
def update_unplaced_report(rid: int, body: ReportPatch, request: Request):
    """Close it, or pass it on to the brand it is about. Passed on, it is that brand's to answer."""
    db = get_db()
    report = _unplaced(rid)
    changes = body.model_dump(exclude_none=True)
    if not changes:
        return report_row(report)
    if body.brand_id is not None and not db.brands.find_one({"id": body.brand_id}, {"_id": 0, "id": 1}):
        raise HTTPException(404, "Brand not found")
    db.reports.update_one({"id": rid}, {"$set": changes})
    target = f"brand:{body.brand_id}/report:{rid}" if body.brand_id is not None else f"report:{rid}"
    audit.record(request, "report.pass_on" if body.brand_id is not None else "report.status", target,
                 before={"status": report.get("status", "new")}, after=changes)
    return report_row({**report, **changes})
