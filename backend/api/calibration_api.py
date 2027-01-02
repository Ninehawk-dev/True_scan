"""Calibration: a separate place to test whether labelled scans can beat the engine's own thresholds.

Everything here is isolated from live scanning. Its data lives in a database of its own
(bench_store: Postgres on the server), never in the live MongoDB, so it can't touch verifications,
patterns or anything a brand dashboard reads; it only reads labels there to name the one in a
photo. The rule it fits is applied only to calibration scans. /api/verify keeps the engine's
built-in thresholds whatever happens here, until a model is deliberately published (publish_api).

Reached with a passcode (CALIBRATION_PASSCODE on the engine), because it is a testing tool that
happens to live in the shopper app.
"""
import os
import tempfile
import time
import urllib.request
from datetime import datetime
from typing import Literal, Optional

from fastapi import APIRouter, File, Form, HTTPException, Query, Request, UploadFile

import calibration
import cdp_engine
import classic_reader
import config
from api.brand_api import active_offer_for, brand_name_for
from cdp_engine import verify_pattern
from engine_runner import run_engine
import bench_store
import matrix_keys
import passcode
import scan_attempts
import codes
import scan_decision
import scan_result
from database import get_db, keep_private_file, upload_to_cloudinary
from texture import texture_of

router = APIRouter()
MODEL_ID = 1


# The texture measures moved to texture.py so the live scanner can use them too.
_texture_of = texture_of
MAX_CAPTURE_BYTES = 12 * 1024 * 1024
# The earlier photos of demo scans still going on: session id -> (when, attempts). In memory only, because a
# demo scan records nothing; lost on a restart, which costs the tester one more photo.
_demo_scans: dict[str, tuple[float, list]] = {}
_DEMO_SECONDS = scan_attempts.SESSION_WINDOW.total_seconds()


def _demo_history(session: Optional[str]) -> list:
    now = time.monotonic()
    for old in [key for key, (at, _) in _demo_scans.items() if now - at > _DEMO_SECONDS]:
        del _demo_scans[old]
    return list(_demo_scans.get(session, (now, []))[1]) if session else []


def _iso(value):
    return value.isoformat() if hasattr(value, "isoformat") else value


def _check_passcode(request: Request) -> None:
    passcode.check(request)


def _store() -> bench_store.Store:
    """The calibration and bench database, or a plain 503 when the server has none."""
    try:
        return bench_store.store()
    except bench_store.NotConfigured as exc:
        raise HTTPException(503, f"Calibration is switched off: {exc}")


def _model() -> dict:
    return _store().get("calibration_models", MODEL_ID) or {}


def _samples() -> list[dict]:
    return _store().all("calibration_scans")


def _refit() -> dict:
    model = calibration.fit(_samples())
    model.update({"id": MODEL_ID, "updated_at": datetime.utcnow()})
    _store().put("calibration_models", MODEL_ID, model)
    return model


def _model_out(model: dict) -> dict:
    return {k: _iso(v) for k, v in model.items() if k not in ("_id", "weights", "bias", "mean", "std")}


def _scan_out(scan: dict) -> dict:
    return {k: _iso(v) for k, v in scan.items()
            if k in ("id", "truth", "truth_type", "phone", "light", "engine_verdict", "calibrated_verdict",
                     "confidence", "scores", "serial", "created_at", "note", "photo_url")}


@router.get("/api/calibration/summary")
def summary(request: Request, limit: int = Query(20, ge=1, le=100)):
    _check_passcode(request)
    scans = sorted(_samples(), key=lambda s: s["created_at"], reverse=True)
    return {"model": _model_out(_model()), "total": len(scans), "scans": [_scan_out(s) for s in scans[:limit]]}


_GRID_MESSAGES = {
    "colour_missing": "The colour grids show no colour (a black-and-white copy?).",
    "uncorrectable": "The colour grids were found but couldn't be read. Hold steady, move a little closer and try again.",
    "align_failed": "The colour grids were found but couldn't be lined up. Try again with the whole label in view.",
    "grids_unreadable": "The colour grids were found but couldn't be read. Hold steady, add light and try again.",
}
_RETAKE_MESSAGE = "The colours were too weak to read the grids reliably. Add light, hold steady and try again."


def _grid_read(result: dict, truth: str, note: str):
    """How a colour-matrix label's grids read on this test scan (None for classic labels).

    Every read is kept in calibration_grid_reads, so read accuracy can be measured per phone and
    light. A scan whose grids stopped the check (no colour, unreadable, or not matching an issued
    label) has no pattern score, so it never joins the calibration data: it is refused with a
    plain reason after it is recorded."""
    matrix = result.get("matrix")
    if not matrix:
        return None
    grids = {k: v for k, v in matrix.items() if k != "points"}
    _store().insert("calibration_grid_reads", {
        "truth": truth, "note": note.strip() or None, "grids": grids, "created_at": datetime.utcnow()})
    status = grids.get("status")
    if status != "ok":
        reason = _GRID_MESSAGES.get(status) or (
            _RETAKE_MESSAGE if result.get("retake_requested") else "The colour grids don't match any issued label.")
        raise HTTPException(422, f"{reason} Recorded as a grid read; not added to calibration.")
    return grids


# What the person at the bench says the photographed label is. "original" and "counterfeit" are the
# two kinds the calibration fits on; each copy type is kept separately so acceptance can be reported
# per type, and a reprint (the same print file printed again) is kept but never fitted: it is a
# second original as far as any print check can tell.
TRUTH_TYPES = ("original", "counterfeit", "copy_bw", "copy_colour", "copy_scan_print", "copy_screen", "reprint")


def _fit_truth(truth_type: str) -> str:
    if truth_type == "original":
        return "original"
    if truth_type == "reprint":
        return "reprint"
    return "counterfeit"


def _keep_bench_photo(path: str, attempt_id: int) -> Optional[str]:
    """Keep the bench photo on the server's own disk (never served), for replaying later."""
    try:
        return keep_private_file(path, "calibration/bench", f"bench_{attempt_id}.jpg")["secure_url"]
    except Exception:
        return None


def _record_bench(attempt: scan_decision.Attempt, label_format: Optional[str], bench: dict) -> int:
    """One bench photo, as the scan decision sorted it, with what the person said it is."""
    return _store().insert("bench_photos", {
        "kind": attempt.kind, "reason": attempt.reason or None, "pattern_id": attempt.pattern_id,
        "label_format": label_format, "measures": attempt.measures, "bench": bench,
        "created_at": datetime.utcnow()})


@router.post("/api/calibration/scans")
async def add_scan(request: Request, captured: UploadFile = File(...),
                   truth: Literal[TRUTH_TYPES] = Form(...),
                   note: str = Form("", max_length=200),
                   phone: str = Form("", max_length=40),
                   light: str = Form("", max_length=40),
                   capture: str = Form("", max_length=200)):
    """Score a test scan with the engine's own pipeline, keep it with its label, and refit.

    `capture` is the scanner's own account of how it took the photo (path, torch, zoom).
    Every bench photo is kept as a scan attempt with its truth, phone and light, whatever the engine
    made of it (a retake, an unreadable label or a score), so the bench measures the whole ladder and
    not only the photos that reached a score."""
    _check_passcode(request)
    _store()  # refuse before reading the photo when there is nowhere to keep it
    data = await captured.read(MAX_CAPTURE_BYTES + 1)
    if len(data) > MAX_CAPTURE_BYTES:
        raise HTTPException(413, "That photo is too large.")
    suffix = os.path.splitext(captured.filename or "")[1] or ".jpg"
    tmp = tempfile.NamedTemporaryFile(suffix=suffix, delete=False, dir=config.UPLOADS_DIR)
    tmp.write(data)
    tmp.close()
    try:
        classic_reader.apply()
        result = await run_engine(verify_pattern, tmp.name, uploads_dir=config.UPLOADS_DIR)
        capture = scan_attempts.clean_note(capture)
        attempt = scan_decision.assess(result, capture_path=scan_attempts.capture_path(capture))
        if attempt.label_id is not None:
            named = codes.find_by_seed(attempt.label_id, {"_id": 0, "id": 1})
            attempt.pattern_id = named["id"] if named else None
        bench = {"truth": truth, "phone": phone.strip() or None, "light": light.strip() or None,
                 "note": note.strip() or None, "capture": capture}
        attempt_id = _record_bench(attempt, result.get("label_format"), bench)
        bench_photo = _keep_bench_photo(tmp.name, attempt_id)
        if bench_photo:
            _store().update("bench_photos", attempt_id, {"bench": {**bench, "photo": bench_photo}})
        truth_type, truth = truth, _fit_truth(truth)
        if result.get("verdict") == "UNABLE_TO_VERIFY":
            raise HTTPException(422, (result.get("error") or "Couldn't read the SecureCode in that photo.")
                                + " Kept as a bench photo; not added to calibration.")
        grids = _grid_read(result, truth_type, note)
        scores = {key: result["scores"].get(key) for key in calibration.SCORE_KEYS}
        seed = result.get("seed_recovered")
        pattern = codes.find_by_seed(seed, {"_id": 0, "serial_number": 1}) if seed is not None else None
        photo_url = None
        try:
            photo_url = upload_to_cloudinary(tmp.name, folder="phonecdp/calibration")["secure_url"]
        except Exception:
            photo_url = None  # keeping the scan matters more than keeping the photo
        scan = {"truth": truth, "truth_type": truth_type,
                "phone": bench["phone"], "light": bench["light"], "note": note.strip() or None,
                "texture": _texture_of(result),
                "engine_verdict": result.get("verdict"), "confidence": result.get("confidence"), "scores": scores,
                "serial": (pattern or {}).get("serial_number"), "seed": seed, "photo_url": photo_url,
                "grids": grids, "created_at": datetime.utcnow()}
        before = _model()
        judged = (calibration.apply(before, scores, scan["confidence"], scan["texture"])
                  if before.get("ready") else {"verdict": None, "using": "none"})
        scan["calibrated_verdict"] = judged["verdict"]
        _store().insert("calibration_scans", scan)  # sets scan["id"]
        model = _refit()
        # A reprint is neither right nor wrong to pass: no print check can tell it from the original.
        expected = None if truth == "reprint" else truth == "original"

        def correct(verdict):
            return None if expected is None or verdict is None else (verdict == "AUTHENTIC") == expected

        return {"scan": _scan_out(scan), "grids": grids,
                "engine": {"verdict": scan["engine_verdict"], "confidence": scan["confidence"],
                           "correct": correct(scan["engine_verdict"])},
                "calibrated": {**judged, "correct": correct(judged["verdict"])},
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
        classic_reader.apply()
        result = await run_engine(verify_pattern, tmp.name, uploads_dir=config.UPLOADS_DIR)
        if result.get("verdict") == "UNABLE_TO_VERIFY":
            raise HTTPException(422, result.get("error") or "Couldn't read the SecureCode in that photo. Move closer and try again.")
        _grid_read(result, "unlabelled check", "")
        scores = {key: result["scores"].get(key) for key in calibration.SCORE_KEYS}
        seed = result.get("seed_recovered")
        pattern = codes.find_by_seed(seed, {"_id": 0, "serial_number": 1}) if seed is not None else None
        model = _model()
        texture = _texture_of(result)
        judged = calibration.apply(model, scores, result.get("confidence"), texture)
        checked = {"engine_verdict": result.get("verdict"),
                   "confidence": result.get("confidence"), "scores": scores, "calibrated_verdict": judged["verdict"],
                   "serial": (pattern or {}).get("serial_number"), "created_at": datetime.utcnow()}
        _store().insert("calibration_checks", checked)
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
                _store().update("calibration_scans", scan["id"], {"texture": texture})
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
                            lng: Optional[float] = Form(None), accuracy_m: Optional[float] = Form(None),
                            session_id: Optional[str] = Form(None), notes: str = Form("")):
    """The shopper's verification, with the calibration judging the pattern score instead of the engine's line.

    Everything else is decided as on a live scan (scan_decision), the signs of a copy included: judged
    by the calibration alone, a colour copy was answered "Registered" here (28 Dec). The response is
    shaped exactly like /api/verify so the scanner's own screens work unchanged. Read-only: no
    verification is recorded and no scan count moves.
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
        classic_reader.apply()
        result = await run_engine(verify_pattern, tmp.name, uploads_dir=config.UPLOADS_DIR)
        if result.get("verdict") == "UNABLE_TO_VERIFY":
            raise HTTPException(422, detail={"error": result.get("error", "Verification failed")})
        scores = {key: result["scores"].get(key) for key in calibration.SCORE_KEYS}
        seed = result.get("seed_recovered")
        db = get_db()
        pattern = codes.find_by_seed(seed, {"_id": 0}) if seed is not None else None
        matrix = result.get("matrix") or None
        matrix_stopped = bool(matrix) and matrix.get("status") != "ok"
        judged = ({"verdict": None, "using": "colour grids"} if matrix_stopped
                  else calibration.apply(_model(), scores, result.get("confidence"), _texture_of(result)))
        verdict = judged["verdict"] or result.get("verdict")
        # `verdict` stays the pattern's own answer (the seal bench reads it). `state` is what the shopper
        # screens word their result from, decided the same way as a live scan: the code's status first.
        prior = db.verifications.count_documents({"pattern_id": pattern["id"], "retake_requested": {"$ne": True}}) if pattern else 0
        session = scan_attempts.clean_session(session_id)
        attempt = scan_decision.assess(result, verdict, scan_attempts.capture_path(notes))
        named = pattern
        if named is not None and matrix_keys.is_matrix(named) != (result.get("label_format") == matrix_keys.FORMAT):
            attempt, named = scan_decision.Attempt("no_code", scan_decision.NOT_ISSUED, attempt.measures), None
        history = _demo_history(session)
        if named is not None:
            history = scan_attempts.since_label_change(history, named["id"])
        attempt.pattern_id = named["id"] if named else None
        decision = scan_decision.decide(attempt, named, history, single=session is None, prior_scans=prior,
                                        line=cdp_engine.THRESHOLD_AUTHENTIC)
        if session is not None and not decision.final:
            _demo_scans[session] = (time.monotonic(), history + [decision.attempt])
            return {"retake_requested": True, "retake_reasons": result.get("retake_reasons") or [],
                    "reason": decision.reason, "try": decision.try_no, "max_tries": scan_decision.MAX_TRIES}
        if session is not None:
            _demo_scans.pop(session, None)
        if decision.final:
            outcome = {"state": decision.state, "many_checks": decision.many_checks}
        else:
            outcome = scan_result.decide(pattern, verdict, prior)     # an older app: it reads the retake flags itself
        return {
            "id": 0,
            "state": outcome["state"],
            "reason": decision.reason if decision.final else None,
            "many_checks": outcome["many_checks"],
            "pattern_id": pattern["id"] if pattern else None,
            "pattern_serial": pattern.get("serial_number") if pattern else None,
            "product": pattern.get("product") if pattern else None,
            # The label's real scan count; a demo scan doesn't add to it.
            "scan_count": db.verifications.count_documents({"pattern_id": pattern["id"]}) if pattern else 0,
            "brand_name": brand_name_for(pattern),
            "offer": active_offer_for(pattern) if outcome["state"] == scan_result.REGISTERED else None,
            # As on a live scan: a registered colour-matrix label's crossing points, nothing otherwise.
            "shape": (matrix.get("points") if matrix and matrix.get("status") == "ok"
                      and outcome["state"] == scan_result.REGISTERED else None),
            "verdict": verdict,
            "confidence": judged.get("score") if judged.get("verdict") else result.get("confidence"),
            "engine_verdict": result.get("verdict"),
            "engine_confidence": result.get("confidence"),
            "decided_by": (decision.decided_by if decision.final else None) or judged.get("using", "engine thresholds"),
            "scores": result["scores"],
            "seed_recovered": seed,
            "capture_quality": result.get("capture_quality"),
            "retake_requested": False if decision.final else result.get("retake_requested", False),
            "retake_reasons": [] if decision.final else result.get("retake_reasons", []),
            "created_at": datetime.utcnow().isoformat(),
        }
    finally:
        try:
            os.remove(tmp.name)
        except OSError:
            pass


_BENCH_MEASURES = ("score", "chroma_separation", "pattern_blur_blocks", "pattern_fit", "px_per_cell", "unread",
                   "tone_mid", "tone_light", "tone_light_grid", "pm_tone_highlight", "pm_edge_ratio", "pm_bleed",
                   "pm_red_C", "pm_key_tint", "sep_rg", "sep_rb", "sep_gb", "tc_3", "tc_4", "tc_shape_6")


def _spread(values: list) -> Optional[dict]:
    nums = sorted(v for v in values if isinstance(v, (int, float)))
    if not nums:
        return None
    return {"n": len(nums), "min": round(nums[0], 3), "median": round(nums[len(nums) // 2], 3),
            "max": round(nums[-1], 3)}


@router.get("/api/calibration/bench")
def bench_summary(request: Request):
    """The bench so far, per kind of label: how each photo was sorted (pass, label problem, photo
    problem, no code), with which reasons, and the spread of each measure. Read this to see whether
    originals and each copy type separate before any line is moved."""
    _check_passcode(request)
    rows = _store().all("bench_photos")
    out = {}
    for truth in TRUTH_TYPES:
        mine = [r for r in rows if (r.get("bench") or {}).get("truth") == truth]
        if not mine:
            continue
        kinds, reasons = {}, {}
        for r in mine:
            kinds[r.get("kind") or "unknown"] = kinds.get(r.get("kind") or "unknown", 0) + 1
            if r.get("reason"):
                reasons[r["reason"]] = reasons.get(r["reason"], 0) + 1
        out[truth] = {
            "photos": len(mine),
            "labels": len({r.get("pattern_id") for r in mine if r.get("pattern_id") is not None}),
            "phones": sorted({(r.get("bench") or {}).get("phone") for r in mine} - {None}),
            "kinds": kinds,
            "reasons": reasons,
            "measures": {m: _spread([(r.get("measures") or {}).get(m) for r in mine]) for m in _BENCH_MEASURES},
        }
    return {"total": len(rows), "by_truth": out}


@router.get("/api/calibration/checks")
def list_checks(request: Request, limit: int = Query(10, ge=1, le=50)):
    """Recent test scans, newest first."""
    _check_passcode(request)
    rows = sorted(_store().all("calibration_checks"), key=lambda c: c["created_at"], reverse=True)[:limit]
    return [{k: _iso(v) for k, v in row.items() if k != "scores"} for row in rows]


@router.delete("/api/calibration/scans/{sid}")
def remove_scan(sid: int, request: Request):
    """Drop a scan that was labelled wrongly, and refit without it."""
    _check_passcode(request)
    if not _store().delete("calibration_scans", sid):
        raise HTTPException(404, "That calibration scan doesn't exist.")
    return {"ok": True, "model": _model_out(_refit())}


@router.post("/api/calibration/reset")
def reset(request: Request):
    """Throw the calibration away and start again. The bench photos and grid reads are kept: they
    are the measurements, not the fit. Live scanning is unaffected either way."""
    _check_passcode(request)
    store = _store()
    store.clear("calibration_scans")
    store.clear("calibration_checks")
    store.delete("calibration_models", MODEL_ID)
    return {"ok": True, "model": _model_out(_refit())}
