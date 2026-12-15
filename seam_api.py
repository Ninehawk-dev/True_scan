"""The seal check's own data, kept entirely to itself.

This module stores one thing: readings of how far a label's two halves have slipped, each
labelled by hand as a pack that was sealed or one that had been opened. From those it fits a
single number — the slip at which "sealed" stops being the better explanation.

What it deliberately does not do:

  - It never writes to `calibration_scans`, `calibration_models`, `published_models`,
    `verifications` or `patterns`. It has its own two collections and touches nothing else.
  - It never reads the calibration model either. The seal check and the pattern check answer
    different questions and are fitted separately; the pattern half of the seal scanner goes
    to /api/calibration/verify, which applies whatever calibration is live and records
    nothing. So improving the calibration improves the seal scanner's pattern verdict with
    no refitting here, and nothing here can ever change the calibration.
  - It shares no code with `calibration_api`, down to its own copy of the passcode check, so
    deleting this file and its two lines in app.py removes the feature completely.

Reached with the same passcode as the calibration bench (CALIBRATION_PASSCODE), because it
lives on that bench.
"""
import secrets
from datetime import datetime
from typing import Literal, Optional

from fastapi import APIRouter, HTTPException, Query, Request
from pydantic import BaseModel, Field

import config
from database import get_db, get_next_id

router = APIRouter()
MODEL_ID = 1
#: Readings of each kind before a threshold is worth fitting. Low, because every reading is a
#: pack someone had to seal or open by hand.
MIN_EACH = 6


def _check_passcode(request: Request) -> None:
    expected = config.CALIBRATION_PASSCODE
    if not expected:
        raise HTTPException(503, "The seal check is switched off. Set CALIBRATION_PASSCODE on the engine to turn it on.")
    given = request.headers.get("x-calibration-passcode", "")
    if not secrets.compare_digest(given.strip(), expected):
        raise HTTPException(401, "Wrong calibration passcode.")


def _iso(value):
    return value.isoformat() if hasattr(value, "isoformat") else value


def fit(readings: list[dict]) -> dict:
    """The slip that best separates sealed packs from opened ones, and where it can't tell.

    One number is not enough on its own. Two distributions that overlap have a region where
    either answer is a guess, and a guess of "opened" is an accusation. So the fit returns a
    band as well as a cut: below the band it is sealed, above it is opened, and inside it the
    honest answer is that this reading doesn't say.
    """
    sealed = sorted(abs(r["slip_mm"]) for r in readings if r.get("truth") == "sealed")
    opened = sorted(abs(r["slip_mm"]) for r in readings if r.get("truth") == "opened")
    base = {"sealed": len(sealed), "opened": len(opened),
            "needs": max(0, MIN_EACH - len(sealed)) + max(0, MIN_EACH - len(opened))}
    if len(sealed) < MIN_EACH or len(opened) < MIN_EACH:
        return {**base, "kind": "none", "ready": False,
                "reason": f"Teach it at least {MIN_EACH} sealed packs and {MIN_EACH} opened ones."}

    # Every midpoint between neighbouring readings is a candidate; there are few enough to try all.
    values = sorted(set(sealed + opened))
    candidates = [(values[i] + values[i + 1]) / 2 for i in range(len(values) - 1)]
    candidates += [values[0] - 0.01, values[-1] + 0.01]
    best_cut, best_right = candidates[0], -1
    for cut in candidates:
        right = sum(1 for v in sealed if v < cut) + sum(1 for v in opened if v >= cut)
        if right > best_right:
            best_cut, best_right = cut, right

    # Where the two kinds overlap, no cut can be trusted — that span is the "can't tell" band.
    low, high = max(sealed), min(opened)
    band = (low, high) if low < high else (high, low)
    return {**base, "kind": "threshold", "ready": True,
            "cut_mm": round(best_cut, 4),
            "unsure_low_mm": round(band[0], 4),
            "unsure_high_mm": round(band[1], 4),
            "separated": low < high,
            "accuracy": round(best_right / (len(sealed) + len(opened)), 4)}


def _model() -> dict:
    return get_db().seam_models.find_one({"id": MODEL_ID}, {"_id": 0}) or {"kind": "none", "ready": False}


def _readings() -> list[dict]:
    return list(get_db().seam_readings.find({}, {"_id": 0}))


def _refit() -> dict:
    model = fit(_readings())
    model.update({"id": MODEL_ID, "updated_at": datetime.utcnow()})
    get_db().seam_models.update_one({"id": MODEL_ID}, {"$set": model}, upsert=True)
    return model


def _out(row: dict) -> dict:
    return {k: _iso(v) for k, v in row.items() if k != "_id"}


class Reading(BaseModel):
    """One measured pack. The phone does the measuring, so only numbers arrive here."""
    truth: Literal["sealed", "opened"]
    slip_mm: float = Field(ge=-100, le=100)
    spread_mm: float = Field(ge=0, le=100)
    bars: int = Field(ge=0, le=500)
    frames: int = Field(ge=1, le=1000)
    serial: Optional[str] = Field(None, max_length=120)
    note: Optional[str] = Field(None, max_length=500)


@router.get("/api/seam/summary")
def summary(request: Request, limit: int = Query(20, ge=1, le=100)):
    _check_passcode(request)
    rows = sorted(_readings(), key=lambda r: r["created_at"], reverse=True)
    return {"model": _out(_model()), "total": len(rows), "readings": [_out(r) for r in rows[:limit]]}


@router.post("/api/seam/readings")
def add_reading(body: Reading, request: Request):
    """Record one hand-labelled pack and refit."""
    _check_passcode(request)
    row = {"id": get_next_id("seam_readings"), **body.model_dump(), "created_at": datetime.utcnow()}
    get_db().seam_readings.insert_one(dict(row))
    return {"reading": _out(row), "model": _out(_refit())}


@router.delete("/api/seam/readings/{rid}")
def remove_reading(rid: int, request: Request):
    """Drop a reading that was labelled wrongly, and refit without it."""
    _check_passcode(request)
    db = get_db()
    if not db.seam_readings.find_one({"id": rid}):
        raise HTTPException(404, "No such reading.")
    db.seam_readings.delete_one({"id": rid})
    return {"ok": True, "model": _out(_refit())}


@router.get("/api/seam/label/{serial}")
def label_band(serial: str, request: Request):
    """Where the seal band sits on this label, so the camera can outline the real thing.

    Reads only: patterns, print jobs and artwork configurations, none of which it writes to.
    The shape matters more than the position — the person is being asked to fill a box with
    the band, not to match where it sits on the pack — so what comes back is the band's
    proportions and which way round it runs, with its place on the label alongside.
    """
    _check_passcode(request)
    db = get_db()
    pattern = db.patterns.find_one({"serial_number": serial}, {"_id": 0, "id": 1})
    if not pattern:
        return {"band": None, "reason": "No label with that serial."}
    job = db.print_jobs.find_one({"pattern_ids": pattern["id"]}, {"_id": 0, "config_id": 1})
    if not job:
        return {"band": None, "reason": "That label was not printed from an artwork configuration."}
    artwork = db.artwork_configs.find_one({"id": job["config_id"]}, {"_id": 0})
    placement = (artwork or {}).get("placement") or {}
    band = placement.get("seam")
    if not artwork or not band:
        return {"band": None, "reason": "This label's artwork carries no seal band."}
    pages = artwork.get("pages") or [{}]
    page = pages[min(placement.get("page", 0), len(pages) - 1)]
    label_w = page.get("width_mm") or 0
    label_h = page.get("height_mm") or 0
    if not (label_w > 0 and label_h > 0):
        return {"band": None, "reason": "This label's artwork has no usable page size."}
    return {
        "band": {
            "width_mm": band["width_mm"],
            "height_mm": band["height_mm"],
            # Fractions of the label, so the dashboard's millimetres never have to travel.
            "x": round(band["x_mm"] / label_w, 4),
            "y": round(band["y_mm"] / label_h, 4),
            "width": round(band["width_mm"] / label_w, 4),
            "height": round(band["height_mm"] / label_h, 4),
            "aspect": round(band["width_mm"] / band["height_mm"], 4),
            "orientation": "horizontal" if band["width_mm"] >= band["height_mm"] else "vertical",
        },
        "label_mm": {"width": label_w, "height": label_h},
    }


@router.post("/api/seam/reset")
def reset(request: Request):
    """Throw away every seal reading and start again. Touches nothing but this feature."""
    _check_passcode(request)
    db = get_db()
    for row in list(db.seam_readings.find({}, {"_id": 0, "id": 1})):
        db.seam_readings.delete_one({"id": row["id"]})
    db.seam_models.delete_one({"id": MODEL_ID})
    return {"ok": True, "model": _out(_model())}
