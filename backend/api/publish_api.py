"""Publishing a calibration model to the live scanner.

Kept apart from calibration_api on purpose: the calibration section carries on teaching and
refitting exactly as before, and nothing it does reaches a shopper. Only the endpoints here
can change what the live scanner uses, and each one is a deliberate act with a record.
"""
import secrets
from typing import Optional

from fastapi import APIRouter, HTTPException, Request
from pydantic import BaseModel, Field

import bench_store
import config
import published_model
from auth import current_account

router = APIRouter()

MODEL_ID = 1  # the calibration section's single working model


def _check_passcode(request: Request) -> None:
    expected = config.CALIBRATION_PASSCODE
    if not expected:
        raise HTTPException(503, "Calibration is switched off. Set CALIBRATION_PASSCODE on the engine to turn it on.")
    given = request.headers.get("x-calibration-passcode", "")
    if not secrets.compare_digest(given.strip(), expected):
        raise HTTPException(401, "Wrong calibration passcode.")


def _candidate() -> dict:
    """The calibration section's current model, from its own database (bench_store). Read only —
    never written from here. Publishing copies it into the live MongoDB: the one link between them."""
    try:
        return bench_store.store().get("calibration_models", MODEL_ID) or {}
    except bench_store.NotConfigured as exc:
        raise HTTPException(503, f"Calibration is switched off: {exc}")


def _summary(model: dict) -> dict:
    return {k: v for k, v in model.items()
            if k not in ("_id", "weights", "bias", "mean", "std") and not hasattr(v, "isoformat")} | {
        "updated_at": model["updated_at"].isoformat() if hasattr(model.get("updated_at"), "isoformat") else model.get("updated_at"),
    }


class Publish(BaseModel):
    """`confirm` must be sent explicitly: publishing changes what shoppers are told."""
    confirm: bool = False
    note: str = Field("", max_length=300)


class Restore(BaseModel):
    version: int
    confirm: bool = False


@router.get("/api/publish/status")
def status(request: Request):
    """What the live scanner is using, what the calibration section has, and what would
    change if it were published. Read-only, so it is safe to look at any time."""
    _check_passcode(request)
    candidate = _candidate()
    live = published_model.published()
    return {
        "live": _summary(live) if live else None,
        "candidate": _summary(candidate) if candidate else None,
        "candidate_is_live": bool(live) and live.get("fitted_at") == candidate.get("updated_at"),
        "flips": published_model.flip_report(candidate),
        "history": published_model.history(),
    }


@router.get("/api/publish/decisions")
def decisions(request: Request):
    """How the published model and the engine have differed on live scans since it went up."""
    _check_passcode(request)
    return published_model.decisions()


@router.post("/api/publish/model")
def publish(request: Request, body: Publish):
    """Copy the calibration section's model to the live scanner."""
    _check_passcode(request)
    if not body.confirm:
        raise HTTPException(400, "Publishing changes what shoppers are told. Send confirm=true to go ahead.")
    candidate = _candidate()
    if not candidate or not candidate.get("ready"):
        raise HTTPException(409, "The calibration model isn't ready to publish yet.")
    account: Optional[dict] = current_account(request)
    snapshot = published_model.publish(
        candidate,
        by=(account or {}).get("username", "calibration"),
        note=body.note,
        flips=published_model.flip_report(candidate),
    )
    return {"ok": True, "live": _summary(snapshot)}


@router.post("/api/publish/withdraw")
def withdraw(request: Request, body: Publish):
    """Return the live scanner to the engine's own thresholds."""
    _check_passcode(request)
    if not body.confirm:
        raise HTTPException(400, "This returns the live scanner to the engine thresholds. Send confirm=true.")
    published_model.withdraw()
    return {"ok": True, "live": None}


@router.post("/api/publish/restore")
def restore(request: Request, body: Restore):
    """Put an earlier published version back in use."""
    _check_passcode(request)
    if not body.confirm:
        raise HTTPException(400, "This changes what shoppers are told. Send confirm=true.")
    try:
        wanted = published_model.restore(body.version)
    except ValueError as exc:
        raise HTTPException(404, str(exc))
    return {"ok": True, "live": _summary(wanted)}
