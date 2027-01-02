"""Bulk labels on packaging artwork: brand artwork configurations, print jobs with their
lifecycle (offer, accept, download, declare, close), and the printing-vendor portal. Brand routes
need the "labels" permission; vendor routes only ever reach jobs assigned to that vendor's
organisation, and only while the brand still works with it (see authz.py)."""
import math
import os
import re
import secrets
import shutil
import tempfile
import zipfile
from datetime import date, datetime
from typing import Literal, Optional

from fastapi import APIRouter, File, Form, HTTPException, Query, Request, UploadFile
from fastapi.responses import FileResponse
from starlette.background import BackgroundTask
from pydantic import BaseModel, ConfigDict, Field, ValidationError

import audit
import authz
import codes
import config
import matrix_keys
import mfa
from artwork import (MAX_ARTWORK_BYTES, MIN_GUTTER_MM, MIN_MARGIN_MM, MIN_QR_MM, PAPERS, PATTERN_SIZES_MM, PROOF_TOKEN, QUIET_MM,
                     build_print_pdf, build_sheet_pdf, describe_pdf, footprint_mm, has_corner_qr, sheet_defaults,
                     sheet_layout, short_link, validate_placement, with_resolved_qr)
from auth import current_account
from api.brand_api import _label_tools, brand_scope, require_brand_admin
from database import download_raw_file, get_db, get_next_id, reserve_ids, upload_raw_file

router = APIRouter()

DEFAULT_PATTERN_SIZE_MM = 7.5


def _iso(value):
    return value.isoformat() if hasattr(value, "isoformat") else value


# ── Artwork files ─────────────────────────────────────────────────────────

def _forget(path: str) -> None:
    try:
        os.remove(path)
    except OSError:
        pass


def _send_once(path: str, **kwargs) -> FileResponse:
    """Send a file made for this one download, then delete it. Print files carry live codes and
    were left on the server's permanent disk after every download."""
    return FileResponse(path, background=BackgroundTask(_forget, path), **kwargs)


async def _save_upload(file: UploadFile) -> str:
    if (file.content_type or "").lower() not in ("application/pdf", "application/x-pdf", "application/octet-stream") \
            and not (file.filename or "").lower().endswith(".pdf"):
        raise HTTPException(422, "Upload the packaging artwork as a PDF")
    tmp = tempfile.NamedTemporaryFile(suffix=".pdf", delete=False, dir=config.DATA_DIR)
    size = 0
    with tmp:
        while chunk := await file.read(1024 * 1024):
            size += len(chunk)
            if size > MAX_ARTWORK_BYTES:
                tmp.close()
                os.remove(tmp.name)
                raise HTTPException(413, "Artwork PDFs can be at most 25 MB")
            tmp.write(chunk)
    return tmp.name


def _store_artwork(path: str, filename: str) -> dict:
    try:
        pages = describe_pdf(path)
    except ValueError as exc:
        os.remove(path)
        raise HTTPException(422, str(exc))
    try:
        stored = upload_raw_file(path, folder="phonecdp/artwork", public_id=f"artwork_{secrets.token_hex(8)}.pdf")
    except RuntimeError as exc:
        raise HTTPException(502, str(exc))
    finally:
        os.remove(path)
    return {"artwork_url": stored["secure_url"], "artwork_public_id": stored["public_id"],
            "filename": filename, "pages": pages}


def _artwork_to_temp(config_doc: dict) -> str:
    tmp = tempfile.NamedTemporaryFile(suffix=".pdf", delete=False, dir=config.DATA_DIR)
    tmp.close()
    try:
        download_raw_file(config_doc["artwork_public_id"], config_doc["artwork_url"], tmp.name)
    except Exception as exc:
        os.remove(tmp.name)
        raise HTTPException(502, f"Couldn't read the artwork PDF back from storage ({exc}). Upload it again.")
    return tmp.name


def _config_out(doc: dict) -> dict:
    sheet = {**sheet_defaults(), **(doc.get("sheet") or {})}
    page = doc["pages"][min(doc["placement"].get("page", 0), len(doc["pages"]) - 1)]
    return {k: _iso(v) for k, v in doc.items() if k not in ("_id", "artwork_public_id")} | \
        {"quiet_mm": QUIET_MM, "footprint_mm": {str(s): {"with_white_margin": round(footprint_mm(s, True), 2),
                                                        "without": round(footprint_mm(s, False), 2)}
                                                for s in PATTERN_SIZES_MM},
         "sheet": sheet, "papers": {name: list(size) for name, size in PAPERS.items()},
         "layout": sheet_layout(sheet, page, doc["placement"])}


class SeamBand(BaseModel):
    """Where the seal band sits on the artwork, and how big it is.

    Sized to the artwork rather than fixed: the drawing adapts, fitting more bars across a
    wider band. The fold runs across the middle of the height, and the band only has to be
    placed so the pack's opening falls somewhere inside it — the check finds the fold from
    the bars themselves rather than assuming it is at a set position.
    """
    x_mm: float = Field(ge=0)
    y_mm: float = Field(ge=0)
    width_mm: float = Field(gt=0, le=400)
    height_mm: float = Field(gt=0, le=400)


class QrSpec(BaseModel):
    """Where the QR code goes on the label. At least 12 mm: smaller ones fail on common phones
    once printed on a pack. The QR links to the verification page; it carries no secret that the
    scan itself doesn't also check.

    `joined` makes the QR one mark with the SecureCode: it sits on that side of the code, and its
    position and size are worked out by the server (artwork.joined_qr), not taken from here. "corner"
    is the small QR between a colour label's two grids (artwork.corner_qr); only that one may be
    smaller than 12 mm, which artwork.validate_placement checks."""
    x_mm: float = 0.0
    y_mm: float = 0.0
    size_mm: float = Field(MIN_QR_MM, gt=0, le=60)
    joined: Optional[Literal["left", "right", "above", "below", "corner"]] = None
    # "label": this label's own page, a different QR on every label. "common": just the scanner, the
    # same plain link on every label (artwork.common_link).
    link: Literal["label", "common"] = "label"


class Placement(BaseModel):
    page: int = Field(ge=0)
    x_mm: float = Field(ge=0)
    y_mm: float = Field(ge=0)
    size_mm: Literal[7.5, 15.0]
    rotation: Literal[0, 90, 180, 270] = 0
    # Off only when the artwork already has a white patch where the code goes.
    white_backing: bool = True
    # Absent on every artwork that doesn't carry a seal band, which renders exactly as before.
    seam: Optional[SeamBand] = None
    # Absent on every artwork that doesn't carry a QR, which renders exactly as before.
    qr: Optional[QrSpec] = None


class Sheet(BaseModel):
    """How many labels go on one printed sheet. The SecureCode is never scaled with them."""
    enabled: bool = False
    paper: Literal["A4", "A3", "Letter"] = "A4"
    orientation: Literal["portrait", "landscape"] = "portrait"
    margin_mm: float = Field(10.0, ge=MIN_MARGIN_MM, le=50)
    gutter_mm: float = Field(MIN_GUTTER_MM, ge=MIN_GUTTER_MM, le=60)
    columns: Optional[int] = Field(None, ge=1, le=50)
    rows: Optional[int] = Field(None, ge=1, le=50)
    crop_marks: bool = True


def _check_sheet(sheet: dict, doc: dict, placement: dict) -> None:
    if not sheet.get("enabled"):
        return
    if len(doc["pages"]) > 1:
        raise HTTPException(422, "Printing several labels per sheet needs single-page artwork. "
                                 "Export just the label page and upload that.")
    page = doc["pages"][placement["page"]]
    problem = sheet_layout(sheet, page, placement)["problem"]
    if problem:
        raise HTTPException(422, problem)


def _check_placement(placement: dict, pages: list[dict]) -> None:
    problem = validate_placement(placement, pages)
    if problem:
        raise HTTPException(422, problem)


def _brand_config(scope: int, cid: int) -> dict:
    doc = get_db().artwork_configs.find_one({"id": cid, "brand_id": scope}, {"_id": 0})
    if not doc:
        raise HTTPException(404, "Artwork configuration not found")
    return doc


@router.get("/api/brand/artwork")
def list_artwork(request: Request, brand_id: Optional[int] = Query(None)):
    scope = brand_scope(request, "labels", brand_id)
    db = get_db()
    docs = sorted(db.artwork_configs.find({"brand_id": scope}, {"_id": 0}), key=lambda d: d["updated_at"], reverse=True)
    # The open jobs made with each artwork. They keep their own copy, so whoever changes the artwork is told
    # where to change those.
    made: dict[int, list] = {}
    for job in db.print_jobs.find({"brand_id": scope, "status": {"$ne": "closed"}, "legacy": {"$ne": True}},
                                  {"_id": 0, "id": 1, "name": 1, "config_id": 1, "declarations": 1}).sort("id", -1):
        # A job the brand prints itself is never closed: it is done once every label is declared.
        if not job.get("declarations") or db.patterns.find_one({"print_job_id": job["id"], "status": {"$in": list(codes.PENDING)}}, {"_id": 1}):
            made.setdefault(job["config_id"], []).append({"id": job["id"], "name": job["name"]})
    return [_config_out(d) | {"open_jobs": made.get(d["id"], [])} for d in docs]


@router.post("/api/brand/artwork")
async def create_artwork(request: Request, name: str = Form(..., min_length=1, max_length=120),
                         file: UploadFile = File(...), brand_id: Optional[int] = Query(None)):
    scope = brand_scope(request, "labels", brand_id)
    stored = _store_artwork(await _save_upload(file), file.filename or "artwork.pdf")
    now = datetime.utcnow()
    doc = {"id": get_next_id("artwork_configs"), "brand_id": scope, "name": name.strip(), **stored,
           # 7.5 mm is the pattern size the product is built around (it prints on a home printer at
           # 600 dpi); 15 mm stays a choice for the brand.
           "placement": {"page": 0, "x_mm": 5.0, "y_mm": 5.0, "size_mm": DEFAULT_PATTERN_SIZE_MM, "rotation": 0, "white_backing": True},
           "sheet": sheet_defaults(),
           "created_at": now, "updated_at": now, "updated_by": current_account(request)["username"]}
    get_db().artwork_configs.insert_one(dict(doc))
    return _config_out(doc)


class ArtworkPatch(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True)
    name: Optional[str] = Field(None, min_length=1, max_length=120)
    placement: Optional[Placement] = None
    sheet: Optional[Sheet] = None


def _patch_changes(doc: dict, body: ArtworkPatch, who: str) -> dict:
    """What a patch changes in an artwork, checked against its pages. Nothing is written here."""
    changes = {}
    if body.name is not None:
        changes["name"] = body.name
    if body.placement is not None:
        placement = body.placement.model_dump()
        _check_placement(placement, doc["pages"])
        changes["placement"] = with_resolved_qr(placement)
    if body.sheet is not None:
        sheet = body.sheet.model_dump()
        _check_sheet(sheet, doc, changes.get("placement", doc["placement"]))
        changes["sheet"] = sheet
    return {**changes, "updated_at": datetime.utcnow(), "updated_by": who}


def _save_config(doc: dict, changes: dict) -> dict:
    """Keep the changes in the brand's own artwork record, for the jobs made from now on. A job from before jobs
    had their own copy still prints from the record, so it is given its copy first."""
    db = get_db()
    for job in db.print_jobs.find({"config_id": doc["id"], "status": {"$ne": "closed"}, "art": {"$exists": False}}, {"_id": 0, "id": 1}):
        _keep_art(job, doc)
    db.artwork_configs.update_one({"id": doc["id"]}, {"$set": changes})
    return _config_out({**doc, **changes})


@router.patch("/api/brand/artwork/{cid}")
def update_artwork(cid: int, body: ArtworkPatch, request: Request, brand_id: Optional[int] = Query(None)):
    scope = brand_scope(request, "labels", brand_id)
    if body.placement is not None:
        # Say so now, while the placement is being saved, not after a whole job form has been filled in.
        _ensure_qr_possible(body.placement.model_dump())
    doc = _brand_config(scope, cid)
    return _save_config(doc, _patch_changes(doc, body, current_account(request)["username"]))


async def _file_changes(doc: dict, file: UploadFile, who: str) -> dict:
    """What a new artwork file changes: the file, its pages, and the placement when the old one doesn't fit."""
    stored = _store_artwork(await _save_upload(file), file.filename or "artwork.pdf")
    placement = doc["placement"]
    if validate_placement(placement, stored["pages"]):
        placement = {**placement, "page": 0, "x_mm": 5.0, "y_mm": 5.0}
    return {**stored, "placement": placement, "updated_at": datetime.utcnow(), "updated_by": who}


@router.put("/api/brand/artwork/{cid}/file")
async def replace_artwork(cid: int, request: Request, file: UploadFile = File(...), brand_id: Optional[int] = Query(None)):
    scope = brand_scope(request, "labels", brand_id)
    doc = _brand_config(scope, cid)
    return _save_config(doc, await _file_changes(doc, file, current_account(request)["username"]))


@router.get("/api/brand/artwork/{cid}/file")
def artwork_file(cid: int, request: Request, brand_id: Optional[int] = Query(None)):
    doc = _brand_config(brand_scope(request, "labels", brand_id), cid)
    return _send_once(_artwork_to_temp(doc), media_type="application/pdf", filename=doc["filename"])


def _sample_code(label_format: str) -> dict:
    """A throwaway code nobody was issued, for a picture of what a label looks like."""
    colour = ({"label_format": matrix_keys.FORMAT, "matrix_key_version": matrix_keys.current_version()}
              if label_format == matrix_keys.FORMAT else {})
    return {"seed": secrets.randbelow(2 ** 31), "serial_number": "PROOF", "pattern_size": 512, "block_size": 16,
            "token": PROOF_TOKEN, "proof": True, **colour}


def _proof(doc: dict, label_format: str = matrix_keys.CLASSIC) -> FileResponse:
    """A one-unit print file with a throwaway sample code, so placement can be checked before printing."""
    artwork = _artwork_to_temp(doc)
    try:
        sheet = {**sheet_defaults(), **(doc.get("sheet") or {})}
        if sheet.get("enabled"):
            page = doc["pages"][doc["placement"].get("page", 0)]
            count = max(sheet_layout(sheet, page, doc["placement"])["per_sheet"], 1)
            out = build_sheet_pdf(artwork, doc["placement"], sheet, [_sample_code(label_format) for _ in range(count)])
        else:
            out = build_print_pdf(artwork, doc["placement"], [_sample_code(label_format)])
    finally:
        os.remove(artwork)
    return _send_once(out, media_type="application/pdf", filename=f"proof-{re.sub(r'[^A-Za-z0-9-]+', '-', doc['name'])}.pdf")


@router.get("/api/brand/artwork/{cid}/proof")
def artwork_proof(cid: int, request: Request, brand_id: Optional[int] = Query(None),
                  label_format: Literal["classic", "NH-C1"] = Query("classic")):
    doc = _brand_config(brand_scope(request, "labels", brand_id), cid)
    if label_format == matrix_keys.FORMAT:
        _ensure_colour_labels(request)
    return _proof(doc, label_format)


class ProofBody(BaseModel):
    placement: Optional[Placement] = None
    sheet: Optional[Sheet] = None
    label_format: Literal["classic", "NH-C1"] = "classic"


@router.post("/api/brand/artwork/{cid}/proof")
def artwork_proof_before_saving(cid: int, body: ProofBody, request: Request, brand_id: Optional[int] = Query(None)):
    """How the artwork would print with these settings. Nothing is saved: looking at a proof changes nothing."""
    doc = _brand_config(brand_scope(request, "labels", brand_id), cid)
    if body.label_format == matrix_keys.FORMAT:
        _ensure_colour_labels(request)
    return _proof(_with_settings(doc, body)[0], body.label_format)


def _with_settings(doc: dict, body) -> tuple[dict, dict]:
    """The artwork with the placement and sheet of this request on top, checked, and what of it is really new."""
    asked = _patch_changes(doc, ArtworkPatch(placement=body.placement, sheet=body.sheet), "")
    new = {k: asked[k] for k in ("placement", "sheet") if k in asked and asked[k] != doc.get(k)}
    out = {**doc, **new}
    _ensure_qr_possible(out["placement"])
    return out, new


@router.delete("/api/brand/artwork/{cid}")
def delete_artwork(cid: int, request: Request, brand_id: Optional[int] = Query(None)):
    scope = brand_scope(request, "labels", brand_id)
    doc = _brand_config(scope, cid)
    if get_db().print_jobs.find_one({"config_id": cid}):
        raise HTTPException(409, "Print jobs use this artwork; it can't be deleted")
    get_db().artwork_configs.delete_one({"id": doc["id"]})
    return {"ok": True}


# ── Print jobs ────────────────────────────────────────────────────────────
#
# A job's life:  draft (no vendor yet) / offered -> accepted -> in_progress -> closed
#
#   offered       the brand chose a vendor; the vendor has not accepted.
#   accepted      the vendor picked an approved press. Print files can now be downloaded.
#   in_progress   at least one print file has been downloaded.
#   closed        the vendor attested its files and plates are gone. Every code still pending
#                 became UNACCOUNTED and was switched off. Nothing more can change.
#
# Every code in the job is accounted for exactly once: printed_ok, rejected, voided,
# unused_returned or unaccounted. Codes are never reissued.

# What a job prints from: its own copy of these fields (job["art"]), taken from the brand's artwork when the job
# is made. A change on one job never reaches another, and a change of the artwork is for the next jobs only.
# Jobs from before this have no copy and print from the record; _save_config gives them one before it changes.
_ART_FIELDS = ("filename", "artwork_url", "artwork_public_id", "pages", "placement", "sheet")

MAX_QUANTITY = 5000
OPEN_STATUSES = ("accepted", "in_progress")
OUTCOMES = {"printed_ok": codes.PRINTED_OK, "rejected": codes.REJECTED, "voided": codes.VOIDED,
            "unused_returned": codes.UNUSED_RETURNED}


class PrintJobBody(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True)
    name: str = Field(min_length=1, max_length=120)
    config_id: int
    quantity: int = Field(ge=1, le=MAX_QUANTITY)
    serial_prefix: str = Field("", max_length=20, pattern=r"^[A-Za-z0-9-]*$")
    serial_start: int = Field(1, ge=0, le=99_999_999)
    serial_digits: int = Field(5, ge=1, le=8)
    per_file: int = Field(25, ge=5, le=100)
    product: dict
    vendor_id: Optional[int] = None
    due_on: Optional[date] = None
    # Where the code goes and how the sheets are laid out, when this job needs it different from the artwork.
    placement: Optional[Placement] = None
    sheet: Optional[Sheet] = None
    # "NH-C1" prints red/green/blue grids instead of the two Data Matrix codes, with the pattern drawn
    # from a keyed seed. Test-only until the print and copy tests pass: platform staff only.
    label_format: Literal["classic", "NH-C1"] = "classic"


def _serials(body: PrintJobBody) -> list[str]:
    return [f"{body.serial_prefix}{n:0{body.serial_digits}d}" for n in range(body.serial_start, body.serial_start + body.quantity)]


def _job_out(job: dict, include_labels: bool = False) -> dict:
    files = []
    for index in range(math.ceil(job["quantity"] / job["per_file"])):
        start = index * job["per_file"]
        end = min(start + job["per_file"], job["quantity"]) - 1
        files.append({"index": index, "from_serial": job["serials"][start], "to_serial": job["serials"][end],
                      "units": end - start + 1})
    out = {k: _iso(v) for k, v in job.items()
           if k not in ("_id", "pattern_ids", "serials", "downloads", "declarations", "art")}
    out["files"] = files
    out["downloads"] = [{**d, "at": _iso(d["at"])} for d in job.get("downloads", [])]
    out["declarations"] = [{**d, "at": _iso(d["at"])} for d in job.get("declarations", [])]
    out["counts"] = None if job.get("legacy") else codes.job_counts(job["id"])
    if include_labels:
        out["first_serial"], out["last_serial"] = job["serials"][0], job["serials"][-1]
    return out


def _check_vendor(scope: int, vendor_id: Optional[int]) -> Optional[dict]:
    """The vendor to offer a job to: it must exist and have an active engagement with this brand."""
    if vendor_id is None:
        return None
    vendor = get_db().vendors.find_one({"id": vendor_id, "status": "active"}, {"_id": 0})
    if not vendor or not authz.engagement_active(scope, vendor_id):
        raise HTTPException(422, "Choose one of the vendors you work with")
    return vendor


def _ensure_colour_labels(request: Request) -> None:
    """Colour-matrix labels: platform staff only, and only with the keys they are made from."""
    if current_account(request)["role"] != "godmode":
        raise HTTPException(403, "Colour-matrix labels are still being tested; only platform staff can make them")
    if not matrix_keys.configured():
        raise HTTPException(503, "Colour-matrix labels need MATRIX_KEYS on the server")


def _ensure_qr_possible(placement: dict) -> None:
    if has_corner_qr(placement):
        try:
            short_link()
        except ValueError as exc:
            raise HTTPException(422, str(exc))
    elif placement.get("qr") and not config.VERIFY_BASE_URL:
        raise HTTPException(422, "This label has a QR code, but the verification address isn't set up yet "
                                 "(VERIFY_BASE_URL). Remove the QR from the placement or set the address first.")


@router.get("/api/brand/print-jobs")
def list_print_jobs(request: Request, brand_id: Optional[int] = Query(None)):
    scope = brand_scope(request, "labels", brand_id)
    jobs = sorted(get_db().print_jobs.find({"brand_id": scope}, {"_id": 0}), key=lambda j: j["created_at"], reverse=True)
    return [_job_out(j, include_labels=True) for j in jobs]


PRODUCT_LABELS = {"name": "Product name", "brand": "Brand", "volume": "Volume or weight", "batch_no": "Batch number",
                  "mfg_date": "Manufactured date", "expiry_date": "Expiry date", "mrp": "MRP", "origin": "Country of origin",
                  "description": "Description", "fssai_license": "FSSAI licence number"}


class Problem:
    """One thing wrong with a print job request: which field, what to tell the person, and how the API reports it."""

    def __init__(self, field: str, message: str, status: int, detail=None):
        self.field, self.message, self.status = field, message, status
        self.detail = message if detail is None else detail

    def out(self) -> dict:
        return {"field": self.field, "message": self.message}


def _product_problems(errors: list[dict]) -> list[Problem]:
    """Plain-language messages for the product fields, each tied to its field. `errors` keeps the raw list for the API."""
    found = []
    for err in errors:
        loc = [str(part) for part in err.get("loc", ()) if str(part) not in ("product", "body")]
        key = loc[0] if loc else "product"
        label = PRODUCT_LABELS.get(key, "This field")
        kind = err.get("type", "")
        if kind in ("missing", "string_too_short") or (kind == "date_from_datetime_parsing" and key in ("mfg_date", "expiry_date")):
            message = f"Enter the {label.lower()}."
        elif kind == "string_pattern_mismatch" and key == "fssai_license":
            message = "FSSAI licence numbers are 14 digits."
        elif "expiry" in str(err.get("msg", "")) and "mfg" in str(err.get("msg", "")):
            key, message = "expiry_date", "The expiry date must not be before the manufacturing date."
        elif kind == "string_too_long":
            message = f"{label} is too long."
        else:
            message = f"{label}: {err.get('msg', 'not valid')}."
        found.append(Problem(f"product.{key}", message, 422, errors))
    return found


def _next_free_serial(prefix: str, digits: int) -> int:
    """The first number after the highest serial already used with this prefix and width, across every brand
    (serials are looked up by value on the shopper side, so they must stay unique platform-wide)."""
    pattern = f"^{re.escape(prefix)}\\d{{{digits}}}$"
    top = next(iter(get_db().patterns.find({"serial_number": {"$regex": pattern}}, {"_id": 0, "serial_number": 1})
                  .sort("serial_number", -1).limit(1)), None)
    return int(top["serial_number"][len(prefix):]) + 1 if top else 1


class JobCheck(BaseModel):
    """What a print job form knows so far. Everything is optional: the checks that can run, run."""
    model_config = ConfigDict(str_strip_whitespace=True)
    config_id: Optional[int] = None
    quantity: int = Field(1, ge=1, le=MAX_QUANTITY)
    serial_prefix: str = Field("", max_length=20, pattern=r"^[A-Za-z0-9-]*$")
    serial_start: int = Field(1, ge=0, le=99_999_999)
    serial_digits: int = Field(5, ge=1, le=8)
    product: Optional[dict] = None
    vendor_id: Optional[int] = None
    placement: Optional[Placement] = None
    sheet: Optional[Sheet] = None


def _may_offer(request: Request) -> bool:
    """Giving labels to a printing company is for the brand's admins (and platform staff)."""
    return current_account(request)["role"] in ("godmode", "brand_admin")


_ADMIN_OFFERS = "Only a brand admin can choose the printing vendor"


def _job_problems(scope: int, body, may_offer: bool) -> tuple[list[Problem], list[str], dict]:
    """Every check a new print job must pass, in the order the API reports them, collected rather than
    stopping at the first. Returns (problems, warnings, what was found for the job)."""
    db = get_db()
    problems: list[Problem] = []
    warnings: list[str] = []
    found: dict = {"record": None, "doc": None, "new_settings": {}, "vendor": None, "product": None}

    if body.config_id is not None:
        try:
            found["record"] = found["doc"] = _brand_config(scope, body.config_id)
        except HTTPException as exc:
            problems.append(Problem("config_id", str(exc.detail), exc.status_code))
    if found["record"]:
        try:
            found["doc"], found["new_settings"] = _with_settings(found["record"], body)
        except HTTPException as exc:
            problems.append(Problem("config_id", str(exc.detail), exc.status_code))

    try:
        if body.vendor_id is not None and not may_offer:
            raise HTTPException(403, _ADMIN_OFFERS)
        found["vendor"] = _check_vendor(scope, body.vendor_id)
    except HTTPException as exc:
        problems.append(Problem("vendor_id", str(exc.detail), exc.status_code))
    vendor = found["vendor"]
    if vendor and not db.presses.find_one({"vendor_id": vendor["id"], "status": "approved"}, {"_id": 0, "id": 1}):
        warnings.append(f"{vendor['name']} has no approved press yet, so they can't accept this job until the platform admin approves one.")

    if body.product is not None:
        try:
            found["product"] = _label_tools["pattern_model"](product=body.product, brand_id=scope).product.model_dump(mode="json")
        except ValidationError as exc:
            problems.extend(_product_problems(exc.errors(include_url=False, include_context=False)))

    last = body.serial_start + body.quantity - 1
    if last >= 10 ** body.serial_digits:
        problems.append(Problem("serial_digits", f"{body.quantity} labels starting at {body.serial_start} need more than "
                                                 f"{body.serial_digits} digits. Choose more digits or a lower start.", 422))
    else:
        serials = _serials(body)
        taken = [p["serial_number"] for p in db.patterns.find({"serial_number": {"$in": serials}}, {"_id": 0, "serial_number": 1})]
        if taken:
            problems.append(Problem("serial_start", f"{len(taken)} of these serials already exist, e.g. {taken[0]}. Choose another range.", 409))
    return problems, warnings, found


@router.post("/api/brand/print-jobs/check")
def check_print_job(body: JobCheck, request: Request, brand_id: Optional[int] = Query(None)):
    """A dry run of everything creating a job would check. Creates nothing and needs no authenticator code,
    so a form can show every problem next to its field before the person presses the button."""
    scope = brand_scope(request, "labels", brand_id)
    problems, warnings, _ = _job_problems(scope, body, _may_offer(request))
    return {"ok": not problems, "problems": [p.out() for p in problems], "warnings": warnings,
            "next_serial_start": _next_free_serial(body.serial_prefix, body.serial_digits)}


def _split_serial(serial: str) -> tuple[str, int]:
    """'AC0042' -> ('AC', 4): the text before the number, and the number's width."""
    match = re.match(r"^(.*?)(\d+)$", serial or "")
    return (match.group(1), len(match.group(2))) if match else ("", 5)


@router.get("/api/brand/run-defaults")
def run_defaults(request: Request, product: Optional[str] = Query(None, max_length=200), job_id: Optional[int] = Query(None),
                 brand_id: Optional[int] = Query(None)):
    """What to prefill for a new run: the products this brand has printed before, and the facts that rarely change
    (product details, artwork, serial pattern, vendor, labels per file) of one run, plus the next free serial.
    That run is the one named by job_id, or else the newest one of the product."""
    scope = brand_scope(request, "labels", brand_id)
    db = get_db()
    jobs = sorted((j for j in db.print_jobs.find({"brand_id": scope, "legacy": {"$ne": True}}, {"_id": 0, "pattern_ids": 0})),
                  key=lambda j: j["created_at"], reverse=True)
    products: dict[str, dict] = {}
    for job in jobs:
        key = (job.get("product") or {}).get("name", "").strip()
        if not key:
            continue
        entry = products.setdefault(key.lower(), {"name": key, "jobs": 0, "last_batch": (job.get("product") or {}).get("batch_no"),
                                                  "last_job_id": job["id"]})
        entry["jobs"] += 1
    defaults = None
    wanted = (product or "").strip().lower()
    last = (next((j for j in jobs if j["id"] == job_id), None) if job_id is not None else None) or (
        next((j for j in jobs if (j.get("product") or {}).get("name", "").strip().lower() == wanted), None) if wanted else None)
    if last:
        prefix, digits = _split_serial(last["serials"][0])
        mfg, exp = last["product"].get("mfg_date"), last["product"].get("expiry_date")
        try:
            shelf_days = (date.fromisoformat(str(exp)) - date.fromisoformat(str(mfg))).days
        except (TypeError, ValueError):
            shelf_days = None
        vendor = _check_vendor_quiet(scope, last.get("vendor_id")) if _may_offer(request) else None
        has_artwork = db.artwork_configs.find_one({"id": last["config_id"], "brand_id": scope}, {"_id": 0, "id": 1})
        defaults = {"job_id": last["id"], "job_name": last["name"], "product": last["product"], "config_id": last["config_id"] if has_artwork else None,
                    "config_name": last.get("config_name") if has_artwork else None,
                    "serial_prefix": prefix, "serial_digits": digits, "serial_start": _next_free_serial(prefix, digits),
                    "per_file": last.get("per_file", 25), "quantity": last["quantity"],
                    "vendor_id": vendor["id"] if vendor else None, "vendor_name": vendor["name"] if vendor else None,
                    "shelf_days": shelf_days if shelf_days and shelf_days > 0 else None}
    return {"products": list(products.values()), "defaults": defaults, "next_serial_start": _next_free_serial("", 5),
            "qr_address_is_test": config.verify_address_is_test()}


def _check_vendor_quiet(scope: int, vendor_id: Optional[int]) -> Optional[dict]:
    """The vendor if it can still be offered jobs, otherwise None (never an error)."""
    try:
        return _check_vendor(scope, vendor_id)
    except HTTPException:
        return None


@router.post("/api/brand/print-jobs")
def create_print_job(body: PrintJobBody, request: Request, brand_id: Optional[int] = Query(None)):
    scope = brand_scope(request, "labels", brand_id)
    mfa.require_step_up(request)
    db = get_db()
    problems, _, found = _job_problems(scope, body, _may_offer(request))
    if problems:
        first = problems[0]
        raise HTTPException(first.status, first.detail)
    doc, vendor, product = found["doc"], found["vendor"], found["product"]
    if body.label_format == matrix_keys.FORMAT:
        _ensure_colour_labels(request)
    elif has_corner_qr(doc["placement"]):
        # Printed and scanned only on colour labels so far, so a classic run doesn't carry it.
        raise HTTPException(422, "The small QR in the corner is for colour-matrix labels only. Choose that label type, "
                                 "or place the QR on its own")

    serials = _serials(body)
    now = datetime.utcnow()
    job_id = get_next_id("print_jobs")
    ids = reserve_ids("patterns", body.quantity)
    records = [{"id": pid, **identity, "serial_number": serial, "label": product["name"], "filename": None,
                "image_url": None, "cloudinary_public_id": None,
                "notes": f"Print job {job_id}", "product": product, "brand_id": scope, "print_job_id": job_id,
                "vendor_id": vendor["id"] if vendor else None, "status": codes.ALLOCATED, "created_at": now}
               for pid, identity, serial in zip(ids, codes.new_codes(scope, body.quantity, body.label_format), serials)]
    try:
        codes.insert_many(records)
    except RuntimeError as exc:
        raise HTTPException(503, str(exc))
    who = current_account(request)["username"]
    job = {"id": job_id, "brand_id": scope, "name": body.name, "config_id": body.config_id, "config_name": doc["name"],
           "quantity": body.quantity, "per_file": body.per_file, "product": product, "serials": serials, "pattern_ids": ids,
           "vendor_id": vendor["id"] if vendor else None, "vendor_name": vendor["name"] if vendor else None,
           "press_id": None, "press_name": None, "legacy": False, "label_format": body.label_format,
           "due_on": body.due_on.isoformat() if body.due_on else None,
           "art": {k: doc.get(k) for k in _ART_FIELDS},
           "status": "offered" if vendor else "draft", "downloads": [], "declarations": [],
           "created_at": now, "created_by": who}
    db.print_jobs.insert_one(dict(job))
    audit.record(request, "printjob.create", _job_target(job),
                 after={"quantity": body.quantity, "vendor_id": job["vendor_id"], "serials": f"{serials[0]}..{serials[-1]}"})
    if found["new_settings"]:
        # The next job with this artwork starts where this one left off.
        _save_config(found["record"], {**found["new_settings"], "updated_at": now, "updated_by": who})
    return _job_out(job, include_labels=True)


class PrintJobPatch(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True)
    name: Optional[str] = Field(None, min_length=1, max_length=120)
    vendor_id: Optional[int] = None
    due_on: Optional[date] = None


@router.patch("/api/brand/print-jobs/{jid}")
def update_print_job(jid: int, body: PrintJobPatch, request: Request, brand_id: Optional[int] = Query(None)):
    scope = brand_scope(request, "labels", brand_id)
    job = _brand_job(scope, jid)
    changes = body.model_dump(mode="json", exclude_unset=True)
    if "vendor_id" in changes:
        if not _may_offer(request):
            raise HTTPException(403, _ADMIN_OFFERS)
        if job["status"] not in ("draft", "offered"):
            raise HTTPException(409, "This job has been accepted, so it can't be given to another vendor")
        if job.get("declarations"):
            # These codes are on paper already. A printer would print the same ones a second time.
            raise HTTPException(409, "Labels of this job are already declared, so it can't go to a printing vendor")
        mfa.require_step_up(request)
        vendor = _check_vendor(scope, changes["vendor_id"])
        changes["vendor_name"] = vendor["name"] if vendor else None
        changes["status"] = "offered" if vendor else "draft"
        get_db().patterns.update_many({"print_job_id": jid}, {"$set": {"vendor_id": changes["vendor_id"]}})
        audit.record(request, "printjob.reassign", _job_target({**job, **changes}), before={"vendor_id": job.get("vendor_id")},
                     after={"vendor_id": changes["vendor_id"]})
    get_db().print_jobs.update_one({"id": jid}, {"$set": changes})
    return _job_out({**job, **changes}, include_labels=True)


def _job_target(job: dict) -> str:
    """How the activity log names a job: with its brand and its printing vendor, so each finds it in its own log."""
    vendor = f"/vendor:{job['vendor_id']}" if job.get("vendor_id") is not None else ""
    return f"brand:{job['brand_id']}{vendor}/job:{job['id']}"


def _brand_job(scope: int, jid: int) -> dict:
    job = get_db().print_jobs.find_one({"id": jid, "brand_id": scope}, {"_id": 0})
    if not job:
        raise HTTPException(404, "Print job not found")
    return job


def _stamp_pdf(path: str, job: dict, first: str, last: str) -> None:
    """Record whose file this is inside the PDF itself, so a leaked copy can be traced to its job."""
    from pypdf import PdfReader, PdfWriter
    reader = PdfReader(path)
    writer = PdfWriter(clone_from=reader)
    writer.add_metadata({"/Subject": f"TrueScan job {job['id']} serials {first}-{last}",
                         "/Keywords": f"truescan-job-{job['id']}"})
    with open(path, "wb") as f:
        writer.write(f)


def _print_file(job: dict, index: int, account: dict, request: Optional[Request] = None, preview: bool = False) -> FileResponse:
    """The print-ready PDF for one file of a job. `preview` builds only the first sheet, with sample codes, so the
    dashboard can show what a run looks like without waiting for every unit. It used to carry the job's own working
    codes, for any file of the job, with nothing logged.

    A real download (not a preview) marks the file's codes RELEASED and the job in progress, and is
    logged in the job and in the audit trail."""
    files = math.ceil(job["quantity"] / job["per_file"])
    if not 0 <= index < files:
        raise HTTPException(404, "That file isn't part of this job")
    db = get_db()
    doc = _job_config(job)
    _ensure_qr_possible(doc["placement"])
    sheet = {**sheet_defaults(), **(doc.get("sheet") or {})}
    ids = job["pattern_ids"][index * job["per_file"]:(index + 1) * job["per_file"]]
    if preview:
        page = doc["pages"][doc["placement"].get("page", 0)]
        per_sheet = sheet_layout(sheet, page, doc["placement"])["per_sheet"] if sheet.get("enabled") else 1
        patterns = [_sample_code(job.get("label_format") or matrix_keys.CLASSIC) for _ in ids[:max(per_sheet, 1)]]
    else:
        by_id = {p["id"]: p for p in db.patterns.find({"id": {"$in": ids}}, {"_id": 0})}
        patterns = [codes.reveal(by_id[pid]) for pid in ids if pid in by_id]
    artwork = _artwork_to_temp(doc)
    try:
        out = (build_sheet_pdf(artwork, doc["placement"], sheet, patterns) if sheet.get("enabled")
               else build_print_pdf(artwork, doc["placement"], patterns))
    except ValueError as exc:
        raise HTTPException(422, str(exc))
    finally:
        os.remove(artwork)
    name = re.sub(r"[^A-Za-z0-9-]+", "-", job["name"]).strip("-") or "print-job"
    if preview:
        # A preview is not a print run: it holds no working code, so it isn't logged and releases nothing.
        return _send_once(out, media_type="application/pdf", filename=f"preview_{name}.pdf")
    first, last = patterns[0]["serial_number"], patterns[-1]["serial_number"]
    _stamp_pdf(out, job, first, last)
    entry = {"file": index, "from_serial": first, "to_serial": last,
             "account_id": account["id"], "username": account["username"], "at": datetime.utcnow()}
    db.print_jobs.update_one({"id": job["id"]}, {"$set": {"downloads": job.get("downloads", []) + [entry]}})
    if job["status"] == "accepted":
        db.print_jobs.update_one({"id": job["id"], "status": "accepted"}, {"$set": {"status": "in_progress"}})
    # Released means "the vendor has the file". Only codes still just allocated move; a code the
    # vendor has already accounted for stays as declared.
    db.patterns.update_many({"id": {"$in": ids}, "status": codes.ALLOCATED}, {"$set": {"status": codes.RELEASED}})
    audit.record(request, "printjob.download", _job_target(job), after={"file": index, "from": first, "to": last},
                 actor=account)
    return _send_once(out, media_type="application/pdf", filename=f"{name}_{first}-{last}.pdf")


def _print_facts(job: dict) -> Optional[dict]:
    """What one page of this job's files is: the size of a label, and how many are on it. Nothing printed on a label
    says its serial, so people find it by counting pages."""
    try:
        doc = _job_config(job)
    except HTTPException:
        return None
    sheet = {**sheet_defaults(), **(doc.get("sheet") or {})}
    at = doc["placement"].get("page", 0)
    page = doc["pages"][at]
    on_sheets = bool(sheet.get("enabled"))
    return {"width_mm": page["width_mm"], "height_mm": page["height_mm"], "pages": len(doc["pages"]), "code_page": at,
            "per_sheet": max(sheet_layout(sheet, page, doc["placement"])["per_sheet"], 1) if on_sheets else 1,
            "paper": sheet.get("paper") if on_sheets else None}


@router.get("/api/brand/print-jobs/{jid}")
def get_print_job(jid: int, request: Request, brand_id: Optional[int] = Query(None)):
    job = _brand_job(brand_scope(request, "labels", brand_id), jid)
    return {**_job_out(job, include_labels=True), "prints": _print_facts(job)}


def _brand_job_art(request: Request, brand_id: Optional[int], jid: int) -> tuple[dict, dict]:
    job = _brand_job(brand_scope(request, "labels", brand_id), jid)
    return job, _job_config(job)


def _art_still_open(job: dict) -> None:
    """A job the brand prints itself may still be put right after a first test sheet; one at a printing vendor
    only until the vendor has taken the first file."""
    if job["status"] == "closed":
        raise HTTPException(409, "This job is closed")
    if job["status"] == "in_progress":
        raise HTTPException(409, "Printing has started, so this job keeps its artwork. Change the artwork itself for the next jobs.")


@router.get("/api/brand/print-jobs/{jid}/artwork")
def job_artwork(jid: int, request: Request, brand_id: Optional[int] = Query(None)):
    """The artwork this one job prints from."""
    return _job_art_out(*_brand_job_art(request, brand_id, jid))


@router.get("/api/brand/print-jobs/{jid}/artwork/file")
def job_artwork_file(jid: int, request: Request, brand_id: Optional[int] = Query(None)):
    _, doc = _brand_job_art(request, brand_id, jid)
    return _send_once(_artwork_to_temp(doc), media_type="application/pdf", filename=doc["filename"])


@router.get("/api/brand/print-jobs/{jid}/artwork/proof")
def job_artwork_proof(jid: int, request: Request, brand_id: Optional[int] = Query(None)):
    job, doc = _brand_job_art(request, brand_id, jid)
    return _proof(doc, job.get("label_format") or matrix_keys.CLASSIC)


@router.patch("/api/brand/print-jobs/{jid}/artwork")
def change_job_artwork(jid: int, body: ArtworkPatch, request: Request, brand_id: Optional[int] = Query(None),
                       seen: Optional[str] = Query(None, max_length=40)):
    """Move the code, or change the sheet, for this one job."""
    job, doc = _brand_job_art(request, brand_id, jid)
    _art_still_open(job)
    _not_stale(job, seen)
    if body.placement is not None:
        placement = body.placement.model_dump()
        _ensure_qr_possible(placement)
        if has_corner_qr(placement) and job.get("label_format") != matrix_keys.FORMAT:
            raise HTTPException(422, "The small QR in the corner is for colour-matrix labels only")
    changes = _patch_changes(doc, ArtworkPatch(placement=body.placement, sheet=body.sheet), current_account(request)["username"])
    saved = _save_for_job(job, doc, changes, "brand")
    if body.placement is not None:
        audit.record(request, "printjob.placement", _job_target(job), after={k: saved["placement"][k] for k in ("x_mm", "y_mm")})
    if body.sheet is not None:
        audit.record(request, "printjob.sheet", _job_target(job),
                     after={"labels_per_sheet": saved["layout"]["per_sheet"] if saved["sheet"]["enabled"] else 1})
    return saved


@router.put("/api/brand/print-jobs/{jid}/artwork/file")
async def replace_job_artwork(jid: int, request: Request, file: UploadFile = File(...), brand_id: Optional[int] = Query(None),
                              seen: Optional[str] = Query(None, max_length=40)):
    job, doc = _brand_job_art(request, brand_id, jid)
    _art_still_open(job)
    _not_stale(job, seen)
    saved = _save_for_job(job, doc, await _file_changes(doc, file, current_account(request)["username"]), "brand")
    audit.record(request, "printjob.artwork_replaced", _job_target(job), after={"filename": saved["filename"]})
    return saved


@router.post("/api/brand/print-jobs/{jid}/keep-artwork")
def keep_job_artwork(jid: int, request: Request, brand_id: Optional[int] = Query(None)):
    """Take over what was changed for this one job, by the brand or by the printer, so the next jobs start like it."""
    scope = brand_scope(request, "labels", brand_id)
    job = _brand_job(scope, jid)
    if not job.get("art_changed_at"):
        raise HTTPException(409, "Nothing was changed for this job")
    doc = _brand_config(scope, job["config_id"])
    now, who = datetime.utcnow(), current_account(request)["username"]
    saved = _save_config(doc, {**job["art"], "updated_at": now, "updated_by": who})
    get_db().print_jobs.update_one({"id": jid}, {"$set": {"art_kept_at": now}})
    audit.record(request, "artwork.keep", _job_target(job), after={"artwork": doc["name"]})
    return saved


MAX_ZIP_FILES = 40


def _print_zip(jid: int, account: dict, request: Request, start: int, count: int) -> FileResponse:
    """Several of a job's print files in one download. Each file is built and logged exactly as a single download is
    (its codes become RELEASED, the download is recorded), one at a time so memory stays small. A big job comes in
    parts: the response says where the next part starts."""
    db = get_db()
    job = db.print_jobs.find_one({"id": jid}, {"_id": 0})
    files = math.ceil(job["quantity"] / job["per_file"])
    if not 0 <= start < files:
        raise HTTPException(404, "That file isn't part of this job")
    end = min(start + max(1, min(count, MAX_ZIP_FILES)), files)
    fd, path = tempfile.mkstemp(suffix=".zip")
    os.close(fd)
    try:
        with zipfile.ZipFile(path, "w", zipfile.ZIP_STORED) as bundle:      # PDFs are already compressed
            for index in range(start, end):
                fresh = db.print_jobs.find_one({"id": jid}, {"_id": 0})     # each download is logged on the job
                one = _print_file(fresh, index, account, request)
                bundle.write(one.path, arcname=one.filename)
                os.remove(one.path)
    except Exception:
        os.remove(path)
        raise
    name = re.sub(r"[^A-Za-z0-9-]+", "-", job["name"]).strip("-") or "print-job"
    return FileResponse(path, media_type="application/zip", filename=f"{name}_files-{start + 1}-{end}.zip",
                        background=BackgroundTask(os.remove, path),
                        headers={"X-Files-Total": str(files), "X-Next-Start": str(end) if end < files else ""})


@router.get("/api/brand/print-jobs/{jid}/files.zip")
def brand_print_zip(jid: int, request: Request, brand_id: Optional[int] = Query(None),
                    start: int = Query(0, ge=0), count: int = Query(MAX_ZIP_FILES, ge=1)):
    job = _brand_job(brand_scope(request, "labels", brand_id), jid)
    if job["status"] == "closed":
        raise HTTPException(409, "This job is closed")
    return _print_zip(jid, current_account(request), request, start, count)


@router.get("/api/brand/print-jobs/{jid}/files/{index}")
def brand_print_file(jid: int, index: int, request: Request, brand_id: Optional[int] = Query(None),
                     preview: bool = Query(False)):
    job = _brand_job(brand_scope(request, "labels", brand_id), jid)
    if job["status"] == "closed":
        raise HTTPException(409, "This job is closed")
    return _print_file(job, index, current_account(request), request, preview=preview)


# ── Printing vendor portal ────────────────────────────────────────────────
# Served under /api/vendor/. The old /api/partner/ paths stay as aliases for dashboards that have
# not been updated yet; they reach exactly the same handlers and the same permission checks.

def _job_config(job: dict) -> dict:
    """The artwork this job prints from: the brand's record, with the job's own copy on top when it has one."""
    doc = get_db().artwork_configs.find_one({"id": job["config_id"]}, {"_id": 0})
    if not doc:
        raise HTTPException(409, "This job's artwork configuration no longer exists")
    return {**doc, **(job.get("art") or {})}


def _keep_art(job: dict, doc: dict, **also) -> None:
    get_db().print_jobs.update_one({"id": job["id"]}, {"$set": {"art": {k: doc.get(k) for k in _ART_FIELDS}, **also}})


def _save_for_job(job: dict, doc: dict, changes: dict, by: Literal["brand", "vendor"]) -> dict:
    """A change for one job, kept on that job: the brand's artwork and its other jobs stay as they are."""
    at = changes["updated_at"]
    at = at.replace(microsecond=at.microsecond // 1000 * 1000)      # as the database keeps it, so `seen` matches
    _keep_art(job, {**doc, **changes}, art_changed_at=at, art_changed_by=by)
    return _job_art_out({"art_changed_at": at}, {**doc, **changes})


def _job_art_out(job: dict, doc: dict) -> dict:
    """A job's artwork as it is sent, with when it was last changed for this job."""
    return {**_config_out(doc), "art_changed_at": _iso(job.get("art_changed_at"))}


def _not_stale(job: dict, seen: Optional[str]) -> None:
    """The brand and its printer can both have a job's artwork open. `seen` is the art_changed_at the page was
    opened with ("none" if it was never changed): without this the later save silently undid the other one."""
    if seen is not None and seen != (_iso(job.get("art_changed_at")) or "none"):
        raise HTTPException(409, "Someone else changed the artwork of this job after you opened it. "
                                 "You now see their version: check it, then make your change again.")


def _not_legacy(job: dict) -> None:
    if job.get("legacy"):
        raise HTTPException(409, "This job was made before label accounting existed, so it can't be declared or closed here")


@router.get("/api/vendor/jobs")
@router.get("/api/partner/jobs")
def vendor_jobs(request: Request):
    account = authz.require_vendor(request, "job:read")
    db = get_db()
    brands = {b["id"]: b["name"] for b in db.brands.find({}, {"_id": 0, "id": 1, "name": 1})}
    jobs = sorted(db.print_jobs.find({"vendor_id": account["vendor_id"]}, {"_id": 0}), key=lambda j: j["created_at"], reverse=True)
    return [{**_job_out(j, include_labels=True), "brand_name": brands.get(j["brand_id"])} for j in jobs]


@router.get("/api/vendor/jobs/{jid}")
@router.get("/api/partner/jobs/{jid}")
def vendor_job_detail(jid: int, request: Request):
    job, account = authz.vendor_job(request, jid, "job:read")
    brand = get_db().brands.find_one({"id": job["brand_id"]}, {"_id": 0}) or {}
    out = {**_job_out(job, include_labels=True), "brand_name": brand.get("name"), "prints": _print_facts(job)}
    if authz.can(account, "job:download"):
        out["artwork"] = _job_art_out(job, _job_config(job))
    return out


@router.get("/api/vendor/jobs/{jid}/counts")
def vendor_job_counts(jid: int, request: Request):
    job, _ = authz.vendor_job(request, jid, "job:read")
    return {"status": job["status"], "quantity": job["quantity"], "counts": None if job.get("legacy") else codes.job_counts(jid)}


@router.get("/api/brand/print-jobs/{jid}/counts")
def brand_job_counts(jid: int, request: Request, brand_id: Optional[int] = Query(None)):
    job = _brand_job(brand_scope(request, "labels", brand_id), jid)
    return {"status": job["status"], "quantity": job["quantity"], "counts": None if job.get("legacy") else codes.job_counts(jid)}


class AcceptBody(BaseModel):
    press_id: Optional[int] = None


@router.post("/api/vendor/jobs/{jid}/accept")
def accept_job(jid: int, body: AcceptBody, request: Request):
    job, account = authz.vendor_job(request, jid, "job:accept")
    if job["status"] != "offered":
        raise HTTPException(409, "This job isn't waiting to be accepted")
    press = get_db().presses.find_one({"id": body.press_id, "vendor_id": account["vendor_id"]}, {"_id": 0}) if body.press_id else None
    if not press or press["status"] != "approved":
        raise HTTPException(422, "Choose one of your approved presses. A new press needs approval first.")
    changes = {"status": "accepted", "press_id": press["id"], "press_name": press["name"],
               "accepted_at": datetime.utcnow(), "accepted_by": account["username"]}
    get_db().print_jobs.update_one({"id": jid, "status": "offered"}, {"$set": changes})
    audit.record(request, "printjob.accept", _job_target(job), after={"press_id": press["id"]})
    return _job_out({**job, **changes}, include_labels=True)


@router.get("/api/vendor/jobs/{jid}/artwork")
@router.get("/api/partner/jobs/{jid}/artwork")
def vendor_artwork_file(jid: int, request: Request):
    job, _ = authz.vendor_job(request, jid, "artwork:adjust")
    doc = _job_config(job)
    return _send_once(_artwork_to_temp(doc), media_type="application/pdf", filename=doc["filename"])


@router.patch("/api/vendor/jobs/{jid}/placement")
@router.patch("/api/partner/jobs/{jid}/placement")
def vendor_placement(jid: int, body: Placement, request: Request, seen: Optional[str] = Query(None, max_length=40)):
    job, account = authz.vendor_job(request, jid, "artwork:adjust")
    if job["status"] not in ("offered", "accepted"):
        raise HTTPException(409, "Placement can't change once printing has started")
    _not_stale(job, seen)
    placement = body.model_dump()
    _ensure_qr_possible(placement)
    doc = _job_config(job)
    saved = _save_for_job(job, doc, _patch_changes(doc, ArtworkPatch(placement=body), account["username"]), "vendor")
    audit.record(request, "printjob.placement", _job_target(job), after={"x_mm": placement["x_mm"], "y_mm": placement["y_mm"]})
    return saved


@router.put("/api/vendor/jobs/{jid}/artwork")
@router.put("/api/partner/jobs/{jid}/artwork")
async def vendor_replace_artwork(jid: int, request: Request, file: UploadFile = File(...),
                                 seen: Optional[str] = Query(None, max_length=40)):
    job, account = authz.vendor_job(request, jid, "artwork:adjust")
    if job["status"] not in ("offered", "accepted"):
        raise HTTPException(409, "Artwork can't change once printing has started")
    _not_stale(job, seen)
    doc = _job_config(job)
    saved = _save_for_job(job, doc, await _file_changes(doc, file, account["username"]), "vendor")
    audit.record(request, "printjob.artwork_replaced", _job_target(job), after={"filename": saved["filename"]})
    return saved


@router.get("/api/vendor/jobs/{jid}/proof")
@router.get("/api/partner/jobs/{jid}/proof")
def vendor_proof(jid: int, request: Request):
    job, _ = authz.vendor_job(request, jid, "artwork:adjust")
    return _proof(_job_config(job), job.get("label_format") or matrix_keys.CLASSIC)


@router.get("/api/vendor/jobs/{jid}/files/{index}")
@router.get("/api/partner/jobs/{jid}/files/{index}")
def vendor_print_file(jid: int, index: int, request: Request, preview: bool = Query(False)):
    job, account = authz.vendor_job(request, jid, "job:download")
    if job["status"] == "offered":
        raise HTTPException(409, "Accept the job and choose a press before downloading print files")
    if job["status"] not in OPEN_STATUSES and not job.get("legacy"):
        raise HTTPException(409, "This job is closed" if job["status"] == "closed" else "This job isn't ready to print")
    return _print_file(job, index, account, request, preview=preview)


@router.get("/api/vendor/jobs/{jid}/files.zip")
def vendor_print_zip(jid: int, request: Request, start: int = Query(0, ge=0), count: int = Query(MAX_ZIP_FILES, ge=1)):
    job, account = authz.vendor_job(request, jid, "job:download")
    if job["status"] == "offered":
        raise HTTPException(409, "Accept the job and choose a press before downloading print files")
    if job["status"] not in OPEN_STATUSES and not job.get("legacy"):
        raise HTTPException(409, "This job is closed" if job["status"] == "closed" else "This job isn't ready to print")
    return _print_zip(jid, account, request, start, count)


class DeclarationBody(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True)
    from_serial: str = Field(min_length=1, max_length=40)
    to_serial: str = Field(min_length=1, max_length=40)
    outcome: Literal["printed_ok", "rejected", "voided", "unused_returned"]
    reason: Optional[str] = Field(None, max_length=300)
    reference: Optional[str] = Field(None, max_length=120)   # e.g. a destruction or return slip number


@router.post("/api/vendor/jobs/{jid}/declarations")
def declare_range(jid: int, body: DeclarationBody, request: Request):
    """Say what happened to a run of labels. Each label can be declared once; it can't be undone."""
    account = authz.require_vendor(request, "job:read")
    # Admins may declare any outcome. Operators (floor staff) may only report waste: rejected or voided.
    if not (authz.can(account, "job:declare")
            or (body.outcome in authz.REJECT_OUTCOMES and authz.can(account, "job:declare_reject"))):
        raise HTTPException(403, "Your role can only declare rejected or voided labels")
    job, account = authz.vendor_job(request, jid, "job:read")
    _not_legacy(job)
    if job["status"] not in OPEN_STATUSES:
        raise HTTPException(409, "Accept the job first" if job["status"] == "offered" else "This job is closed")
    return _declare(job, account, body, request)


def _position(job: dict, typed: str) -> int:
    """Which of the job's labels somebody means: its serial in any capitals, or only its number ("27")."""
    serials = job["serials"]
    wanted = typed.strip().upper()
    if wanted.isascii() and wanted.isdigit():
        prefix, digits = _split_serial(serials[0])
        wanted = f"{prefix}{int(wanted):0{digits}d}".upper()
    for i, serial in enumerate(serials):
        if serial.upper() == wanted:
            return i
    raise HTTPException(422, f"{typed.strip()} is not in this job. It runs from {serials[0]} to {serials[-1]}.")


def _some_labels(job: dict, positions: list[int]) -> str:
    """Names some of a job's labels in a message: "A1 to A9", "A1 and A4", "A1, A4 and 3 more"."""
    names = [job["serials"][i] for i in positions]
    if len(names) > 2 and positions[-1] - positions[0] == len(positions) - 1:
        return f"{names[0]} to {names[-1]}"
    if len(names) > 3:
        return f"{names[0]}, {names[1]} and {len(names) - 2} more"
    return " and ".join([", ".join(names[:-1]), names[-1]] if len(names) > 1 else names)


def _declare(job: dict, account: dict, body: "DeclarationBody", request: Request) -> dict:
    """Record what happened to a run of a job's labels. The caller has already checked who may do this and
    that the job is open for it; this checks the labels themselves."""
    jid = job["id"]
    if body.outcome in ("rejected", "voided") and not (body.reason and len(body.reason) >= 3):
        raise HTTPException(422, "Say why these labels were rejected or voided")

    start, end = _position(job, body.from_serial), _position(job, body.to_serial)
    if start > end:
        raise HTTPException(422, "The first serial must come before the last one.")
    first, last = job["serials"][start], job["serials"][end]
    ids = job["pattern_ids"][start:end + 1]
    db = get_db()

    allowed = (codes.RELEASED,) if body.outcome == "printed_ok" else codes.PENDING
    wrong = db.patterns.count_documents({"id": {"$in": ids}, "status": {"$nin": list(allowed)}})
    if wrong:
        settled = {p["id"] for p in db.patterns.find({"id": {"$in": ids}, "status": {"$in": list(codes.SETTLED)}}, {"_id": 0, "id": 1})}
        if settled:
            named = _some_labels(job, [start + i for i, pid in enumerate(ids) if pid in settled])
            raise HTTPException(409, f"{named} {'is' if len(settled) == 1 else 'are'} already declared. Each label can be declared once.")
        raise HTTPException(409, "Download the print file for these labels before declaring them printed")

    now = datetime.utcnow()
    changes = {"status": OUTCOMES[body.outcome], "outcome": body.outcome, "outcome_at": now,
               "outcome_by": account["username"], "outcome_reason": body.reason}
    result = db.patterns.update_many({"id": {"$in": ids}, "status": {"$in": list(allowed)}}, {"$set": changes})
    if result.modified_count != len(ids):
        raise HTTPException(409, "Another declaration touched some of these labels at the same moment. Check the counts and try again.")
    declaration = {"id": len(job.get("declarations", [])) + 1, "from_serial": first, "to_serial": last,
                   "units": len(ids), "outcome": body.outcome, "reason": body.reason, "reference": body.reference,
                   "by": account["username"], "at": now}
    db.print_jobs.update_one({"id": jid}, {"$push": {"declarations": declaration}})
    audit.record(request, "printjob.declare", _job_target(job),
                 after={"outcome": body.outcome, "from": first, "to": last, "units": len(ids),
                        "reason": body.reason, "reference": body.reference})
    return {"declaration": {**declaration, "at": _iso(now)}, "counts": codes.job_counts(jid)}


@router.post("/api/brand/print-jobs/{jid}/declarations")
def brand_declare_range(jid: int, body: DeclarationBody, request: Request, brand_id: Optional[int] = Query(None)):
    """A brand that prints its own labels (a job with no vendor) says what happened to them.
    Until a label is declared printed OK its code is not active, so a scan of it cannot pass.

    A job given to a vendor is declared by that vendor: the brand can't mark someone else's work."""
    scope = require_brand_admin(request, brand_id)
    mfa.require_step_up(request)
    job = _brand_job(scope, jid)
    _not_legacy(job)
    if job.get("vendor_id") is not None:
        raise HTTPException(409, "This job was given to a printing vendor, so the vendor declares what was printed")
    if job["status"] not in ("draft", "in_progress"):
        raise HTTPException(409, "This job is closed")
    return _declare(job, current_account(request), body, request)


class CloseBody(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True)
    files_deleted: bool
    plates_destroyed: bool
    note: Optional[str] = Field(None, max_length=500)


def close_job_now(job_id: int, by: Optional[str] = None, attestation: Optional[dict] = None,
                  actor: Optional[dict] = None) -> dict:
    """Close a job and reconcile it. Safe to call twice: a closed job is returned as it is. `actor` is the
    signed-in account that asked for it, for the activity log.

    Every code still pending (allocated or released, never declared) becomes UNACCOUNTED and is
    switched off, so a label that was printed but never reported cannot pass as genuine."""
    db = get_db()
    job = db.print_jobs.find_one({"id": job_id}, {"_id": 0})
    if not job:
        raise HTTPException(404, "Print job not found")
    if job["status"] == "closed":
        return {"job_id": job_id, "already_closed": True, "counts": codes.job_counts(job_id)}
    now = datetime.utcnow()
    db.patterns.update_many({"print_job_id": job_id, "status": {"$in": list(codes.PENDING)}},
                            {"$set": {"status": codes.UNACCOUNTED, "outcome": "unaccounted", "outcome_at": now,
                                      "outcome_by": by, "outcome_reason": "Not accounted for when the job closed"}})
    counts = codes.job_counts(job_id)
    accounted = sum(counts[k] for k in ("printed_ok", "rejected", "voided", "unused_returned", "unaccounted"))
    if counts["assigned"] != job["quantity"] or accounted != counts["assigned"] or counts["pending"]:
        # Never close on books that don't balance. Nothing has been marked closed yet.
        raise RuntimeError(f"Job {job_id} does not reconcile: {counts} (quantity {job['quantity']})")
    db.print_jobs.update_one({"id": job_id}, {"$set": {
        "status": "closed", "closed_at": now, "closed_by": by, "attestation": attestation or {},
        "reconciliation": counts, "needs_attention": counts["unaccounted"] > 0}})
    audit.record(None, "printjob.close", _job_target(job), after=counts, actor=actor or {"username": by})
    return {"job_id": job_id, "already_closed": False, "counts": counts}


@router.post("/api/vendor/jobs/{jid}/close")
def close_job(jid: int, body: CloseBody, request: Request):
    job, account = authz.vendor_job(request, jid, "job:close")
    mfa.require_step_up(request)
    _not_legacy(job)
    if job["status"] not in OPEN_STATUSES:
        raise HTTPException(409, "This job is already closed" if job["status"] == "closed" else "Accept the job first")
    if not (body.files_deleted and body.plates_destroyed):
        raise HTTPException(422, "Confirm that the print files are deleted and any plates are destroyed")
    result = close_job_now(jid, account["username"], {"files_deleted": True, "plates_destroyed": True, "note": body.note},
                           actor=account)
    return {**result, "job": _job_out(get_db().print_jobs.find_one({"id": jid}, {"_id": 0}), include_labels=True)}
