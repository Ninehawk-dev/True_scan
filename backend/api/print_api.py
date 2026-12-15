"""Bulk labels on packaging artwork: brand artwork configurations, print jobs, and the
printing-partner portal. Brand routes need the "labels" permission; partner routes only
ever reach jobs assigned to that partner account."""
import math
import os
import re
import secrets
import shutil
import tempfile
from datetime import date, datetime
from typing import Literal, Optional

from fastapi import APIRouter, File, Form, HTTPException, Query, Request, UploadFile
from fastapi.responses import FileResponse
from pydantic import BaseModel, ConfigDict, Field, ValidationError

import config
from artwork import (MAX_ARTWORK_BYTES, MIN_GUTTER_MM, MIN_MARGIN_MM, PAPERS, PATTERN_SIZES_MM, QUIET_MM,
                     build_print_pdf, build_sheet_pdf, describe_pdf, footprint_mm, sheet_defaults, sheet_layout,
                     validate_placement)
from auth import current_account
from api.brand_api import _label_tools, brand_scope
from database import download_raw_file, get_db, get_next_id, reserve_ids, upload_raw_file

router = APIRouter()


def _iso(value):
    return value.isoformat() if hasattr(value, "isoformat") else value


# ── Artwork files ─────────────────────────────────────────────────────────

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
    docs = sorted(get_db().artwork_configs.find({"brand_id": scope}, {"_id": 0}), key=lambda d: d["updated_at"], reverse=True)
    return [_config_out(d) for d in docs]


@router.post("/api/brand/artwork")
async def create_artwork(request: Request, name: str = Form(..., min_length=1, max_length=120),
                         file: UploadFile = File(...), brand_id: Optional[int] = Query(None)):
    scope = brand_scope(request, "labels", brand_id)
    stored = _store_artwork(await _save_upload(file), file.filename or "artwork.pdf")
    now = datetime.utcnow()
    doc = {"id": get_next_id("artwork_configs"), "brand_id": scope, "name": name.strip(), **stored,
           "placement": {"page": 0, "x_mm": 5.0, "y_mm": 5.0, "size_mm": 15.0, "rotation": 0, "white_backing": True},
           "sheet": sheet_defaults(),
           "created_at": now, "updated_at": now, "updated_by": current_account(request)["username"]}
    if validate_placement(doc["placement"], doc["pages"]):
        doc["placement"]["size_mm"] = 7.5
    get_db().artwork_configs.insert_one(dict(doc))
    return _config_out(doc)


class ArtworkPatch(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True)
    name: Optional[str] = Field(None, min_length=1, max_length=120)
    placement: Optional[Placement] = None
    sheet: Optional[Sheet] = None


def _update_config(doc: dict, body: ArtworkPatch, who: str) -> dict:
    changes = {}
    if body.name is not None:
        changes["name"] = body.name
    if body.placement is not None:
        placement = body.placement.model_dump()
        _check_placement(placement, doc["pages"])
        changes["placement"] = placement
    if body.sheet is not None:
        sheet = body.sheet.model_dump()
        _check_sheet(sheet, doc, changes.get("placement", doc["placement"]))
        changes["sheet"] = sheet
    changes.update({"updated_at": datetime.utcnow(), "updated_by": who})
    get_db().artwork_configs.update_one({"id": doc["id"]}, {"$set": changes})
    return _config_out({**doc, **changes})


@router.patch("/api/brand/artwork/{cid}")
def update_artwork(cid: int, body: ArtworkPatch, request: Request, brand_id: Optional[int] = Query(None)):
    scope = brand_scope(request, "labels", brand_id)
    return _update_config(_brand_config(scope, cid), body, current_account(request)["username"])


async def _replace_file(doc: dict, file: UploadFile, who: str) -> dict:
    stored = _store_artwork(await _save_upload(file), file.filename or "artwork.pdf")
    placement = doc["placement"]
    if validate_placement(placement, stored["pages"]):
        placement = {**placement, "page": 0, "x_mm": 5.0, "y_mm": 5.0}
    changes = {**stored, "placement": placement, "updated_at": datetime.utcnow(), "updated_by": who}
    get_db().artwork_configs.update_one({"id": doc["id"]}, {"$set": changes})
    return _config_out({**doc, **changes})


@router.put("/api/brand/artwork/{cid}/file")
async def replace_artwork(cid: int, request: Request, file: UploadFile = File(...), brand_id: Optional[int] = Query(None)):
    scope = brand_scope(request, "labels", brand_id)
    return await _replace_file(_brand_config(scope, cid), file, current_account(request)["username"])


@router.get("/api/brand/artwork/{cid}/file")
def artwork_file(cid: int, request: Request, brand_id: Optional[int] = Query(None)):
    doc = _brand_config(brand_scope(request, "labels", brand_id), cid)
    return FileResponse(_artwork_to_temp(doc), media_type="application/pdf", filename=doc["filename"])


def _proof(doc: dict) -> FileResponse:
    """A one-unit print file with a throwaway sample code, so placement can be checked before printing."""
    artwork = _artwork_to_temp(doc)
    try:
        sheet = {**sheet_defaults(), **(doc.get("sheet") or {})}
        sample = lambda: {"seed": secrets.randbelow(2 ** 31), "serial_number": "PROOF", "pattern_size": 512, "block_size": 16}
        if sheet.get("enabled"):
            page = doc["pages"][doc["placement"].get("page", 0)]
            count = max(sheet_layout(sheet, page, doc["placement"])["per_sheet"], 1)
            out = build_sheet_pdf(artwork, doc["placement"], sheet, [sample() for _ in range(count)])
        else:
            out = build_print_pdf(artwork, doc["placement"], [sample()])
    finally:
        os.remove(artwork)
    return FileResponse(out, media_type="application/pdf", filename=f"proof-{re.sub(r'[^A-Za-z0-9-]+', '-', doc['name'])}.pdf")


@router.get("/api/brand/artwork/{cid}/proof")
def artwork_proof(cid: int, request: Request, brand_id: Optional[int] = Query(None)):
    return _proof(_brand_config(brand_scope(request, "labels", brand_id), cid))


@router.delete("/api/brand/artwork/{cid}")
def delete_artwork(cid: int, request: Request, brand_id: Optional[int] = Query(None)):
    scope = brand_scope(request, "labels", brand_id)
    doc = _brand_config(scope, cid)
    if get_db().print_jobs.find_one({"config_id": cid}):
        raise HTTPException(409, "Print jobs use this artwork; it can't be deleted")
    get_db().artwork_configs.delete_one({"id": doc["id"]})
    return {"ok": True}


# ── Print jobs ────────────────────────────────────────────────────────────

MAX_QUANTITY = 5000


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
    partner_account_id: Optional[int] = None
    due_on: Optional[date] = None


def _serials(body: PrintJobBody) -> list[str]:
    return [f"{body.serial_prefix}{n:0{body.serial_digits}d}" for n in range(body.serial_start, body.serial_start + body.quantity)]


def _job_out(job: dict, include_labels: bool = False) -> dict:
    files = []
    for index in range(math.ceil(job["quantity"] / job["per_file"])):
        start = index * job["per_file"]
        end = min(start + job["per_file"], job["quantity"]) - 1
        files.append({"index": index, "from_serial": job["serials"][start], "to_serial": job["serials"][end],
                      "units": end - start + 1})
    out = {k: _iso(v) for k, v in job.items() if k not in ("_id", "pattern_ids", "serials", "downloads")}
    out["files"] = files
    out["downloads"] = [{**d, "at": _iso(d["at"])} for d in job.get("downloads", [])]
    if include_labels:
        out["first_serial"], out["last_serial"] = job["serials"][0], job["serials"][-1]
    return out


def _check_partner(scope: int, partner_account_id: Optional[int]) -> Optional[dict]:
    if partner_account_id is None:
        return None
    partner = get_db().accounts.find_one({"id": partner_account_id, "brand_id": scope, "role": "partner"}, {"_id": 0})
    if not partner:
        raise HTTPException(422, "Choose a printing partner from your team")
    return partner


@router.get("/api/brand/print-jobs")
def list_print_jobs(request: Request, brand_id: Optional[int] = Query(None)):
    scope = brand_scope(request, "labels", brand_id)
    jobs = sorted(get_db().print_jobs.find({"brand_id": scope}, {"_id": 0}), key=lambda j: j["created_at"], reverse=True)
    return [_job_out(j, include_labels=True) for j in jobs]


@router.post("/api/brand/print-jobs")
def create_print_job(body: PrintJobBody, request: Request, brand_id: Optional[int] = Query(None)):
    scope = brand_scope(request, "labels", brand_id)
    db = get_db()
    doc = _brand_config(scope, body.config_id)
    partner = _check_partner(scope, body.partner_account_id)
    try:
        product = _label_tools["pattern_model"](product=body.product, brand_id=scope).product.model_dump(mode="json")
    except ValidationError as exc:
        raise HTTPException(422, exc.errors(include_url=False, include_context=False))

    serials = _serials(body)
    wanted = set(serials)
    taken = [p["serial_number"] for p in db.patterns.find({}, {"_id": 0, "serial_number": 1}) if p.get("serial_number") in wanted]
    if taken:
        raise HTTPException(409, f"{len(taken)} of these serials already exist, e.g. {taken[0]}. Choose another range.")
    seeds = {p.get("seed") for p in db.patterns.find({}, {"_id": 0, "seed": 1})}
    new_seeds = []
    while len(new_seeds) < body.quantity:
        seed = secrets.randbelow(2 ** 31)
        if seed not in seeds:
            seeds.add(seed)
            new_seeds.append(seed)

    now = datetime.utcnow()
    job_id = get_next_id("print_jobs")
    ids = reserve_ids("patterns", body.quantity)
    patterns = [{"id": pid, "seed": seed, "serial_number": serial, "label": product["name"], "filename": None,
                 "image_url": None, "cloudinary_public_id": None, "pattern_size": 512, "block_size": 16,
                 "notes": f"Print job {job_id}", "product": product, "brand_id": scope, "print_job_id": job_id,
                 "created_at": now} for pid, seed, serial in zip(ids, new_seeds, serials)]
    db.patterns.insert_many(patterns)
    job = {"id": job_id, "brand_id": scope, "name": body.name, "config_id": body.config_id, "config_name": doc["name"],
           "quantity": body.quantity, "per_file": body.per_file, "product": product, "serials": serials, "pattern_ids": ids,
           "partner_account_id": partner["id"] if partner else None,
           "partner_name": (partner.get("company") or partner["username"]) if partner else None,
           "due_on": body.due_on.isoformat() if body.due_on else None, "status": "ready", "downloads": [],
           "created_at": now, "created_by": current_account(request)["username"]}
    db.print_jobs.insert_one(dict(job))
    return _job_out(job, include_labels=True)


class PrintJobPatch(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True)
    name: Optional[str] = Field(None, min_length=1, max_length=120)
    partner_account_id: Optional[int] = None
    due_on: Optional[date] = None


@router.patch("/api/brand/print-jobs/{jid}")
def update_print_job(jid: int, body: PrintJobPatch, request: Request, brand_id: Optional[int] = Query(None)):
    scope = brand_scope(request, "labels", brand_id)
    job = _brand_job(scope, jid)
    changes = body.model_dump(mode="json", exclude_unset=True)
    if "partner_account_id" in changes:
        partner = _check_partner(scope, changes["partner_account_id"])
        changes["partner_name"] = (partner.get("company") or partner["username"]) if partner else None
    get_db().print_jobs.update_one({"id": jid}, {"$set": changes})
    return _job_out({**job, **changes}, include_labels=True)


def _brand_job(scope: int, jid: int) -> dict:
    job = get_db().print_jobs.find_one({"id": jid, "brand_id": scope}, {"_id": 0})
    if not job:
        raise HTTPException(404, "Print job not found")
    return job


def _print_file(job: dict, index: int, account: dict, preview: bool = False) -> FileResponse:
    """The print-ready PDF for one file of a job. `preview` builds only the first sheet, so the
    dashboard can show what a run looks like without waiting for every unit."""
    files = math.ceil(job["quantity"] / job["per_file"])
    if not 0 <= index < files:
        raise HTTPException(404, "That file isn't part of this job")
    db = get_db()
    doc = db.artwork_configs.find_one({"id": job["config_id"]}, {"_id": 0})
    if not doc:
        raise HTTPException(409, "This job's artwork configuration no longer exists")
    sheet = {**sheet_defaults(), **(doc.get("sheet") or {})}
    ids = job["pattern_ids"][index * job["per_file"]:(index + 1) * job["per_file"]]
    if preview:
        page = doc["pages"][doc["placement"].get("page", 0)]
        per_sheet = sheet_layout(sheet, page, doc["placement"])["per_sheet"] if sheet.get("enabled") else 1
        ids = ids[:max(per_sheet, 1)]
    by_id = {p["id"]: p for p in db.patterns.find({"id": {"$in": ids}}, {"_id": 0})}
    patterns = [by_id[pid] for pid in ids if pid in by_id]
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
        # A preview is not a print run: it isn't logged as one.
        return FileResponse(out, media_type="application/pdf", filename=f"preview_{name}.pdf")
    entry = {"file": index, "from_serial": patterns[0]["serial_number"], "to_serial": patterns[-1]["serial_number"],
             "account_id": account["id"], "username": account["username"], "at": datetime.utcnow()}
    db.print_jobs.update_one({"id": job["id"]}, {"$set": {"downloads": job.get("downloads", []) + [entry]}})
    return FileResponse(out, media_type="application/pdf",
                        filename=f"{name}_{entry['from_serial']}-{entry['to_serial']}.pdf")


@router.get("/api/brand/print-jobs/{jid}")
def get_print_job(jid: int, request: Request, brand_id: Optional[int] = Query(None)):
    return _job_out(_brand_job(brand_scope(request, "labels", brand_id), jid), include_labels=True)


@router.get("/api/brand/print-jobs/{jid}/files/{index}")
def brand_print_file(jid: int, index: int, request: Request, brand_id: Optional[int] = Query(None),
                     preview: bool = Query(False)):
    job = _brand_job(brand_scope(request, "labels", brand_id), jid)
    return _print_file(job, index, current_account(request), preview=preview)


# ── Printing partner portal ───────────────────────────────────────────────

def _partner_job(request: Request, jid: int) -> tuple[dict, dict]:
    account = current_account(request)
    if account is None or account["role"] != "partner":
        raise HTTPException(403, "This is for printing partners")
    job = get_db().print_jobs.find_one({"id": jid, "partner_account_id": account["id"]}, {"_id": 0})
    if not job:
        raise HTTPException(404, "Print job not found")
    return job, account


def _job_config(job: dict) -> dict:
    doc = get_db().artwork_configs.find_one({"id": job["config_id"]}, {"_id": 0})
    if not doc:
        raise HTTPException(409, "This job's artwork configuration no longer exists")
    return doc


@router.get("/api/partner/jobs")
def partner_jobs(request: Request):
    account = current_account(request)
    if account is None or account["role"] != "partner":
        raise HTTPException(403, "This is for printing partners")
    db = get_db()
    brands = {b["id"]: b["name"] for b in db.brands.find({}, {"_id": 0, "id": 1, "name": 1})}
    jobs = sorted(db.print_jobs.find({"partner_account_id": account["id"]}, {"_id": 0}), key=lambda j: j["created_at"], reverse=True)
    return [{**_job_out(j, include_labels=True), "brand_name": brands.get(j["brand_id"])} for j in jobs]


@router.get("/api/partner/jobs/{jid}")
def partner_job(jid: int, request: Request):
    job, _ = _partner_job(request, jid)
    brand = get_db().brands.find_one({"id": job["brand_id"]}, {"_id": 0}) or {}
    return {**_job_out(job, include_labels=True), "brand_name": brand.get("name"), "artwork": _config_out(_job_config(job))}


@router.get("/api/partner/jobs/{jid}/artwork")
def partner_artwork_file(jid: int, request: Request):
    job, _ = _partner_job(request, jid)
    doc = _job_config(job)
    return FileResponse(_artwork_to_temp(doc), media_type="application/pdf", filename=doc["filename"])


@router.patch("/api/partner/jobs/{jid}/placement")
def partner_placement(jid: int, body: Placement, request: Request):
    job, account = _partner_job(request, jid)
    return _update_config(_job_config(job), ArtworkPatch(placement=body), account["username"])


@router.put("/api/partner/jobs/{jid}/artwork")
async def partner_replace_artwork(jid: int, request: Request, file: UploadFile = File(...)):
    job, account = _partner_job(request, jid)
    return await _replace_file(_job_config(job), file, account["username"])


@router.get("/api/partner/jobs/{jid}/proof")
def partner_proof(jid: int, request: Request):
    job, _ = _partner_job(request, jid)
    return _proof(_job_config(job))


@router.get("/api/partner/jobs/{jid}/files/{index}")
def partner_print_file(jid: int, index: int, request: Request, preview: bool = Query(False)):
    job, account = _partner_job(request, jid)
    return _print_file(job, index, account, preview=preview)
