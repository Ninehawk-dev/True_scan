"""
PhoneCDP Production Web Application
"""
from fastapi import FastAPI, HTTPException, UploadFile, File, Form, Query, Request
from fastapi.staticfiles import StaticFiles
from fastapi.responses import FileResponse, StreamingResponse, RedirectResponse
from starlette.background import BackgroundTask
from pydantic import BaseModel, ConfigDict, Field, model_validator
from typing import Optional
import sys
import uvicorn
import shutil
import csv
import hashlib
import io
import os
import re
import time
import tempfile
import uuid
from datetime import date, datetime

import audit
import config
import dm_color_config
import cdp_engine
import codes
import crypto
import matrix_keys
import migration
import observability
import published_model
import classic_reader
import scan_attempts
import scan_decision
import scan_history
import scan_result
from database import (
    init_db, get_db, get_next_id, is_db_available,
    upload_to_cloudinary, destroy_cloudinary, download_from_cloudinary,
)
from cdp_engine import generate_pattern, verify_pattern
from engine_runner import run_engine
from auth import ensure_sample_brand, install_auth, sample_brand_id
from api.brand_api import active_offer_for, brand_name_for, clean_location, register_label_tools, router as brand_router
from api.godmode_api import router as godmode_router
from api.platform_api import router as platform_router
from api.vendor_api import router as vendor_router
from api.calibration_api import router as calibration_router
from api.print_api import router as print_router
from api.publish_api import router as publish_router
from api.recall_api import router as recall_router
from api.report_api import router as report_router
from api.seam_api import router as seam_router
from api.storefront_api import router as storefront_router
from api.qr_api import router as qr_router

app = FastAPI(title="PhoneCDP", version="1.0.0")

# Seeds are stored encrypted, so the engine finds a label's saved settings through codes.py.
cdp_engine.PATTERN_LOOKUP = codes.find_by_seed
# Colour-matrix labels: the engine gets keys and the stored-seed check from here, never from config.
cdp_engine.MATRIX_KEY_LOOKUP = matrix_keys.key
cdp_engine.MATRIX_SEED_CHECK = codes.matrix_seed_matches

# Sign-in: everything except the shopper webapp's endpoints needs an account.
# Installed before CORS so CORS wraps it and a 401 still carries CORS headers.
install_auth(app)
app.include_router(brand_router)
app.include_router(godmode_router)
app.include_router(platform_router)
app.include_router(vendor_router)
app.include_router(print_router)
app.include_router(calibration_router)
app.include_router(publish_router)
app.include_router(recall_router)
app.include_router(report_router)
app.include_router(seam_router)
app.include_router(storefront_router)
app.include_router(qr_router)

# The consumer webapp is a separate static site, so its browser calls are
# cross-origin. The admin UI and /app scanner are same-origin and unaffected.
if config.CORS_ORIGINS:
    from fastapi.middleware.cors import CORSMiddleware
    app.add_middleware(
        CORSMiddleware,
        allow_origins=config.CORS_ORIGINS,
        allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE"],
        allow_headers=["Content-Type", "Authorization", "x-calibration-passcode"],
        # The dashboard names downloaded print files from the engine's filename.
        # X-Next-Start tells the dashboard there is another part of a job's files to fetch. Unexposed,
        # a dashboard on its own origin stopped after the first 40 files and reported success.
        expose_headers=["Content-Disposition", "X-Next-Start", "X-Files-Total"],
    )

# Outermost, so every response (including a sign-in 401 or a CORS preflight) carries a request id.
observability.install(app)

app.mount("/static", StaticFiles(directory=os.path.join(config.BASE_DIR, "static")), name="static")

# Scanner / dashboard UI (ui/). Served from the engine itself so the browser
# sees one origin: no CORS middleware needed, and the phone camera gets HTTPS
# for free on the deployed URL (getUserMedia requires a secure context).
#   /app/            -> launcher
#   /app/scanner.html -> consumer auto-capture scanner
_ui_dir = os.path.join(config.BASE_DIR, "ui")
if os.path.isdir(_ui_dir):
    app.mount("/app", StaticFiles(directory=_ui_dir, html=True), name="ui")

# Offline CDN — serves images stored locally when Cloudinary is unreachable
_local_cdn_dir = os.path.join(config.DATA_DIR, "localcdn")
os.makedirs(_local_cdn_dir, exist_ok=True)
app.mount("/local-cdn", StaticFiles(directory=_local_cdn_dir), name="local-cdn")


# ── HTML ─────────────────────────────────────────────────────────────────

@app.get("/")
async def index():
    return FileResponse(
        os.path.join(config.BASE_DIR, "templates", "index.html"),
        headers={
            "Cache-Control": "no-store, no-cache, must-revalidate",
            "Pragma": "no-cache",
        },
    )


@app.get("/scan")
async def scan_link():
    """Consumer scanner — short link."""
    return RedirectResponse(url="/app/scanner.html")


@app.get("/lab")
async def lab_link():
    """Internal capture + labelling — short link."""
    return RedirectResponse(url="/app/internal.html")


@app.get("/favicon.ico")
async def favicon():
    return FileResponse(os.path.join(config.BASE_DIR, "static", "img", "logo.svg"),
                        media_type="image/svg+xml")


# ── Health (for Render) ──────────────────────────────────────────────────

@app.get("/api/health")
def health():
    return {"status": "ok"}


# ── Patterns API ─────────────────────────────────────────────────────────

class ProductDetails(BaseModel):
    """Consumer-facing product facts captured when a pattern is generated.

    Mirrors the consumer webapp's Product (webapp/truescan-spec.md §6) plus the
    FSSAI licence number. Stored on the pattern and returned by /api/verify so a
    genuine scan can show what the product is.
    """
    model_config = ConfigDict(str_strip_whitespace=True)

    name: str = Field(min_length=1, max_length=200)
    brand: str = Field(min_length=1, max_length=200)
    volume: Optional[str] = Field(None, max_length=50)
    batch_no: str = Field(min_length=1, max_length=100)
    mfg_date: date
    expiry_date: date
    mrp: Optional[str] = Field(None, max_length=50)
    origin: str = Field(min_length=1, max_length=200)
    description: str = Field(min_length=1, max_length=2000)
    fssai_license: Optional[str] = Field(None, pattern=r"^\d{14}$")

    @model_validator(mode="after")
    def _expiry_not_before_mfg(self):
        if self.expiry_date < self.mfg_date:
            raise ValueError("expiry_date must not be before mfg_date")
        return self


class PatternCreate(BaseModel):
    seed: Optional[int] = None
    serial_number: str = "SN-0001"
    label: str = ""
    notes: str = ""
    pattern_size: int = 512
    block_size: int = 16
    # Optional so existing API callers keep working; the admin form always sends it.
    product: Optional[ProductDetails] = None
    # Which brand owns the label; the sample brand when not given.
    brand_id: Optional[int] = None


@app.get("/api/patterns")
def list_patterns():
    db = get_db()
    patterns = [codes.public(p) for p in db.patterns.find({}, {"_id": 0}).sort("created_at", -1)]
    for p in patterns:
        p["verification_count"] = db.verifications.count_documents({"pattern_id": p["id"]})
        p["created_at"] = p["created_at"].isoformat() if hasattr(p["created_at"], "isoformat") else str(p["created_at"])
    return patterns


@app.post("/api/patterns/generate")
def create_pattern(data: PatternCreate, request: Request = None):
    db = get_db()
    result = generate_pattern(
        output_dir=config.PATTERNS_DIR, seed=data.seed,
        serial_number=data.serial_number, pattern_size=data.pattern_size,
        block_size=data.block_size)

    # Upload to Cloudinary
    cloud = upload_to_cloudinary(result["filepath"], folder="phonecdp/patterns")

    pid = get_next_id("patterns")
    brand_id = data.brand_id if data.brand_id is not None else sample_brand_id()
    if codes.find_by_seed(result["seed"], {"_id": 1}):
        raise HTTPException(409, "That seed is already used by another label")
    doc = {
        "id": pid,
        # The seed is stored encrypted, with a token, like every other new code.
        **codes.protect(brand_id, result["seed"], codes.new_token()),
        "serial_number": data.serial_number,
        "label": data.label,
        "filename": result["filename"],
        "image_url": cloud["secure_url"],
        "cloudinary_public_id": cloud["public_id"],
        "pattern_size": data.pattern_size,
        "block_size": data.block_size,
        "engine_version": codes.engine_version(),
        "notes": data.notes,
        "product": data.product.model_dump(mode="json") if data.product else None,
        "brand_id": brand_id,
        "status": codes.LEGACY_ACTIVE,
        "created_at": datetime.utcnow(),
    }
    db.patterns.insert_one(doc)
    if request is not None:
        audit.record(request, "label.create", f"brand:{brand_id}/pattern:{pid}", after={"serials": data.serial_number})

    # Clean up local file
    try:
        os.remove(result["filepath"])
    except OSError:
        pass

    return {
        "id": pid, "seed": result["seed"], "serial_number": data.serial_number,
        "label": data.label, "filename": result["filename"],
        "pattern_size": data.pattern_size, "block_size": data.block_size,
        "created_at": doc["created_at"].isoformat(), "notes": data.notes,
        "image_url": cloud["secure_url"],
        "product": doc["product"],
    }


def _note_label_file(request: Optional[Request], p: dict, kind: str) -> None:
    """Put a label file taken from the lab on record. The brand's own route (brand_api.label_file) calls these
    makers without a request and keeps its own record."""
    if request is not None:
        audit.record(request, "label.download", f"brand:{p.get('brand_id')}/pattern:{p['id']}", after={"file": kind})


def _classic_only(p: dict) -> None:
    """The old single-label designs draw Data Matrix codes; a colour-matrix label has none."""
    if matrix_keys.is_matrix(p):
        raise HTTPException(409, "This is a colour-matrix label: use its label run file, or the pattern + grids PNG or PDF")


def pattern_image_url(p: dict) -> str:
    """The label's pattern image. Bulk print-job labels are created without one; the image is
    deterministic from the seed, so it is generated and stored the first time it's needed.
    A colour-matrix label's pattern comes from its keyed matrix seed."""
    if p.get("image_url"):
        return p["image_url"]
    seed = (matrix_keys.pattern_seed(codes.seed_of(p), p["matrix_key_version"])
            if matrix_keys.is_matrix(p) else codes.seed_of(p))
    result = generate_pattern(
        output_dir=config.PATTERNS_DIR, seed=seed,
        serial_number=p.get("serial_number", ""), pattern_size=p.get("pattern_size", 512),
        block_size=p.get("block_size", 16))
    try:
        cloud = upload_to_cloudinary(result["filepath"], folder="phonecdp/patterns")
    finally:
        try:
            os.remove(result["filepath"])
        except OSError:
            pass
    stored = {"image_url": cloud["secure_url"], "cloudinary_public_id": cloud["public_id"],
              "filename": result["filename"]}
    get_db().patterns.update_one({"id": p["id"]}, {"$set": stored})
    p.update(stored)
    return p["image_url"]


@app.get("/api/patterns/{pid}")
def get_pattern(pid: int):
    db = get_db()
    p = db.patterns.find_one({"id": pid}, {"_id": 0})
    if not p:
        raise HTTPException(404, "Pattern not found")
    p = codes.public(p)
    p["verification_count"] = db.verifications.count_documents({"pattern_id": pid})
    p["created_at"] = p["created_at"].isoformat() if hasattr(p["created_at"], "isoformat") else str(p["created_at"])
    return p


@app.get("/api/patterns/{pid}/download")
def download_pattern(pid: int, request: Request = None):
    db = get_db()
    p = db.patterns.find_one({"id": pid})
    if not p:
        raise HTTPException(404, "Pattern not found")
    # Download from Cloudinary and serve with attachment disposition
    # so the browser downloads instead of opening in a new tab.
    tmp = tempfile.NamedTemporaryFile(suffix=".png", delete=False, dir=config.DATA_DIR)
    tmp.close()
    download_from_cloudinary(pattern_image_url(p), tmp.name)
    filename = p.get("filename", f"{p['serial_number']}.png")
    _note_label_file(request, p, "pattern-png")
    return _send_once(tmp.name, media_type="image/png", filename=filename)


@app.get("/api/patterns/{pid}/pdf")
def download_pattern_pdf(
    pid: int,
    size_mm: float = Query(..., description="Pattern size in mm"),
    request: Request = None,
):
    from reportlab.lib.pagesizes import A4
    from reportlab.lib.units import mm
    from reportlab.pdfgen import canvas
    from reportlab.lib.utils import ImageReader

    db = get_db()
    p = db.patterns.find_one({"id": pid})
    if not p:
        raise HTTPException(404, "Pattern not found")

    # Download pattern image from Cloudinary to temp file
    tmp_img = tempfile.NamedTemporaryFile(suffix=".png", delete=False, dir=config.DATA_DIR)
    tmp_img.close()
    download_from_cloudinary(pattern_image_url(p), tmp_img.name)

    tmp_pdf = tempfile.NamedTemporaryFile(suffix=".pdf", delete=False, dir=config.DATA_DIR)
    tmp_pdf.close()

    page_w, page_h = A4
    pattern_size_pts = size_mm * mm

    c = canvas.Canvas(tmp_pdf.name, pagesize=A4)
    x = (page_w - pattern_size_pts) / 2
    y = (page_h - pattern_size_pts) / 2

    img = ImageReader(tmp_img.name)
    c.drawImage(img, x, y, width=pattern_size_pts, height=pattern_size_pts)

    c.setStrokeColorRGB(0.7, 0.7, 0.7)
    c.setLineWidth(0.25)
    c.rect(x, y, pattern_size_pts, pattern_size_pts)

    c.setFont("Helvetica", 8)
    c.setFillColorRGB(0.4, 0.4, 0.4)
    c.drawString(15 * mm, page_h - 12 * mm,
                 f"PhoneCDP | {p['serial_number']} | "
                 f"{size_mm}mm x {size_mm}mm")

    c.save()

    # Clean up temp image
    try:
        os.remove(tmp_img.name)
    except OSError:
        pass

    pdf_filename = f"{p['serial_number']}_{size_mm}mm.pdf"
    _note_label_file(request, p, "pattern-pdf")
    return _send_once(tmp_pdf.name, media_type="application/pdf",
                        filename=pdf_filename)


@app.get("/api/patterns/{pid}/label-pdf")
def download_pattern_label_pdf(
    pid: int,
    size_mm: float = Query(..., description="Pattern size in mm"),
    request: Request = None,
):
    from reportlab.lib.pagesizes import A4
    from reportlab.lib.units import mm
    from reportlab.pdfgen import canvas
    from reportlab.lib.utils import ImageReader

    db = get_db()
    p = db.patterns.find_one({"id": pid})
    if not p:
        raise HTTPException(404, "Pattern not found")

    _classic_only(p)
    # Render the label PNG background in-process, without OpenCV Auth Block.
    tmp_label_name, extra, tmp_img_name = _render_label_png_file(p, 512, pdf_mode=True)
    qr_x1, qr_y1, qr_w_found, qr_h_found, layout_px = extra

    tmp_pdf = tempfile.NamedTemporaryFile(suffix=".pdf", delete=False, dir=config.DATA_DIR)
    tmp_pdf.close()

    # Get label image dimensions to calculate scaling
    import cv2
    label_img = cv2.imread(tmp_label_name)
    if label_img is None:
        raise HTTPException(500, "Failed to read label image")
    label_h_px, label_w_px = label_img.shape[:2]

    # We want the pattern inside the Auth Block to be EXACTLY size_mm in the PDF.
    # The pattern in layout_px has size layout_px["pattern_rect"][2] (which is pw).
    # Since _render_label_png_file may have scaled the placeholder, we find pat_w_px:
    pat_w_px = (qr_w_found / layout_px["auth_w"]) * layout_px["pattern_rect"][2]
    scale = (size_mm * mm) / pat_w_px  # points per pixel
    label_w_pts = label_w_px * scale
    label_h_pts = label_h_px * scale

    # Center on A4
    page_w, page_h = A4
    ox = (page_w - label_w_pts) / 2
    oy = (page_h - label_h_pts) / 2

    c = canvas.Canvas(tmp_pdf.name, pagesize=A4)
    img = ImageReader(tmp_label_name)
    c.drawImage(img, ox, oy, width=label_w_pts, height=label_h_pts)
    
    # Calculate bottom-left coordinate of the hole in ReportLab coordinates
    hole_x_pts = ox + qr_x1 * scale
    qr_y2 = qr_y1 + qr_h_found
    hole_y_pts = oy + (label_h_px - qr_y2) * scale
    
    from cdp_engine import generate_cropped_dm, split_seed_for_dm, calculate_auth_block_layout
    share_a, share_b = split_seed_for_dm(codes.seed_of(p))
    top_dm_img, top_dm_mods = generate_cropped_dm(share_a)
    right_dm_img, right_dm_mods = generate_cropped_dm(share_b)

    # Scale layout directly into the hole
    sx = qr_w_found / layout_px["auth_w"]
    pw_px = layout_px["pattern_rect"][2]
    qx_px = layout_px["right_dm_rect"][0] - pw_px
    scaled_layout = calculate_auth_block_layout(
        pw_px * sx, qx_px * sx,
        top_dm_img, right_dm_img,
        top_dm_modules=top_dm_mods, right_dm_modules=right_dm_mods,
    )
    
    # Draw pattern
    px, py, pw, ph = scaled_layout["pattern_rect"]
    auth_h_scaled = scaled_layout["auth_h"]
    # ReportLab uses y-up coordinates; OpenCV uses y-down. Convert carefully.
    c.drawImage(ImageReader(tmp_img_name), 
                hole_x_pts + px * scale, 
                hole_y_pts + (auth_h_scaled - py - ph) * scale, 
                width=pw * scale, height=ph * scale)
                
    # Helper to draw DM
    def draw_dm(dm_img, bx, by, bw, bh, num_modules=None, label=""):
        rows, cols = dm_img.shape
        mod_w = bw / cols
        mod_h = bh / rows
        if dm_color_config.DM_COLOR_MODE == "colored":
            # dm_img is the native pixel bitmap (several pixels per module),
            # not a module grid — group native pixels back into module cells
            # so each whole module gets one color, not one per native pixel.
            m_rows, m_cols = num_modules if num_modules is not None else (rows, cols)
            block_h = max(rows // m_rows, 1)
            block_w = max(cols // m_cols, 1)
            for r in range(rows):
                for col in range(cols):
                    if dm_img[r, col] < 128:
                        mx = bx + col * mod_w
                        my = by + r * mod_h
                        # ReportLab y = hole_y + (auth_h - my - mod_h)
                        pdf_x = hole_x_pts + mx * scale
                        pdf_y = hole_y_pts + (auth_h_scaled - my - mod_h) * scale
                        rgb = dm_color_config.dark_color_for_module(
                            r // block_h, col // block_w, seed=label)
                        c.setFillColorRGB(*(v / 255.0 for v in rgb))
                        c.rect(pdf_x, pdf_y, mod_w * scale, mod_h * scale, stroke=0, fill=1)
                    # light modules stay pure white (page background) — no fill
        else:
            c.setFillColorRGB(0, 0, 0)
            for r in range(rows):
                for col in range(cols):
                    if dm_img[r, col] < 128:
                        mx = bx + col * mod_w
                        my = by + r * mod_h
                        # ReportLab y = hole_y + (auth_h - my - mod_h)
                        pdf_x = hole_x_pts + mx * scale
                        pdf_y = hole_y_pts + (auth_h_scaled - my - mod_h) * scale
                        c.rect(pdf_x, pdf_y, mod_w * scale, mod_h * scale, stroke=0, fill=1)

    tx, ty, tw, th = scaled_layout["top_dm_rect"]
    draw_dm(top_dm_img, tx, ty, tw, th, num_modules=top_dm_mods, label="top")

    rot_right_dm = cv2.rotate(right_dm_img, cv2.ROTATE_90_CLOCKWISE)
    rx, ry, rw, rh = scaled_layout["right_dm_rect"]
    draw_dm(rot_right_dm, rx, ry, rw, rh,
            num_modules=(right_dm_mods[1], right_dm_mods[0]), label="right")

    c.save()


    # Clean up
    try:
        os.remove(tmp_label_name)
        os.remove(tmp_img_name)
    except OSError:
        pass

    pdf_filename = f"{p['serial_number']}_label_{size_mm}mm.pdf"
    _note_label_file(request, p, "label-pdf")
    return _send_once(tmp_pdf.name, media_type="application/pdf",
                        filename=pdf_filename)


def _render_label_png_file(p: dict, size_px: int = 512, pdf_mode: bool = False):
    """Render the NINEHAWK branded label PNG for a pattern, in-process.

    Returns the path to a temp PNG file. Shared by the label-png and
    label-pdf endpoints so neither makes an HTTP call back to this same
    server. (That self-call broke on Render: config.PORT reads the env
    PORT Render injects (10000), but gunicorn is hardcoded to bind 8000,
    so the call hit a closed port and 500'd.)
    """
    import cv2
    import numpy as np
    import base64
    from cdp_engine import calculate_auth_block_layout, generate_cropped_dm, split_seed_for_dm, draw_auth_block_opencv

    # Download pattern image from Cloudinary
    tmp_img = tempfile.NamedTemporaryFile(suffix=".png", delete=False, dir=config.DATA_DIR)
    tmp_img.close()
    download_from_cloudinary(pattern_image_url(p), tmp_img.name)

    pat_bgr = cv2.imread(tmp_img.name)
    if pat_bgr is None:
        raise HTTPException(500, "Failed to load pattern image")
    pat_bgr = cv2.resize(pat_bgr, (size_px, size_px), interpolation=cv2.INTER_AREA)


    # Load banner as base64
    banner_b64_path = os.path.join(config.BASE_DIR, "static", "img", "ninehawk_banner_b64.txt")
    banner_img_path = os.path.join(config.BASE_DIR, "static", "img", "ninehawk_banner.png")
    if not os.path.exists(banner_b64_path) and os.path.exists(banner_img_path):
        with open(banner_img_path, "rb") as f:
            b64 = base64.b64encode(f.read()).decode()
        with open(banner_b64_path, "w") as f:
            f.write(b64)
    with open(banner_b64_path) as f:
        banner_b64 = f.read()

    # Calculate layout
    pat = size_px
    quiet_px = int(0.5 * pat / 7.5)
    share_a, share_b = split_seed_for_dm(codes.seed_of(p))
    top_dm_img, top_dm_mods = generate_cropped_dm(share_a)
    right_dm_img, right_dm_mods = generate_cropped_dm(share_b)

    layout = calculate_auth_block_layout(
        pat, quiet_px,
        top_dm_img, right_dm_img,
        top_dm_modules=top_dm_mods, right_dm_modules=right_dm_mods,
    )
    auth_w = int(layout['auth_w'])
    auth_h = int(layout['auth_h'])

    # Encode QR pattern as base64 PNG (use a magenta placeholder, overlay real pixels later)
    placeholder = np.zeros((auth_h, auth_w, 3), dtype=np.uint8)
    placeholder[:] = (255, 0, 255)  # magenta - easy to find
    _, buf = cv2.imencode('.png', placeholder)
    qr_b64 = base64.b64encode(buf).decode()

    # Build HTML label with layered absolute positioning
    card_w = max(int(pat * 1.70), int(auth_w * 1.3))
    card_h = max(int(pat * 3.33), int(auth_h * 2.2))
    frame_pad = int(pat * 0.1446)
    border_gap = int(pat * 0.04)  # padding from card edge to the single border
    cr = int(pat * 0.08)
    ban_h = int(pat * 0.42)
    ban_top = int(pat * 0.16)

    # Calculate QR frame position (from reference: ~65% down the card)
    frame_w = auth_w + 2 * frame_pad
    frame_h = auth_h + 2 * frame_pad
    frame_left = (card_w - frame_w) // 2
    frame_top = int(card_h * 0.58)
    if frame_top + frame_h > card_h - frame_pad:
        frame_top = card_h - frame_h - frame_pad

    # Watermark repeat count to fill card height
    wm_item_h = int(pat * 0.24)
    wm_count = (card_h // wm_item_h) + 2

    html = f"""<!DOCTYPE html>
<html><head><style>
  * {{ margin: 0; padding: 0; box-sizing: border-box; }}
  body {{ width: {card_w}px; height: {card_h}px; overflow: hidden; background: transparent; margin: 0; }}

  /* Layer 6: Card - outer container */
  .card {{
    width: {card_w}px; height: {card_h}px;
    background: white;
    border: none;
    border-radius: {cr}px;
    position: relative;
    overflow: hidden;
  }}
  .card-inner-border {{
    position: absolute;
    top: {border_gap}px; left: {border_gap}px;
    right: {border_gap}px; bottom: {border_gap}px;
    border: 20px solid #222;
    border-radius: {max(1, cr - border_gap)}px;
    pointer-events: none;
    z-index: 0;
  }}

  /* Layer 4: Watermarks - repeating column, clipped to card */
  .watermarks {{
    position: absolute;
    top: {ban_top + ban_h + int(pat*0.05)}px;
    left: 0; right: 0;
    bottom: {int(pat * 0.15)}px;
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: {int(pat * 0.12)}px;
    z-index: 1;
    overflow: hidden;
  }}
  .watermarks img {{
    height: {wm_item_h}px;
    flex-shrink: 0;
    filter: invert(1);
    mix-blend-mode: multiply;
    opacity: 0.18;
  }}

  /* Layer 5: Black banner */
  .banner {{
    position: absolute;
    top: {ban_top + border_gap + 20}px;
    left: {int(pat * 0.05) + border_gap}px;
    right: {int(pat * 0.05) + border_gap}px;
    height: {ban_h}px;
    background: black;
    border-radius: {int(pat * 0.05)}px;
    display: flex;
    align-items: center;
    justify-content: center;
    z-index: 2;
  }}
  .banner img {{ height: 45%; object-fit: contain; }}

  /* Layer 3: "SCAN TO AUTHENTICATE" text */
  .scan-text {{
    position: absolute;
    top: {frame_top - int(pat * 0.35)}px;
    left: 0; right: 0;
    text-align: center;
    font-family: 'Arial Black', 'Impact', sans-serif;
    font-weight: 900;
    font-size: {int(pat * 0.09)}px;
    color: black;
    line-height: 1.5;
    letter-spacing: 2px;
    z-index: 2;
  }}

  /* Layer 2: QR container (white bg covers watermarks) */
  .qr-container {{
    position: absolute;
    top: {frame_top}px;
    left: {frame_left}px;
    width: {frame_w}px;
    height: {frame_h}px;
    background: white;
    border: 10px solid #333;
    border-radius: {int(pat * 0.03)}px;
    display: flex;
    align-items: center;
    justify-content: center;
    z-index: 3;
  }}

  /* Layer 1: QR code */
  .qr-code {{
    border: none;
    line-height: 0;
  }}
  .qr-code img {{
    width: {auth_w}px;
    height: {auth_h}px;
    display: block;
  }}
</style></head>
<body>
<div class="card">
  <!-- Layer 6: inner border -->
  <div class="card-inner-border"></div>

  <!-- Layer 4: Watermark strip (repeating, behind everything) -->
  <div class="watermarks">
    {"".join(f'<img src="data:image/png;base64,{banner_b64}" />' for _ in range(wm_count))}
  </div>

  <!-- Layer 5: Black banner (covers watermarks) -->
  <div class="banner">
    <img src="data:image/png;base64,{banner_b64}" />
  </div>

  <!-- Layer 3: Scan text -->
  <div class="scan-text">SCAN TO<br>AUTHENTICATE</div>

  <!-- Layer 2: QR container (white bg covers watermarks) -->
  <div class="qr-container">
    <!-- Layer 1: QR code -->
    <div class="qr-code">
      <img src="data:image/png;base64,{qr_b64}" />
    </div>
  </div>
</div>
</body>
</html>"""

    # Render HTML to PNG via a subprocess so Playwright's Chromium launch runs
    # in a fresh process with its own event loop — avoids the Windows asyncio
    # SelectorEventLoop limitation when called from FastAPI's thread pool.
    import subprocess
    tmp_html_src = tempfile.NamedTemporaryFile(
        suffix=".html", delete=False, dir=config.DATA_DIR, mode="w", encoding="utf-8"
    )
    tmp_html_src.write(html)
    tmp_html_src.close()

    tmp_html_out = tempfile.NamedTemporaryFile(suffix=".png", delete=False, dir=config.DATA_DIR)
    tmp_html_out.close()

    _render_script = os.path.join(config.BASE_DIR, "_playwright_render.py")
    result = subprocess.run(
        [sys.executable, _render_script,
         tmp_html_src.name, tmp_html_out.name, str(card_w), str(card_h)],
        capture_output=True, text=True, timeout=60,
    )
    os.unlink(tmp_html_src.name)
    if result.returncode != 0:
        raise RuntimeError(f"Playwright render failed: {result.stderr}")

    # Load rendered label, find magenta placeholder, replace with real QR pixels
    label = cv2.imread(tmp_html_out.name)
    # Find magenta region (BGR: 255, 0, 255)
    magenta_mask = (label[:, :, 0] > 200) & (label[:, :, 1] < 50) & (label[:, :, 2] > 200)
    ys, xs = np.where(magenta_mask)
    if len(ys) > 0:
        qr_y1, qr_x1 = ys.min(), xs.min()
        qr_y2, qr_x2 = ys.max() + 1, xs.max() + 1
        qr_h_found = qr_y2 - qr_y1
        qr_w_found = qr_x2 - qr_x1
        
        if pdf_mode:
            # Leave a white hole for ReportLab
            label[qr_y1:qr_y2, qr_x1:qr_x2] = (255, 255, 255)
            pdf_extra = (qr_x1, qr_y1, qr_w_found, qr_h_found, layout)
        else:
            # Resize layout to match the placeholder exactly
            sx = qr_w_found / auth_w
            scaled_layout = calculate_auth_block_layout(
                pat * sx, quiet_px * sx,
                top_dm_img, right_dm_img,
                top_dm_modules=top_dm_mods, right_dm_modules=right_dm_mods,
            )
            auth_canvas = np.ones((qr_h_found, qr_w_found, 3), dtype=np.uint8) * 255
            draw_auth_block_opencv(auth_canvas, scaled_layout, pat_bgr, top_dm_img, right_dm_img)
            label[qr_y1:qr_y2, qr_x1:qr_x2] = auth_canvas
            pdf_extra = None

    # Save final label PNG with 300 DPI metadata so printer drivers do NOT
    # rescale the image with bilinear interpolation (which would introduce grey
    # anti-aliased edge pixels around every DM module).
    tmp_out = tempfile.NamedTemporaryFile(suffix=".png", delete=False, dir=config.DATA_DIR)
    tmp_out.close()
    try:
        from PIL import Image as PILImage
        pil_label = PILImage.fromarray(cv2.cvtColor(label, cv2.COLOR_BGR2RGB))
        pil_label.save(tmp_out.name, dpi=(300, 300))
    except ImportError:
        # Pillow not available — fall back to cv2 (no DPI metadata)
        cv2.imwrite(tmp_out.name, label)


    if pdf_mode:
        return tmp_out.name, pdf_extra, tmp_img.name

    # Clean up pattern temp
    try:
        os.remove(tmp_img.name)
    except OSError:
        pass

    return tmp_out.name


@app.get("/api/patterns/{pid}/label-png")
def download_pattern_label_png(
    pid: int,
    size_px: int = Query(512, description="Pattern size in pixels"),
    request: Request = None,
):
    db = get_db()
    p = db.patterns.find_one({"id": pid})
    if not p:
        raise HTTPException(404, "Pattern not found")

    _classic_only(p)
    out_path = _render_label_png_file(p, size_px)
    png_filename = f"{p['serial_number']}_label.png"
    _note_label_file(request, p, "label-png")
    return _send_once(out_path, media_type="image/png",
                        filename=png_filename)


@app.get("/api/patterns/{pid}/auth-block-png")
def download_pattern_auth_block_png(
    pid: int,
    size_px: int = Query(512, description="Pattern size in pixels"),
    request: Request = None,
):
    """Secure pattern + both DataMatrix codes only, without the label design.

    Draws the same Auth Block the Label PNG carries, the same way: INTER_AREA
    pattern resize, the same layout, INTER_NEAREST + hard-threshold DMs, and
    300 DPI metadata. The label screenshot runs at device scale 1, so its
    placeholder is exactly auth_w x auth_h and this block is pixel-identical
    to the one inside the label.
    """
    import cv2
    import numpy as np
    from cdp_engine import calculate_auth_block_layout, generate_cropped_dm, split_seed_for_dm, draw_auth_block_opencv

    db = get_db()
    p = db.patterns.find_one({"id": pid})
    if not p:
        raise HTTPException(404, "Pattern not found")

    tmp_img = tempfile.NamedTemporaryFile(suffix=".png", delete=False, dir=config.DATA_DIR)
    tmp_img.close()
    download_from_cloudinary(pattern_image_url(p), tmp_img.name)
    pat_bgr = cv2.imread(tmp_img.name)
    try:
        os.remove(tmp_img.name)
    except OSError:
        pass
    if pat_bgr is None:
        raise HTTPException(500, "Failed to load pattern image")
    _note_label_file(request, p, "pattern-matrix-png")
    if matrix_keys.is_matrix(p):
        import matrix_label
        block = matrix_label.render_auth_block(*matrix_keys.grids(codes.seed_of(p), p["matrix_key_version"]),
                                               cv2.cvtColor(pat_bgr, cv2.COLOR_BGR2RGB))
        side = round(matrix_label.AUTH_PX * size_px / matrix_label.PATTERN_PX)
        if side != block.shape[0]:
            block = cv2.resize(block, (side, side), interpolation=cv2.INTER_AREA if side < block.shape[0] else cv2.INTER_NEAREST)
        tmp_out = tempfile.NamedTemporaryFile(suffix=".png", delete=False, dir=config.DATA_DIR)
        tmp_out.close()
        from PIL import Image as PILImage
        PILImage.fromarray(block).save(tmp_out.name, dpi=(300, 300))
        return _send_once(tmp_out.name, media_type="image/png",
                            filename=f"{p['serial_number']}_pattern_grids.png")
    pat_bgr = cv2.resize(pat_bgr, (size_px, size_px), interpolation=cv2.INTER_AREA)

    quiet_px = int(0.5 * size_px / 7.5)
    share_a, share_b = split_seed_for_dm(codes.seed_of(p))
    top_dm_img, top_dm_mods = generate_cropped_dm(share_a)
    right_dm_img, right_dm_mods = generate_cropped_dm(share_b)
    layout = calculate_auth_block_layout(
        size_px, quiet_px,
        top_dm_img, right_dm_img,
        top_dm_modules=top_dm_mods, right_dm_modules=right_dm_mods,
    )
    auth_canvas = np.ones((int(layout['auth_h']), int(layout['auth_w']), 3), dtype=np.uint8) * 255
    draw_auth_block_opencv(auth_canvas, layout, pat_bgr, top_dm_img, right_dm_img)

    tmp_out = tempfile.NamedTemporaryFile(suffix=".png", delete=False, dir=config.DATA_DIR)
    tmp_out.close()
    try:
        from PIL import Image as PILImage
        PILImage.fromarray(cv2.cvtColor(auth_canvas, cv2.COLOR_BGR2RGB)).save(tmp_out.name, dpi=(300, 300))
    except ImportError:
        cv2.imwrite(tmp_out.name, auth_canvas)

    return _send_once(tmp_out.name, media_type="image/png",
                        filename=f"{p['serial_number']}_pattern_matrix.png")


@app.get("/api/patterns/{pid}/auth-block-pdf")
def download_pattern_auth_block_pdf(
    pid: int,
    size_mm: float = Query(..., description="Pattern size in mm"),
    request: Request = None,
):
    """Secure pattern + both DataMatrix codes only, as a PDF without the label.

    Mirrors the Auth Block drawing in label-pdf: the block is laid out at
    512 px, scaled so the pattern is exactly size_mm, the pattern drawn from
    the stored image and each DM module drawn as a vector rect. Centred on A4.
    """
    import cv2
    from reportlab.lib.pagesizes import A4
    from reportlab.lib.units import mm
    from reportlab.pdfgen import canvas
    from reportlab.lib.utils import ImageReader
    from cdp_engine import generate_cropped_dm, split_seed_for_dm, calculate_auth_block_layout

    db = get_db()
    p = db.patterns.find_one({"id": pid})
    if not p:
        raise HTTPException(404, "Pattern not found")

    tmp_img = tempfile.NamedTemporaryFile(suffix=".png", delete=False, dir=config.DATA_DIR)
    tmp_img.close()
    download_from_cloudinary(pattern_image_url(p), tmp_img.name)
    _note_label_file(request, p, "pattern-matrix-pdf")

    if matrix_keys.is_matrix(p):
        import artwork
        import matrix_label
        block_pt = matrix_label.AUTH_PX * (size_mm * mm) / matrix_label.PATTERN_PX
        tmp_pdf = tempfile.NamedTemporaryFile(suffix=".pdf", delete=False, dir=config.DATA_DIR)
        tmp_pdf.close()
        c = canvas.Canvas(tmp_pdf.name, pagesize=A4)
        artwork.draw_matrix_code(c, matrix_keys.grids(codes.seed_of(p), p["matrix_key_version"]), tmp_img.name,
                                 (A4[0] - block_pt) / 2, (A4[1] - block_pt) / 2, size_mm)
        c.save()
        try:
            os.remove(tmp_img.name)
        except OSError:
            pass
        return _send_once(tmp_pdf.name, media_type="application/pdf",
                            filename=f"{p['serial_number']}_pattern_grids_{size_mm}mm.pdf")

    share_a, share_b = split_seed_for_dm(codes.seed_of(p))
    top_dm_img, top_dm_mods = generate_cropped_dm(share_a)
    right_dm_img, right_dm_mods = generate_cropped_dm(share_b)

    # Same two-step layout as label-pdf: 512 px layout, then re-laid out from
    # its pattern width and quiet zone.
    pat = 512
    layout_px = calculate_auth_block_layout(
        pat, int(0.5 * pat / 7.5),
        top_dm_img, right_dm_img,
        top_dm_modules=top_dm_mods, right_dm_modules=right_dm_mods,
    )
    pw_px = layout_px["pattern_rect"][2]
    qx_px = layout_px["right_dm_rect"][0] - pw_px
    scale = (size_mm * mm) / pw_px  # points per pixel
    scaled_layout = calculate_auth_block_layout(
        pw_px, qx_px,
        top_dm_img, right_dm_img,
        top_dm_modules=top_dm_mods, right_dm_modules=right_dm_mods,
    )
    auth_w_scaled = scaled_layout["auth_w"]
    auth_h_scaled = scaled_layout["auth_h"]

    page_w, page_h = A4
    ox = (page_w - auth_w_scaled * scale) / 2
    oy = (page_h - auth_h_scaled * scale) / 2

    tmp_pdf = tempfile.NamedTemporaryFile(suffix=".pdf", delete=False, dir=config.DATA_DIR)
    tmp_pdf.close()
    c = canvas.Canvas(tmp_pdf.name, pagesize=A4)

    # ReportLab uses y-up coordinates; the layout is y-down.
    px, py, pw, ph = scaled_layout["pattern_rect"]
    c.drawImage(ImageReader(tmp_img.name),
                ox + px * scale,
                oy + (auth_h_scaled - py - ph) * scale,
                width=pw * scale, height=ph * scale)

    def draw_dm(dm_img, bx, by, bw, bh, num_modules=None, label=""):
        rows, cols = dm_img.shape
        mod_w = bw / cols
        mod_h = bh / rows
        colored = dm_color_config.DM_COLOR_MODE == "colored"
        if colored:
            m_rows, m_cols = num_modules if num_modules is not None else (rows, cols)
            block_h = max(rows // m_rows, 1)
            block_w = max(cols // m_cols, 1)
        else:
            c.setFillColorRGB(0, 0, 0)
        for r in range(rows):
            for col in range(cols):
                if dm_img[r, col] < 128:
                    pdf_x = ox + (bx + col * mod_w) * scale
                    pdf_y = oy + (auth_h_scaled - (by + r * mod_h) - mod_h) * scale
                    if colored:
                        rgb = dm_color_config.dark_color_for_module(
                            r // block_h, col // block_w, seed=label)
                        c.setFillColorRGB(*(v / 255.0 for v in rgb))
                    c.rect(pdf_x, pdf_y, mod_w * scale, mod_h * scale, stroke=0, fill=1)

    tx, ty, tw, th = scaled_layout["top_dm_rect"]
    draw_dm(top_dm_img, tx, ty, tw, th, num_modules=top_dm_mods, label="top")

    rot_right_dm = cv2.rotate(right_dm_img, cv2.ROTATE_90_CLOCKWISE)
    rx, ry, rw, rh = scaled_layout["right_dm_rect"]
    draw_dm(rot_right_dm, rx, ry, rw, rh,
            num_modules=(right_dm_mods[1], right_dm_mods[0]), label="right")

    c.save()

    try:
        os.remove(tmp_img.name)
    except OSError:
        pass

    return _send_once(tmp_pdf.name, media_type="application/pdf",
                        filename=f"{p['serial_number']}_pattern_matrix_{size_mm}mm.pdf")


@app.get("/api/patterns/{pid}/preview")
def preview_pattern(pid: int):
    db = get_db()
    p = db.patterns.find_one({"id": pid})
    if not p:
        raise HTTPException(404, "Pattern not found")
    return RedirectResponse(url=pattern_image_url(p))


@app.delete("/api/patterns/{pid}")
def delete_pattern(pid: int, request: Request):
    db = get_db()
    p = db.patterns.find_one({"id": pid})
    if not p:
        raise HTTPException(404, "Pattern not found")

    # Delete pattern image from Cloudinary
    if p.get("cloudinary_public_id"):
        destroy_cloudinary(p["cloudinary_public_id"])

    # Delete captured images from Cloudinary
    for v in db.verifications.find({"pattern_id": pid}):
        cid = (v.get("cloudinary_ids") or {}).get("captured")
        if cid:
            destroy_cloudinary(cid)

    db.verifications.delete_many({"pattern_id": pid})
    db.patterns.delete_one({"id": pid})
    audit.record(request, "label.delete", f"brand:{p.get('brand_id')}/pattern:{pid}", before={"serials": p.get("serial_number")})
    return {"message": "Deleted"}


def _forget(path: str) -> None:
    try:
        os.remove(path)
    except OSError:
        pass


def _send_once(path: str, **kwargs) -> FileResponse:
    """Send a file that was made for this one download, then delete it. These were left in the data
    folder for good: it is the server's permanent disk, and print files carry live codes."""
    return FileResponse(path, background=BackgroundTask(_forget, path), **kwargs)


def cleanup_old_uploads(max_age_seconds=86400):
    """Delete files in uploads/ older than max_age_seconds (default 1 day)."""
    now = time.time()
    for fname in os.listdir(config.UPLOADS_DIR):
        fpath = os.path.join(config.UPLOADS_DIR, fname)
        try:
            if os.path.isfile(fpath) and now - os.path.getmtime(fpath) > max_age_seconds:
                os.remove(fpath)
        except OSError:
            pass


# ── Verify API ───────────────────────────────────────────────────────────

# Limits on one scan photo. They stop a file that would exhaust the server, nothing else: a phone's
# photo is 2-6 MB and the scanner sends at most 4096 px on the long side (about 17 megapixels).
MAX_SCAN_BYTES = 20 * 1024 * 1024
MAX_SCAN_PIXELS = 64_000_000
_SCAN_EXTS = {".jpg", ".jpeg", ".png", ".webp", ".bmp"}


def _keep_capture(captured: UploadFile, tag: str = "") -> tuple[str, str, str]:
    """Save one uploaded photo under a name no other upload can share.

    Returns (file name, path, sha256 of the bytes). The name used to be the time to the second, so
    two photos arriving in one second were one file and a scan could be judged on another shopper's
    photo. A file over the size limit, or an image with more pixels than any phone sends, is
    refused with 413 before the engine opens it."""
    ts = datetime.now().strftime("%Y%m%d_%H%M%S")
    ext = os.path.splitext(captured.filename or "")[1].lower()
    if ext not in _SCAN_EXTS:
        ext = ".jpg"
    name = f"capture_{ts}{tag}_{uuid.uuid4().hex[:10]}{ext}"
    path = os.path.join(config.UPLOADS_DIR, name)
    digest, size = hashlib.sha256(), 0
    with open(path, "wb") as f:
        while True:
            chunk = captured.file.read(1024 * 1024)
            if not chunk:
                break
            size += len(chunk)
            if size > MAX_SCAN_BYTES:
                break
            digest.update(chunk)
            f.write(chunk)
    pixels = 0
    if size <= MAX_SCAN_BYTES:
        from PIL import Image
        try:
            with Image.open(path) as header:   # reads the size from the header; decodes nothing
                pixels = header.size[0] * header.size[1]
        except Image.DecompressionBombError:
            pixels = MAX_SCAN_PIXELS + 1   # so large the library itself refuses to open it
        except Exception:
            pixels = 0   # not an image this library knows: the engine gives its own answer
    if size > MAX_SCAN_BYTES or pixels > MAX_SCAN_PIXELS:
        try:
            os.remove(path)
        except OSError:
            pass
        raise HTTPException(413, "That photo is too large. Take a new one with the camera.")
    return name, path, digest.hexdigest()


def _shows_label(result: dict, label: Optional[dict]) -> Optional[bool]:
    """Whether a photo that could not be decoded shows this label, from the cells it did read; None when the
    photo or the label can't tell."""
    if label is None or not result.get("read_cells") or not matrix_keys.is_matrix(label):
        return None
    try:
        return matrix_keys.shows_label(result["read_cells"], codes.seed_of(label), label["matrix_key_version"])
    except (RuntimeError, ValueError, KeyError):        # a key that is no longer configured
        return None


def _plain_note(value) -> str:
    """A note as typed, without control characters and cut to a sane length."""
    return re.sub(r"[\x00-\x1f\x7f]", " ", str(value or ""))[:500]


def _csv_cell(value) -> str:
    """Free text for a CSV cell. A value that starts like a formula is neutralised, so opening the
    export in a spreadsheet cannot run it."""
    text = "" if value is None else str(value)
    return "'" + text if text[:1] in ("=", "+", "-", "@", "\t", "\r") else text


def _safe_diag(diag):
    """Return a JSON/BSON-safe copy of a dm_diagnostic dict: drop the internal
    `raw_results` (pylibdmtx Decoded objects containing bytes) and decode any
    stray bytes. Without this, returning/storing the diagnostic raises
    'Object of type bytes is not JSON serializable'."""
    if not isinstance(diag, dict):
        return {}
    out = {}
    for k, val in diag.items():
        if k == "raw_results":
            continue
        if isinstance(val, bytes):
            out[k] = val.decode("utf-8", "replace")
        elif isinstance(val, list):
            out[k] = [x.decode("utf-8", "replace") if isinstance(x, bytes) else x for x in val]
        else:
            out[k] = val
    return out


@app.post("/api/verify")
async def run_verify(
    captured: UploadFile = File(...),
    print_size_mm: Optional[int] = Form(None),
    notes: str = Form(""),
    # Shopper webapp: exact GPS of the scan when the shopper allowed it.
    lat: Optional[float] = Form(None),
    lng: Optional[float] = Form(None),
    accuracy_m: Optional[float] = Form(None),
    location_status: str = Form("unknown"),
    # The phone's random id for one scan, so the photos of that scan are judged together
    # (scan_decision). Without one (an older app), each photo is judged on its own as before.
    session_id: Optional[str] = Form(None),
    # Set when the scan was started from a label's QR page (/q/<token>): the QR and the SecureCode
    # are one mark, so the photo must show the same label the QR named.
    qr_token: Optional[str] = Form(None, max_length=64),
):
    db = get_db()
    location, location_status = clean_location(lat, lng, accuracy_m, location_status)
    session_id = scan_attempts.clean_session(session_id)
    started = time.monotonic()

    cap_name, cap_path, photo_hash = _keep_capture(captured)

    cleanup_old_uploads()
    note = scan_attempts.clean_note(notes)
    again = scan_attempts.same_photo_again(session_id, photo_hash)
    if again:
        # The very photo that was already sent back, sent again: it proves nothing new. Judged as a
        # second photo it "repeated" its own doubt and made an original "Copy suspected" (28 Dec).
        try:
            os.remove(cap_path)
        except OSError:
            pass
        return {"retake_requested": True, "retake_reasons": [], "reason": again["reason"],
                "try": again["try_no"], "max_tries": scan_decision.MAX_TRIES}
    if note:
        # The scanner's account of how it took the photo (path, torch, zoom, cell size). It comes from the
        # phone, so only plain characters reach the log.
        print(f"[CAPTURE] {note}")

    # DMs → seed → pattern-only ROI → regenerated reference
    classic_reader.apply()
    result = await run_engine(verify_pattern, cap_path, uploads_dir=config.UPLOADS_DIR)
    elapsed_ms = int((time.monotonic() - started) * 1000)
    # Read after the wait for the engine, not before: a photo that queued behind an earlier one of
    # the same scan was judged as if that one had never been sent.
    history = scan_attempts.history(session_id)

    def drop_capture():
        try:
            os.remove(cap_path)
        except OSError:
            pass

    if result.get("verdict") == "UNABLE_TO_VERIFY" and (
            session_id is None or str(result.get("error", "")).startswith("Cannot load image")):
        # Not a photo at all, or an older app without sessions: refused as before. The capture is
        # kept (under uploads/) so it can be inspected.
        if session_id is None and not str(result.get("error", "")).startswith("Cannot load image"):
            scan_attempts.record(session_id=None, decision=None, outcome="unreadable",
                                 attempt=scan_decision.assess(result), elapsed_ms=elapsed_ms, note=note)
        raise HTTPException(422, detail={
            "error":         result.get("error", "Verification failed"),
            "dm_diagnostic": _safe_diag(result.get("dm_diagnostic", {})),
            "capture_file":  cap_name,
        })

    # A colour-matrix photo whose grids stopped the check early (no colour, or grids that match no
    # issued label) has no pattern score for a model to judge.
    matrix = result.get("matrix") or None
    matrix_stopped = bool(matrix) and matrix.get("status") != "ok"
    unread = result.get("verdict") == "UNABLE_TO_VERIFY"

    # A calibration model decides only when one has been deliberately published. With none,
    # judged["verdict"] is None and the engine's own thresholds stand, exactly as before.
    judged = ({"verdict": None, "score": None, "using": "colour grids", "version": None}
              if matrix_stopped or unread else published_model.judge(result))
    score_verdict = judged.get("verdict") or result.get("verdict")

    # Sort this photo, find the code it names (or the code an earlier photo of this scan named),
    # then decide with the scan's earlier photos (scan_decision).
    capture_path = scan_attempts.capture_path(note)
    attempt = scan_decision.assess(result, score_verdict, capture_path)
    if attempt.reason == scan_decision.LABEL_NOT_FOUND:
        # The engine measures nothing on a photo where it finds no label, which left no way to tell
        # why (22 Dec: every first photo of four scans). Keep the photo's own light and sharpness.
        attempt.measures.update(scan_attempts.photo_measures(cap_path))
    seed = attempt.label_id
    p = codes.find_by_seed(seed) if seed is not None else None
    if p is not None and matrix_keys.is_matrix(p) != (result.get("label_format") == matrix_keys.FORMAT):
        # The photo was read as one kind of label and the number it gave belongs to the other. A
        # colour-matrix label's number is printed in its grids for anyone to read, and the older
        # two-code format is checked against a pattern made from the number alone, with no server
        # key: such a print carrying a colour label's number was answered Registered. The number
        # names no code of the format it was read in.
        attempt = scan_decision.Attempt("no_code", scan_decision.NOT_ISSUED, attempt.measures)
        p = None
    if p is not None:
        # This photo names a label: earlier photos of another label are not part of its scan.
        history = scan_attempts.since_label_change(history, p["id"])
    if p is None and seed is None and attempt.kind != "no_code":
        # A photo too poor to name a label belongs to the label an earlier photo named. A photo that
        # read cleanly as a code nobody issued does not: its "Unregistered" answer was being stored
        # against the earlier, real label, with that label's product shown under it.
        earlier = scan_attempts.last_pattern_id(history)
        p = db.patterns.find_one({"id": earlier}) if earlier is not None else None
        same = _shows_label(result, p)
        if same is False:
            # Its cells are another label's: a scan of its own, and nothing seen on the first label counts.
            history = scan_attempts.since_label_change(history, None)
            p = None
        elif same is None and attempt.kind == "label":
            # "Looks like a copy", but of which label nobody can say: an original was marked as copied for
            # an unread copy of another label photographed after it.
            p = None
    attempt.pattern_id = p["id"] if p else None
    prior_scans = (db.verifications.count_documents({"pattern_id": p["id"], "retake_requested": {"$ne": True}})
                   if p else 0)
    decision = scan_decision.decide(attempt, p, history, single=session_id is None, prior_scans=prior_scans,
                                    line=cdp_engine.THRESHOLD_AUTHENTIC)
    # The QR this scan was started from, against the label this photo itself named. A token that
    # names no label, or a photo that named none, changes nothing.
    via_qr, qr_pattern_id = None, None
    if qr_token and p is not None and seed is not None:
        linked = codes.find_by_token(qr_token, {"_id": 0, "id": 1})
        if linked:
            qr_pattern_id = linked["id"]
            via_qr = qr_pattern_id == p["id"]
            if not via_qr:
                decision = scan_decision.codes_differ(decision)
    label_format = result.get("label_format") or ("NH-C1" if matrix else None)

    if not decision.final:
        # A poor photo, or a first doubt about the label: not a scan yet. Nothing is recorded as a
        # scan, no code changes status, and the shopper is asked for another photo, told why.
        attempt_id = scan_attempts.record(session_id=session_id, decision=decision, outcome="retake",
                                          label_format=label_format, elapsed_ms=elapsed_ms, note=note,
                                          photo_hash=photo_hash)
        scan_attempts.keep_photo(attempt_id, cap_path)
        drop_capture()
        answer = {"retake_requested": True, "retake_reasons": result.get("retake_reasons") or [],
                  "reason": decision.reason}
        if session_id is not None:
            answer.update({"try": decision.try_no, "max_tries": scan_decision.MAX_TRIES})
        return answer

    # Upload captured + aligned to Cloudinary / local store
    captured_cloud = upload_to_cloudinary(cap_path, folder="phonecdp/captures")
    aligned_cloud = None
    if result.get("aligned_filename"):
        try:
            aligned_path = os.path.join(config.UPLOADS_DIR, result["aligned_filename"])
            aligned_cloud = upload_to_cloudinary(aligned_path, folder="phonecdp/aligned")
        except Exception:
            pass

    # The pattern score (the engine's, or a published model's) can only lower the result: the code's
    # own status decides whether a positive answer is possible at all (scan_decision, scan_result).
    outcome = {"state": decision.state, "verdict": decision.verdict, "many_checks": decision.many_checks}
    verdict = decision.verdict
    decided_by = decision.decided_by or judged.get("using", "engine thresholds")
    scores = result.get("scores") or {}

    vid = get_next_id("verifications")
    doc = {
        "id":             vid,
        "pattern_id":     p["id"] if p else None,
        "brand_id":       p.get("brand_id") if p else None,
        "location":       location,
        "location_status": location_status,
        # The seed itself is never stored in the clear; its keyed hash finds the same code.
        "seed_hash":      crypto.blind_index("seed", str(seed)) if seed is not None else None,
        "captured_url":   captured_cloud["secure_url"],
        "aligned_url":    aligned_cloud["secure_url"] if aligned_cloud else None,
        "roi_filename":   result.get("roi_filename"),
        "aligned_filename": result.get("aligned_filename"),
        "label_format":   None if unread else result.get("label_format", "classic"),
        # How the colour grids read (staff only): cells, repairs, and why a check stopped early.
        "matrix":         ({k: v for k, v in matrix.items() if k != "points"} if matrix else None),
        "reference_filename": result.get("reference_filename"),
        "detection_filename": result.get("detection_filename"),
        "align_method":   result.get("align_method"),
        "cloudinary_ids": {
            "captured": captured_cloud["public_id"],
            "aligned":  aligned_cloud["public_id"] if aligned_cloud else None,
        },
        "verdict":           verdict,
        "confidence":        judged.get("score") if judged.get("verdict") else result.get("confidence", 0.0),
        # Both answers are kept on every scan, so the two can be compared on real traffic.
        "engine_verdict":    result.get("verdict"),
        "engine_confidence": result.get("confidence", 0.0),
        "decided_by":        decided_by,
        "model_version":     judged.get("version"),
        "score_moire":       scores.get("moire", 0.0),
        "score_color":       scores.get("color", 0.0),
        "score_correlation": scores.get("correlation", 0.0),
        "score_gradient":    scores.get("gradient", 0.0),
        "dm_diagnostic":     _safe_diag(result.get("dm_diagnostic")),
        "retake_requested":  False,
        "retake_reasons":    [],
        "state":             outcome["state"],
        # Why the answer is what it is (scan_decision reason codes; None on a registered result),
        # and on which photo of the scan it came.
        "reason":            decision.reason,
        "session_try":       decision.try_no,
        # True when the scan was started from this label's own QR page, False when from another
        # label's (then `qr_pattern_id` is that label), None when no QR was involved.
        "via_qr":            via_qr,
        "qr_pattern_id":     qr_pattern_id if via_qr is False else None,
        "print_size_mm":     print_size_mm,
        # This field comes from anyone who can reach the scanner, so it is kept as plain text only.
        "notes":             _plain_note(notes),
        # How the phone took the photo (scan_attempts.capture_path); None from an older app.
        "capture_path":      capture_path,
        "created_at":        datetime.utcnow(),
    }
    db.verifications.insert_one(doc)
    scan_attempts.record(session_id=session_id, decision=decision, outcome="answered", label_format=label_format,
                         elapsed_ms=elapsed_ms, note=note, verification_id=vid)
    if p and p.get("status") == codes.PRINTED_OK and outcome["state"] == scan_result.REGISTERED:
        # The first matching scan shows this label reached a shopper.
        db.patterns.update_one({"id": p["id"], "status": codes.PRINTED_OK},
                               {"$set": {"status": codes.IN_MARKET, "first_scanned_at": doc["created_at"]}})
    # This scan joins the label's history: a label whose scans point at copies is flagged now, so
    # this answer already carries the warning.
    flagged = bool(p) and scan_history.check(p["id"]) == codes.FLAGGED

    try:
        os.remove(cap_path)
    except OSError:
        pass

    # The public answer carries facts only. Scores, weights and the recovered seed are kept for the
    # brand and the platform, never sent to the person scanning: they would help someone tune a copy.
    # The reason goes out only as a code (what was seen, not how close it came).
    return {
        "id":             vid,
        "state":          outcome["state"],
        "reason":         decision.reason,
        "verdict":        doc["verdict"],
        "pattern_id":     doc["pattern_id"],
        "pattern_serial": p["serial_number"] if p else None,
        "pattern_label":  p["label"] if p else None,
        "product":        p.get("product") if p else None,
        # Includes this scan, so 1 means this is the first time the label was checked.
        "scan_count":     db.verifications.count_documents({"pattern_id": p["id"], "retake_requested": {"$ne": True}}) if p else 0,
        "many_checks":    outcome["many_checks"],
        # Other scans of this label looked like copies (scan_history): the app warns, whatever this answer.
        "flagged":        flagged,
        "brand_name":     brand_name_for(p),
        # Offers only accompany a registered result, never "could not confirm", and never a label
        # that copies are suspected of: an offer would reward the copy.
        "offer":          (active_offer_for(p) if outcome["state"] == scan_result.REGISTERED and not flagged
                           else None),
        # Colour-matrix labels only, and only on a registered result: the crossing points of the two
        # grids as [x, y, z, d] for the shopper's 3D view. They come from the printed grid colours,
        # which anyone holding the label can see, so they reveal nothing secret.
        "shape":          (matrix.get("points") if matrix and outcome["state"] == scan_result.REGISTERED
                           and matrix.get("status") == "ok" else None),
        "location_status": location_status,
        "created_at":      doc["created_at"].isoformat(),
        "retake_requested":  False,
        "retake_reasons":    [],
    }


@app.post("/api/verify/batch")
async def batch_verify(
    captured_files: list[UploadFile] = File(...),
    pattern_id: int = Form(...),
    print_size_mm: Optional[int] = Form(None),
    notes: str = Form(""),
):
    db = get_db()
    p = db.patterns.find_one({"id": pattern_id})
    if not p:
        raise HTTPException(404, "Pattern not found")

    cleanup_old_uploads()

    # Each capture goes through the same pipeline as a single scan (verify_pattern), which reads
    # the seed from the label's own DataMatrix codes. This path used to call verify_pattern_legacy,
    # which crashed on every call. Here the recovered seed must also be the chosen pattern's:
    # a capture of a different label is reported as an error, not scored against the wrong one.
    expected_seed = codes.seed_of(p)
    results = []
    for i, cap in enumerate(captured_files):
        cap_name, cap_path, _ = _keep_capture(cap, tag=f"_{p['id']}_{i}")

        r = await run_engine(verify_pattern, cap_path, uploads_dir=config.UPLOADS_DIR)
        problem = None
        if r.get("verdict") in ("ERROR", "UNABLE_TO_VERIFY"):
            problem = r.get("error") or "Could not verify this capture"
        elif expected_seed is not None and r.get("seed_recovered") != expected_seed:
            problem = "This capture is of a different label than the selected pattern"
        if problem:
            results.append({"filename": cap.filename, "verdict": "ERROR", "error": problem})
            try:
                os.remove(cap_path)
            except OSError:
                pass
            continue

        # Upload captured + aligned to Cloudinary (aligned needed for analytics)
        captured_cloud = upload_to_cloudinary(cap_path, folder="phonecdp/captures")
        aligned_path = os.path.join(config.UPLOADS_DIR, r["aligned_filename"])
        aligned_cloud = None
        try:
            aligned_cloud = upload_to_cloudinary(aligned_path, folder="phonecdp/aligned")
        except Exception:
            pass

        vid = get_next_id("verifications")
        doc = {
            "id": vid,
            "pattern_id": p["id"],
            "captured_url": captured_cloud["secure_url"],
            "aligned_url": aligned_cloud["secure_url"] if aligned_cloud else None,
            "brand_id": p.get("brand_id"),
            "seed_hash": crypto.blind_index("seed", str(r.get("seed_recovered"))) if r.get("seed_recovered") is not None else None,
            "roi_filename": r.get("roi_filename"),
            "aligned_filename": r["aligned_filename"],
            "cloudinary_ids": {
                "captured": captured_cloud["public_id"],
                "aligned": aligned_cloud["public_id"] if aligned_cloud else None,
            },
            "verdict": r["verdict"],
            "confidence": r["confidence"],
            "score_moire": r["scores"]["moire"],
            "score_color": r["scores"]["color"],
            "score_correlation": r["scores"]["correlation"],
            "score_gradient": r["scores"]["gradient"],
            "align_method": r.get("align_method"),
            "print_size_mm": print_size_mm,
            "notes": notes,
            "created_at": datetime.utcnow(),
        }
        db.verifications.insert_one(doc)

        # Clean up temp captured file (keep markers/aligned for serving)
        try:
            os.remove(cap_path)
        except OSError:
            pass

        results.append({
            "id": vid, "filename": cap.filename, "verdict": doc["verdict"],
            "confidence": doc["confidence"], "scores": r["scores"],
        })

    return {"results": results, "total": len(results)}


@app.get("/api/verify/{vid}")
def get_verification(vid: int):
    db = get_db()
    v = db.verifications.find_one({"id": vid}, {"_id": 0})
    if not v:
        raise HTTPException(404, "Not found")
    p = db.patterns.find_one({"id": v["pattern_id"]})
    return {
        "id": v["id"], "pattern_id": v["pattern_id"],
        "pattern_serial": p["serial_number"] if p else "",
        "pattern_label": p["label"] if p else "",
        "verdict": v.get("verdict", "UNKNOWN"), "confidence": v.get("confidence", 0.0),
        "scores": {
            "moire": v.get("score_moire", 0.0), "color": v.get("score_color", 0.0),
            "correlation": v.get("score_correlation", 0.0), "gradient": v.get("score_gradient", 0.0),
        },
        "weights": {
            "moire": v.get("weight_moire", 0.65),
            "color": v.get("weight_color", 0.10),
            "correlation": v.get("weight_correlation", 0.10),
            "gradient": v.get("weight_gradient", 0.15),
        },
        # Legacy fields (may be None for new-pipeline records)
        "markers_found": v.get("markers_found"),
        "alignment_method": v.get("alignment_method"),
        # New pipeline fields
        "dm_diagnostic":  v.get("dm_diagnostic", {}),
        "roi_filename":   v.get("roi_filename"),
        "reference_filename": v.get("reference_filename"),
        "aligned_filename": v.get("aligned_filename"),
        "detection_filename": v.get("detection_filename"),
        "align_method": v.get("align_method"),
        "print_size_mm": v.get("print_size_mm"),
        "notes": v.get("notes", ""),
        "created_at": v["created_at"].isoformat() if hasattr(v["created_at"], "isoformat") else str(v["created_at"]),
    }


@app.get("/api/verify/{vid}/images/{image_type}")
def get_image(vid: int, image_type: str):
    db = get_db()
    v = db.verifications.find_one({"id": vid})
    if not v:
        raise HTTPException(404, "Not found")

    if image_type == "original":
        p = db.patterns.find_one({"id": v["pattern_id"]})
        if not p:
            raise HTTPException(404, "Pattern not found")
        return RedirectResponse(url=pattern_image_url(p))
    elif image_type == "captured":
        url = v.get("captured_url")
        if not url:
            raise HTTPException(404, "Captured image not available")
        return RedirectResponse(url=url)
    elif image_type in ("markers", "aligned", "roi", "reference", "detection"):
        # 'roi'/'reference'/'detection' are new-pipeline filenames; 'markers' is legacy
        key_map = {"markers": "markers_filename", "aligned": "aligned_filename",
                   "roi": "roi_filename", "reference": "reference_filename",
                   "detection": "detection_filename"}
        filename = v.get(key_map[image_type])
        if not filename:
            raise HTTPException(404, f"{image_type} image not available")
        filepath = os.path.join(config.UPLOADS_DIR, filename)
        if not os.path.isfile(filepath):
            raise HTTPException(404, f"{image_type} image expired")
        return FileResponse(filepath, media_type="image/png")
    else:
        raise HTTPException(400, "Use: original, captured, markers, aligned, roi, reference, detection")


# ── Analytics / research-paper plots ───────────────────────────────────────

def _load_aligned_and_reference(v, db):
    """Fetch aligned + reference grayscale (and RGB) for plot rendering.

    Returns (aligned_gray, reference_gray, aligned_rgb, reference_rgb) or None.
    Tries local aligned file first, falls back to Cloudinary `aligned_url`.
    """
    import cv2
    import numpy as np

    p = db.patterns.find_one({"id": v["pattern_id"]})
    if not p:
        return None

    # Prefer local reference file (new pipeline saves it to uploads_dir)
    ref_bgr = None
    ref_fn = v.get("reference_filename")
    if ref_fn:
        local_ref = os.path.join(config.UPLOADS_DIR, ref_fn)
        if os.path.isfile(local_ref):
            ref_bgr = cv2.imread(local_ref)

    # Fallback: download original from Cloudinary
    if ref_bgr is None:
        ref_tmp = tempfile.NamedTemporaryFile(suffix=".png", delete=False, dir=config.DATA_DIR)
        ref_tmp.close()
        try:
            download_from_cloudinary(pattern_image_url(p), ref_tmp.name)
            ref_bgr = cv2.imread(ref_tmp.name)
        finally:
            try:
                os.remove(ref_tmp.name)
            except OSError:
                pass
    if ref_bgr is None:
        return None

    aligned_bgr = None
    fn = v.get("aligned_filename")
    if fn:
        local = os.path.join(config.UPLOADS_DIR, fn)
        if os.path.isfile(local):
            aligned_bgr = cv2.imread(local)

    if aligned_bgr is None and v.get("aligned_url"):
        a_tmp = tempfile.NamedTemporaryFile(suffix=".png", delete=False, dir=config.DATA_DIR)
        a_tmp.close()
        try:
            download_from_cloudinary(v["aligned_url"], a_tmp.name)
            aligned_bgr = cv2.imread(a_tmp.name)
        finally:
            try:
                os.remove(a_tmp.name)
            except OSError:
                pass

    if aligned_bgr is None:
        return None

    return (
        cv2.cvtColor(aligned_bgr, cv2.COLOR_BGR2GRAY),
        cv2.cvtColor(ref_bgr, cv2.COLOR_BGR2GRAY),
        cv2.cvtColor(aligned_bgr, cv2.COLOR_BGR2RGB),
        cv2.cvtColor(ref_bgr, cv2.COLOR_BGR2RGB),
    )


def _get_per_block_scores(v, db):
    """Return per-block score arrays. Use stored if present, otherwise compute."""
    import numpy as np
    from cdp_analytics import compute_per_block_scores

    stored = v.get("per_block_scores")
    if stored:
        return {k: np.array(arr, dtype=np.float32) for k, arr in stored.items()}

    imgs = _load_aligned_and_reference(v, db)
    if imgs is None:
        raise HTTPException(404, "Aligned image not available — cannot compute analytics")
    aligned_gray, reference_gray, aligned_rgb, reference_rgb = imgs

    p = db.patterns.find_one({"id": v["pattern_id"]})
    bs = (p or {}).get("block_size", 16)
    return compute_per_block_scores(aligned_gray, reference_gray,
                                    aligned_rgb, reference_rgb, block_size=bs)


@app.get("/api/verify/{vid}/plot/{test}/{plot_type}.png")
def get_verification_plot(vid: int, test: str, plot_type: str):
    """Render a single per-block plot.

    test:       moire | correlation | gradient | color
    plot_type:  heatmap | scatter | histogram | delta
    """
    import cv2
    from cdp_analytics import (render_heatmap, render_scatter,
                               render_histogram, render_delta_map)

    db = get_db()
    v = db.verifications.find_one({"id": vid})
    if not v:
        raise HTTPException(404, "Verification not found")

    if test not in ("moire", "correlation", "gradient", "color"):
        raise HTTPException(400, "test must be moire|correlation|gradient|color")
    if plot_type not in ("heatmap", "scatter", "histogram", "delta"):
        raise HTTPException(400, "plot_type must be heatmap|scatter|histogram|delta")

    if plot_type == "delta":
        imgs = _load_aligned_and_reference(v, db)
        if imgs is None:
            raise HTTPException(404, "Aligned image not available")
        png = render_delta_map(imgs[0], imgs[1])
    else:
        scores = _get_per_block_scores(v, db)
        arr = scores[test]
        if plot_type == "heatmap":
            imgs = _load_aligned_and_reference(v, db)
            aligned_gray = imgs[0] if imgs else None
            png = render_heatmap(arr, test, aligned_gray=aligned_gray)
        elif plot_type == "scatter":
            png = render_scatter(arr, test)
        else:
            png = render_histogram(arr, test)

    return StreamingResponse(io.BytesIO(png), media_type="image/png")


@app.get("/api/verify/{vid}/report.pdf")
def get_verification_report_pdf(vid: int):
    """Multi-page PDF with all plots for the verification."""
    from cdp_analytics import render_full_report_pdf

    db = get_db()
    v = db.verifications.find_one({"id": vid})
    if not v:
        raise HTTPException(404, "Verification not found")

    scores = _get_per_block_scores(v, db)
    imgs = _load_aligned_and_reference(v, db)
    aligned_gray = imgs[0] if imgs else None
    reference_gray = imgs[1] if imgs else None

    # Add ISO-formatted timestamp into the dict for the cover page
    v_view = dict(v)
    if "_id" in v_view:
        v_view.pop("_id")
    if v_view.get("created_at"):
        v_view["created_at"] = v_view["created_at"].isoformat() if hasattr(
            v_view["created_at"], "isoformat") else str(v_view["created_at"])

    pdf_bytes = render_full_report_pdf(v_view, scores,
                                       aligned_gray=aligned_gray,
                                       reference_gray=reference_gray)
    return StreamingResponse(
        io.BytesIO(pdf_bytes),
        media_type="application/pdf",
        headers={"Content-Disposition": f'attachment; filename="verification_{vid}_report.pdf"'},
    )


# ── Ground truth (internal labelling) ──────────────────────

class GroundTruth(BaseModel):
    truth: str                                  # genuine | counterfeit | unsure
    counterfeit_type: Optional[str] = None      # laser | photocopier | reprint | screen | other
    operator: Optional[str] = None
    notes: str = ""


@app.post("/api/verify/{vid}/ground-truth")
def set_ground_truth(vid: int, body: GroundTruth):
    """Record what a scan ACTUALLY was, so verdicts can be scored against reality.

    This is the labelled dataset every calibration question depends on: the
    normalisation denominators, the AUTHENTIC/SUSPICIOUS thresholds and the
    CDP_FLAG_* experiments all need ground truth to be settled with data
    rather than simulation.
    """
    if body.truth not in ("genuine", "counterfeit", "unsure"):
        raise HTTPException(400, "truth must be genuine, counterfeit or unsure")

    db = get_db()
    v = db.verifications.find_one({"id": vid})
    if not v:
        raise HTTPException(404, "Verification not found")

    verdict = v.get("verdict")
    # AUTHENTIC is the only verdict that passes a product; SUSPICIOUS and
    # COUNTERFEIT both mean "not accepted", so both count as a reject.
    engine_correct = None
    if body.truth in ("genuine", "counterfeit"):
        engine_accepted = (verdict == "AUTHENTIC")
        engine_correct = (engine_accepted == (body.truth == "genuine"))

    db.verifications.update_one({"id": vid}, {"$set": {
        "ground_truth":     body.truth,
        "counterfeit_type": body.counterfeit_type,
        "gt_operator":      body.operator,
        "gt_notes":         body.notes,
        "gt_at":            datetime.utcnow(),
        "engine_correct":   engine_correct,
    }})
    return {"id": vid, "ground_truth": body.truth, "verdict": verdict,
            "confidence": v.get("confidence"), "engine_correct": engine_correct}


@app.get("/api/results/accuracy")
def accuracy():
    """Confusion matrix over every labelled scan — how well the engine is doing."""
    db = get_db()
    rows = list(db.verifications.find(
        {"ground_truth": {"$in": ["genuine", "counterfeit"]}}, {"_id": 0}))

    tp = fn = fp = tn = 0          # positive = "accepted as genuine"
    for r in rows:
        accepted = (r.get("verdict") == "AUTHENTIC")
        genuine  = (r.get("ground_truth") == "genuine")
        if genuine and accepted:       tp += 1
        elif genuine and not accepted: fn += 1
        elif not genuine and accepted: fp += 1
        else:                          tn += 1

    n = tp + fn + fp + tn
    unsure = db.verifications.count_documents({"ground_truth": "unsure"})
    return {
        "labelled": n,
        "unsure": unsure,
        "accuracy": round((tp + tn) / n, 3) if n else None,
        "confusion": {
            "genuine_accepted":     tp,   # correct pass
            "genuine_rejected":     fn,   # FALSE ALARM — worst for the brand
            "counterfeit_accepted": fp,   # MISS — worst for security
            "counterfeit_rejected": tn,   # correct catch
        },
        "false_alarm_rate": round(fn / (tp + fn), 3) if (tp + fn) else None,
        "miss_rate":        round(fp / (fp + tn), 3) if (fp + tn) else None,
    }


# ── Results API ──────────────────────────────────────────────────────────

@app.get("/api/results")
def list_results(
    verdict: Optional[str] = Query(None),
    pattern_id: Optional[int] = Query(None),
    limit: int = Query(50, le=200),
    offset: int = Query(0),
):
    db = get_db()
    query = {}
    if verdict:
        query["verdict"] = verdict.upper()
    if pattern_id:
        query["pattern_id"] = pattern_id

    total = db.verifications.count_documents(query)
    rows = list(
        db.verifications.find(query, {"_id": 0})
        .sort("created_at", -1)
        .skip(offset)
        .limit(limit)
    )

    # Batch-fetch patterns for serial/label
    pattern_ids = list({r["pattern_id"] for r in rows})
    patterns_map = {}
    if pattern_ids:
        for p in db.patterns.find({"id": {"$in": pattern_ids}}, {"_id": 0}):
            patterns_map[p["id"]] = p

    results = []
    for v in rows:
        p = patterns_map.get(v["pattern_id"], {})
        results.append({
            "id": v["id"], "pattern_id": v["pattern_id"],
            "pattern_serial": p.get("serial_number", ""),
            "pattern_label": p.get("label", ""),
            "verdict": v.get("verdict", "UNKNOWN"), "confidence": v.get("confidence", 0.0),
            "scores": {
                "moire": v.get("score_moire", 0.0), "color": v.get("score_color", 0.0),
                "correlation": v.get("score_correlation", 0.0), "gradient": v.get("score_gradient", 0.0),
            },
            "markers_found": v.get("markers_found", 0),
            "alignment_method": v.get("alignment_method", "unknown"),
            "print_size_mm": v.get("print_size_mm"),
            "notes": v.get("notes", ""),
            "created_at": v["created_at"].isoformat() if hasattr(v["created_at"], "isoformat") else str(v["created_at"]),
        })

    return {"results": results, "total": total}


@app.get("/api/results/stats")
def stats():
    db = get_db()
    tp = db.patterns.count_documents({})
    tv = db.verifications.count_documents({})

    if tv == 0:
        return {
            "total_patterns": tp, "total_verifications": 0,
            "verdicts": {"authentic": 0, "suspicious": 0, "counterfeit": 0},
            "pass_rate": 0, "avg_confidence": 0, "avg_markers": 0,
            "avg_scores": {"moire": 0, "color": 0, "correlation": 0, "gradient": 0},
        }

    pipeline = [{"$group": {
        "_id": None,
        "authentic": {"$sum": {"$cond": [{"$eq": ["$verdict", "AUTHENTIC"]}, 1, 0]}},
        "suspicious": {"$sum": {"$cond": [{"$eq": ["$verdict", "SUSPICIOUS"]}, 1, 0]}},
        "counterfeit": {"$sum": {"$cond": [{"$eq": ["$verdict", "COUNTERFEIT"]}, 1, 0]}},
        "avg_confidence": {"$avg": "$confidence"},
        "avg_markers": {"$avg": "$markers_found"},
        "avg_moire": {"$avg": "$score_moire"},
        "avg_color": {"$avg": "$score_color"},
        "avg_correlation": {"$avg": "$score_correlation"},
        "avg_gradient": {"$avg": "$score_gradient"},
    }}]
    agg = list(db.verifications.aggregate(pipeline))
    # MongoDB averages a field no document has as null (new-pipeline scans store no markers_found).
    s = agg[0] if agg else {}

    auth = s.get("authentic", 0)
    return {
        "total_patterns": tp, "total_verifications": tv,
        "verdicts": {
            "authentic": auth,
            "suspicious": s.get("suspicious", 0),
            "counterfeit": s.get("counterfeit", 0),
        },
        "pass_rate": round(auth / tv * 100, 1) if tv > 0 else 0,
        "avg_confidence": round(float(s.get("avg_confidence") or 0), 3),
        "avg_markers": round(float(s.get("avg_markers") or 0), 1),
        "avg_scores": {
            "moire": round(float(s.get("avg_moire") or 0), 3),
            "color": round(float(s.get("avg_color") or 0), 3),
            "correlation": round(float(s.get("avg_correlation") or 0), 3),
            "gradient": round(float(s.get("avg_gradient") or 0), 3),
        },
    }


@app.get("/api/results/export")
def export_csv():
    db = get_db()
    rows = list(db.verifications.find({}, {"_id": 0}).sort("created_at", -1))

    # Batch-fetch patterns
    pattern_ids = list({r["pattern_id"] for r in rows})
    patterns_map = {}
    if pattern_ids:
        for p in db.patterns.find({"id": {"$in": pattern_ids}}, {"_id": 0}):
            patterns_map[p["id"]] = p

    out = io.StringIO()
    w = csv.writer(out)
    w.writerow(["ID", "Date", "Pattern ID", "Serial", "Label", "Verdict", "Confidence",
                "Moire", "Color", "Correlation", "Gradient", "Markers", "Alignment",
                "Print Size (mm)", "Notes"])
    for v in rows:
        p = patterns_map.get(v["pattern_id"], {})
        created = v["created_at"].strftime("%Y-%m-%d %H:%M:%S") if hasattr(v["created_at"], "strftime") else str(v["created_at"])
        w.writerow([
            v["id"], created, v["pattern_id"],
            _csv_cell(p.get("serial_number", "")), _csv_cell(p.get("label", "")), v.get("verdict", "UNKNOWN"),
            f"{v.get('confidence', 0.0):.3f}", f"{v.get('score_moire', 0.0):.3f}",
            f"{v.get('score_color', 0.0):.3f}", f"{v.get('score_correlation', 0.0):.3f}",
            f"{v.get('score_gradient', 0.0):.3f}", v.get("markers_found", 0),
            v.get("alignment_method", "unknown"), v.get("print_size_mm", ""),
            _csv_cell(v.get("notes", "")),
        ])
    out.seek(0)
    return StreamingResponse(iter([out.getvalue()]), media_type="text/csv",
                             headers={"Content-Disposition": "attachment; filename=phonecdp_results.csv"})


@app.delete("/api/results/{rid}")
def delete_result(rid: int):
    db = get_db()
    v = db.verifications.find_one({"id": rid})
    if not v:
        raise HTTPException(404, "Not found")

    # Delete captured from Cloudinary
    cid = (v.get("cloudinary_ids") or {}).get("captured")
    if cid:
        destroy_cloudinary(cid)

    db.verifications.delete_one({"id": rid})
    return {"message": "Deleted"}


@app.patch("/api/results/{rid}/notes")
def update_notes(rid: int, body: dict):
    db = get_db()
    notes = _plain_note(body.get("notes", ""))
    result = db.verifications.update_one({"id": rid}, {"$set": {"notes": notes}})
    if result.matched_count == 0:
        raise HTTPException(404, "Not found")
    return {"message": "Updated", "notes": notes}


# ── Startup ──────────────────────────────────────────────────────────────

# ── Consumer webapp API ───────────────────────────────────────────────────

_EMAIL_PATTERN = r"^[^\s@]+@[^\s@]+\.[^\s@]+$"


@app.get("/api/products/{pid}")
def get_product(pid: int):
    """Product details for a pattern, and nothing else from the pattern record."""
    db = get_db()
    p = db.patterns.find_one({"id": pid}, {"_id": 0, "id": 1, "serial_number": 1, "product": 1})
    if not p or not p.get("product"):
        raise HTTPException(404, "Product not found")
    return {"pattern_id": p["id"], "serial_number": p["serial_number"], "product": p["product"]}


class WarrantyCreate(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True)

    pattern_id: int
    name: str = Field(min_length=1, max_length=200)
    email: str = Field(max_length=254, pattern=_EMAIL_PATTERN)
    purchase_date: date

    @model_validator(mode="after")
    def _purchase_not_in_future(self):
        if self.purchase_date > date.today():
            raise ValueError("purchase_date can't be in the future")
        return self


@app.post("/api/warranties")
def create_warranty(body: WarrantyCreate):
    db = get_db()
    if not db.patterns.find_one({"id": body.pattern_id}):
        raise HTTPException(404, "Product not found")
    sent = body.model_dump(mode="json")
    # The same pack and the same person is one warranty, however often the form is sent: the details are
    # corrected on it, and what they were before is kept.
    same = next((w for w in db.warranties.find({"pattern_id": body.pattern_id}, {"_id": 0})
                 if str(w.get("email", "")).lower() == body.email.lower()), None)
    if same:
        changed = {k: same.get(k) for k in ("name", "purchase_date") if same.get(k) != sent[k]}
        if changed:
            db.warranties.update_one({"id": same["id"]}, {"$set": {k: sent[k] for k in changed},
                                                          "$push": {"earlier": {**changed, "until": datetime.utcnow()}}})
        return {"ok": True}
    db.warranties.insert_one({"id": get_next_id("warranties"), **sent, "created_at": datetime.utcnow()})
    return {"ok": True}


# The brand dashboard creates and downloads labels through the same code as the admin UI.
register_label_tools(
    create=create_pattern, pattern_model=PatternCreate,
    pattern_png=download_pattern,
    label_png=download_pattern_label_png, label_pdf=download_pattern_label_pdf,
    matrix_png=download_pattern_auth_block_png, matrix_pdf=download_pattern_auth_block_pdf,
)


@app.on_event("startup")
def startup():
    import warnings
    # Production refuses to boot without its keys or database rather than running half-configured
    # (this used to fall back to a local JSON file on a disk that is wiped on every deploy).
    for message in config.validate():
        warnings.warn(f"[startup] {message}", RuntimeWarning)
    try:
        init_db()
    except Exception as exc:
        if config.IS_PRODUCTION:
            raise
        warnings.warn(f"[startup] DB init raised unexpectedly: {exc}", RuntimeWarning)
    try:
        ensure_sample_brand()
    except Exception as exc:
        import warnings
        warnings.warn(f"[startup] Sample brand setup failed: {exc}", RuntimeWarning)
    # After the sample brand, so every old code has a brand (and so its own encryption key).
    try:
        migration.run()
    except Exception as exc:
        if config.IS_PRODUCTION:
            raise
        warnings.warn(f"[startup] Data upgrade failed: {exc}", RuntimeWarning)


# ── Health ────────────────────────────────────────────────────────────────

@app.get("/health")
def health():
    """Lightweight health check — reports DB connectivity status."""
    import database as _db_mod
    db_ok = is_db_available()
    return {
        "status":   "ok" if db_ok else "degraded",
        "db":       "mongodb" if db_ok else "offline-local",
        "db_error": _db_mod._db_error,
        "offline":  _db_mod._offline,
    }


if __name__ == "__main__":
    uvicorn.run("app:app", host="0.0.0.0", port=config.PORT)
