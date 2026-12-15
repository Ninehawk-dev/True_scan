"""Calibration: a separate place to test whether labelled scans can beat the engine's own thresholds.

Everything here is isolated from live scanning. It writes only to its own collections, never to
verifications, patterns or anything a brand dashboard reads, and the rule it fits is applied only
to calibration scans. /api/verify keeps the engine's built-in thresholds whatever happens here.

Reached with a passcode (CALIBRATION_PASSCODE on the engine), because it is a testing tool that
happens to live in the shopper app.
"""
import os
import secrets
import tempfile
import urllib.request
from datetime import datetime
from typing import Literal, Optional

from fastapi import APIRouter, File, Form, HTTPException, Query, Request, UploadFile

import calibration
import config
from api.brand_api import active_offer_for, brand_name_for
from cdp_engine import verify_pattern
from database import get_db, get_next_id, upload_to_cloudinary

router = APIRouter()
MODEL_ID = 1


def _texture_of(result: dict) -> Optional[dict]:
    """Fine-detail measures taken from the aligned crop the pipeline already produced.

    Copying flattens a printed pattern's micro-texture; the engine's four scores miss this on some
    prints, so the calibration measures it directly. Read-only: nothing here changes the pipeline.
    """
    import cv2
    import numpy as np

    name = result.get("roi_filename") or result.get("aligned_filename")
    if not name:
        return None
    image = cv2.imread(os.path.join(config.UPLOADS_DIR, name))
    if image is None:
        return None
    gray = cv2.cvtColor(image, cv2.COLOR_BGR2GRAY).astype(np.float32)
    spectrum = np.fft.fftshift(np.abs(np.fft.fft2(gray - gray.mean())))
    height, width = gray.shape
    yy, xx = np.ogrid[:height, :width]
    radius = np.sqrt((yy - height // 2) ** 2 + (xx - width // 2) ** 2) / (min(height, width) / 2)
    total = float(spectrum.sum()) + 1e-9
    detail = gray - cv2.GaussianBlur(gray, (0, 0), 2)
    return {
        "high_freq": round(float(spectrum[radius > 0.5].sum() / total), 6),
        "mid_freq": round(float(spectrum[(radius > 0.2) & (radius <= 0.5)].sum() / total), 6),
        "local_contrast": round(float(np.mean(cv2.GaussianBlur(detail ** 2, (0, 0), 4) ** 0.5)), 4),
        "roi_px": int(min(gray.shape)),
    }
MAX_CAPTURE_BYTES = 12 * 1024 * 1024


def _iso(value):
    return value.isoformat() if hasattr(value, "isoformat") else value


def _check_passcode(request: Request) -> None:
    expected = config.CALIBRATION_PASSCODE
    if not expected:
        raise HTTPException(503, "Calibration is switched off. Set CALIBRATION_PASSCODE on the engine to turn it on.")
    given = request.headers.get("x-calibration-passcode", "")
    if not secrets.compare_digest(given.strip(), expected):
        raise HTTPException(401, "Wrong calibration passcode.")


def _model() -> dict:
    return get_db().calibration_models.find_one({"id": MODEL_ID}, {"_id": 0}) or {}


def _samples() -> list[dict]:
    return list(get_db().calibration_scans.find({}, {"_id": 0}))


def _refit() -> dict:
    model = calibration.fit(_samples())
    model.update({"id": MODEL_ID, "updated_at": datetime.utcnow()})
    get_db().calibration_models.update_one({"id": MODEL_ID}, {"$set": model}, upsert=True)
    return model


def _model_out(model: dict) -> dict:
    return {k: _iso(v) for k, v in model.items() if k not in ("_id", "weights", "bias", "mean", "std")}


def _scan_out(scan: dict) -> dict:
    return {k: _iso(v) for k, v in scan.items()
            if k in ("id", "truth", "engine_verdict", "calibrated_verdict", "confidence", "scores", "serial",
                     "created_at", "note", "photo_url")}


@router.get("/api/calibration/summary")
def summary(request: Request, limit: int = Query(20, ge=1, le=100)):
    _check_passcode(request)
    scans = sorted(_samples(), key=lambda s: s["created_at"], reverse=True)
    return {"model": _model_out(_model()), "total": len(scans), "scans": [_scan_out(s) for s in scans[:limit]]}


@router.post("/api/calibration/scans")
async def add_scan(request: Request, captured: UploadFile = File(...),
                   truth: Literal["original", "counterfeit"] = Form(...),
                   note: str = Form("", max_length=200)):
    """Score a test scan with the engine's own pipeline, keep it with its label, and refit."""
    _check_passcode(request)
    data = await captured.read(MAX_CAPTURE_BYTES + 1)
    if len(data) > MAX_CAPTURE_BYTES:
        raise HTTPException(413, "That photo is too large.")
    suffix = os.path.splitext(captured.filename or "")[1] or ".jpg"
    tmp = tempfile.NamedTemporaryFile(suffix=suffix, delete=False, dir=config.UPLOADS_DIR)
    tmp.write(data)
    tmp.close()
    try:
        result = verify_pattern(tmp.name, uploads_dir=config.UPLOADS_DIR)
        if result.get("verdict") == "UNABLE_TO_VERIFY":
            raise HTTPException(422, result.get("error") or "Couldn't read the SecureCode in that photo. Move closer and try again.")
        scores = {key: result["scores"].get(key) for key in calibration.SCORE_KEYS}
        seed = result.get("seed_recovered")
        pattern = get_db().patterns.find_one({"seed": seed}, {"_id": 0, "serial_number": 1}) if seed is not None else None
        photo_url = None
        try:
            photo_url = upload_to_cloudinary(tmp.name, folder="phonecdp/calibration")["secure_url"]
        except Exception:
            photo_url = None  # keeping the scan matters more than keeping the photo
        scan = {"id": get_next_id("calibration_scans"), "truth": truth, "note": note.strip() or None,
                "texture": _texture_of(result),
                "engine_verdict": result.get("verdict"), "confidence": result.get("confidence"), "scores": scores,
                "serial": (pattern or {}).get("serial_number"), "seed": seed, "photo_url": photo_url,
                "created_at": datetime.utcnow()}
        before = _model()
        judged = (calibration.apply(before, scores, scan["confidence"], scan["texture"])
                  if before.get("ready") else {"verdict": None, "using": "none"})
        scan["calibrated_verdict"] = judged["verdict"]
        get_db().calibration_scans.insert_one(dict(scan))
        model = _refit()
        return {"scan": _scan_out(scan),
                "engine": {"verdict": scan["engine_verdict"], "confidence": scan["confidence"], "correct": (scan["engine_verdict"] == "AUTHENTIC") == (truth == "original")},
                "calibrated": {**judged, "correct": None if judged["verdict"] is None else (judged["verdict"] == "AUTHENTIC") == (truth == "original")},
                "model": _model_out(model)}
    finally:
        try:
            os.remove(tmp.name)
        except OSError:
            pass


@router.post("/api/calibration/fit")
def fit_now(request: Request):
    """Recalibrate from the labelled scans collected so far."""
    _check_passcode(request)
    return {"model": _model_out(_refit())}


@router.post("/api/calibration/check")
async def check_scan(request: Request, captured: UploadFile = File(...)):
    """Judge a photo with the calibrated rule, to see whether calibration helps.

    This is the test scanner: it is not a labelled example, so it never joins the calibration data
    and never changes the rule. The live scanner is untouched by it either way.
    """
    _check_passcode(request)
    data = await captured.read(MAX_CAPTURE_BYTES + 1)
    if len(data) > MAX_CAPTURE_BYTES:
        raise HTTPException(413, "That photo is too large.")
    suffix = os.path.splitext(captured.filename or "")[1] or ".jpg"
    tmp = tempfile.NamedTemporaryFile(suffix=suffix, delete=False, dir=config.UPLOADS_DIR)
    tmp.write(data)
    tmp.close()
    try:
        result = verify_pattern(tmp.name, uploads_dir=config.UPLOADS_DIR)
        if result.get("verdict") == "UNABLE_TO_VERIFY":
            raise HTTPException(422, result.get("error") or "Couldn't read the SecureCode in that photo. Move closer and try again.")
        scores = {key: result["scores"].get(key) for key in calibration.SCORE_KEYS}
        seed = result.get("seed_recovered")
        pattern = get_db().patterns.find_one({"seed": seed}, {"_id": 0, "serial_number": 1}) if seed is not None else None
        model = _model()
        texture = _texture_of(result)
        judged = calibration.apply(model, scores, result.get("confidence"), texture)
        checked = {"id": get_next_id("calibration_checks"), "engine_verdict": result.get("verdict"),
                   "confidence": result.get("confidence"), "scores": scores, "calibrated_verdict": judged["verdict"],
                   "serial": (pattern or {}).get("serial_number"), "created_at": datetime.utcnow()}
        get_db().calibration_checks.insert_one(dict(checked))
        return {"engine": {"verdict": checked["engine_verdict"], "confidence": checked["confidence"]},
                "calibrated": judged, "serial": checked["serial"], "model": _model_out(model)}
    finally:
        try:
            os.remove(tmp.name)
        except OSError:
            pass


@router.post("/api/calibration/measure")
def measure_stored(request: Request, limit: int = Query(5, ge=1, le=20)):
    """Measure image detail on scans taken before this existed, a few at a time.

    Each one is re-scored from its stored photo. The labels and the live scanner are untouched.
    """
    _check_passcode(request)
    db = get_db()
    pending = [s for s in _samples() if not calibration.has_texture(s) and s.get("photo_url")]
    done, failed = 0, 0
    for scan in pending[:limit]:
        tmp = tempfile.NamedTemporaryFile(suffix=".jpg", delete=False, dir=config.UPLOADS_DIR)
        tmp.close()
        try:
            urllib.request.urlretrieve(scan["photo_url"], tmp.name)
            result = verify_pattern(tmp.name, uploads_dir=config.UPLOADS_DIR)
            texture = None if result.get("verdict") == "UNABLE_TO_VERIFY" else _texture_of(result)
            if texture:
                db.calibration_scans.update_one({"id": scan["id"]}, {"$set": {"texture": texture}})
                done += 1
            else:
                failed += 1
        except Exception:
            failed += 1
        finally:
            try:
                os.remove(tmp.name)
            except OSError:
                pass
    model = _refit()
    return {"measured": done, "failed": failed, "remaining": max(len(pending) - limit, 0), "model": _model_out(model)}


@router.post("/api/calibration/verify")
async def calibrated_verify(request: Request, captured: UploadFile = File(...),
                            location_status: str = Form("unavailable"), lat: Optional[float] = Form(None),
                            lng: Optional[float] = Form(None), accuracy_m: Optional[float] = Form(None)):
    """The shopper's verification, answered by the calibration instead of the engine's thresholds.

    The response is shaped exactly like /api/verify so the scanner's own screens — verifying,
    verdict, product details, offers — work unchanged for a demo. Read-only: no verification is
    recorded, no scan count moves, and the live endpoint keeps its own thresholds.
    """
    _check_passcode(request)
    del location_status, lat, lng, accuracy_m  # a demo scan is not recorded, so no location is kept
    data = await captured.read(MAX_CAPTURE_BYTES + 1)
    if len(data) > MAX_CAPTURE_BYTES:
        raise HTTPException(413, "That photo is too large.")
    suffix = os.path.splitext(captured.filename or "")[1] or ".jpg"
    tmp = tempfile.NamedTemporaryFile(suffix=suffix, delete=False, dir=config.UPLOADS_DIR)
    tmp.write(data)
    tmp.close()
    try:
        result = verify_pattern(tmp.name, uploads_dir=config.UPLOADS_DIR)
        if result.get("verdict") == "UNABLE_TO_VERIFY":
            raise HTTPException(422, detail={"error": result.get("error", "Verification failed")})
        scores = {key: result["scores"].get(key) for key in calibration.SCORE_KEYS}
        seed = result.get("seed_recovered")
        db = get_db()
        pattern = db.patterns.find_one({"seed": seed}, {"_id": 0}) if seed is not None else None
        judged = calibration.apply(_model(), scores, result.get("confidence"), _texture_of(result))
        verdict = judged["verdict"] or result.get("verdict")
        return {
            "id": 0,
            "pattern_id": pattern["id"] if pattern else None,
            "pattern_serial": pattern.get("serial_number") if pattern else None,
            "product": pattern.get("product") if pattern else None,
            # The label's real scan count; a demo scan doesn't add to it.
            "scan_count": db.verifications.count_documents({"pattern_id": pattern["id"]}) if pattern else 0,
            "brand_name": brand_name_for(pattern),
            "offer": active_offer_for(pattern) if verdict == "AUTHENTIC" else None,
            "verdict": verdict,
            "confidence": judged.get("score") if judged.get("verdict") else result.get("confidence"),
            "engine_verdict": result.get("verdict"),
            "engine_confidence": result.get("confidence"),
            "decided_by": judged.get("using", "engine thresholds"),
            "scores": result["scores"],
            "seed_recovered": seed,
            "capture_quality": result.get("capture_quality"),
            "retake_requested": result.get("retake_requested", False),
            "retake_reasons": result.get("retake_reasons", []),
            "created_at": datetime.utcnow().isoformat(),
        }
    finally:
        try:
            os.remove(tmp.name)
        except OSError:
            pass


@router.get("/api/calibration/checks")
def list_checks(request: Request, limit: int = Query(10, ge=1, le=50)):
    """Recent test scans, newest first."""
    _check_passcode(request)
    rows = sorted(get_db().calibration_checks.find({}, {"_id": 0}), key=lambda c: c["created_at"], reverse=True)[:limit]
    return [{k: _iso(v) for k, v in row.items() if k != "scores"} for row in rows]


@router.delete("/api/calibration/scans/{sid}")
def remove_scan(sid: int, request: Request):
    """Drop a scan that was labelled wrongly, and refit without it."""
    _check_passcode(request)
    db = get_db()
    if not db.calibration_scans.find_one({"id": sid}):
        raise HTTPException(404, "That calibration scan doesn't exist.")
    db.calibration_scans.delete_one({"id": sid})
    return {"ok": True, "model": _model_out(_refit())}


@router.post("/api/calibration/reset")
def reset(request: Request):
    """Throw the calibration away and start again. Live scanning is unaffected either way."""
    _check_passcode(request)
    db = get_db()
    for scan in list(db.calibration_scans.find({}, {"_id": 0, "id": 1})):
        db.calibration_scans.delete_one({"id": scan["id"]})
    for check in list(db.calibration_checks.find({}, {"_id": 0, "id": 1})):
        db.calibration_checks.delete_one({"id": check["id"]})
    db.calibration_models.delete_one({"id": MODEL_ID})
    return {"ok": True, "model": _model_out(_refit())}
