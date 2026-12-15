"""The calibration model the live scanner uses, and only when it is deliberately published.

The calibration section keeps improving its own model in `calibration_models`; refitting
there must never change what a shopper is told. So publishing takes a *snapshot copy* into
`published_models` and the live scanner reads only that. Two consequences worth stating:

  - With nothing published, /api/verify behaves exactly as it always has: the engine's own
    thresholds decide, and `calibration.apply` is never consulted.
  - Teaching, refitting and resetting in the calibration section cannot reach production.
    Only an explicit publish can, and every publish is kept so it can be rolled back.
"""
from datetime import datetime
from typing import Optional

import calibration
from database import get_db, get_next_id
from texture import texture_of

# Fields that belong to the lab's bookkeeping, not to the snapshot.
_DROP = ("_id", "id", "updated_at")


def published() -> dict:
    """The model the live scanner is using, or {} when none is published."""
    doc = get_db().published_models.find_one({"active": True}, {"_id": 0})
    return doc or {}


def judge(result: dict) -> dict:
    """What the published model says about one verification, or an empty verdict when
    nothing is published or the model does not apply to this scan."""
    model = published()
    if not model:
        return {"verdict": None, "score": None, "using": "engine thresholds", "version": None}
    # An "image" model judges by the pattern's fine texture as well as the four scores. It was
    # never given the texture here, so a published image model always fell back to the engine's
    # thresholds on real scans. Measure it only when the published model actually uses it.
    texture = texture_of(result) if model.get("kind") == "image" else None
    judged = calibration.apply(model, result.get("scores") or {}, result.get("confidence"), texture)
    judged["version"] = model.get("version")
    if not judged.get("verdict"):
        # A model that cannot judge this scan (e.g. it needs image measurements) leaves the
        # engine's own verdict in place rather than blocking the scan.
        judged["using"] = f"engine thresholds (model {model.get('version')} did not apply)"
    return judged


def history(limit: int = 20) -> list[dict]:
    rows = list(get_db().published_models.find({}, {"_id": 0}).sort("version", -1).limit(limit))
    for row in rows:
        for key in ("published_at",):
            if hasattr(row.get(key), "isoformat"):
                row[key] = row[key].isoformat()
    return [{k: v for k, v in row.items() if k not in ("weights", "bias", "mean", "std")} for row in rows]


def publish(model: dict, by: str, note: str = "", flips: Optional[dict] = None) -> dict:
    """Copy a calibration model into production. The copy is frozen: later refits in the
    calibration section change `calibration_models`, never this."""
    if not model or not model.get("ready"):
        raise ValueError("That model is not ready to publish.")
    db = get_db()
    snapshot = {k: v for k, v in model.items() if k not in _DROP}
    snapshot.update({
        "version": get_next_id("published_models"),
        "active": True,
        "published_at": datetime.utcnow(),
        "published_by": by,
        "note": note,
        "fitted_at": model.get("updated_at"),
        "flips": flips or {},
    })
    db.published_models.update_many({"active": True}, {"$set": {"active": False}})
    db.published_models.insert_one(dict(snapshot))
    return snapshot


def withdraw() -> dict:
    """Stop using any published model: the live scanner returns to the engine's thresholds.
    Nothing is deleted, so a previous version can be put back."""
    get_db().published_models.update_many({"active": True}, {"$set": {"active": False}})
    return {}


def restore(version: int) -> dict:
    """Put an earlier published version back in use."""
    db = get_db()
    wanted = db.published_models.find_one({"version": version}, {"_id": 0})
    if not wanted:
        raise ValueError(f"No published version {version}.")
    db.published_models.update_many({"active": True}, {"$set": {"active": False}})
    db.published_models.update_one({"version": version}, {"$set": {"active": True}})
    return wanted


def decisions(limit: int = 12) -> dict:
    """How the published model and the engine have actually differed on live scans.

    The flip report is retrospective — what a model *would* have said. This is the other
    half: what it *did* say, once published. Scans taken before publishing carry no
    model_version and are counted as the engine's own.
    """
    live = published()
    version = live.get("version")
    rows = list(get_db().verifications.find(
        {}, {"_id": 0, "id": 1, "created_at": 1, "verdict": 1, "engine_verdict": 1,
             "confidence": 1, "engine_confidence": 1, "decided_by": 1, "model_version": 1,
             "pattern_id": 1}).sort("id", -1).limit(500))
    judged = [r for r in rows if version is not None and r.get("model_version") == version]
    differed = [r for r in judged if r.get("engine_verdict") and r["verdict"] != r["engine_verdict"]]
    return {
        "version": version,
        "judged": len(judged),
        "differed": len(differed),
        "to_genuine": sum(1 for r in differed if r["verdict"] == "AUTHENTIC"),
        "to_counterfeit": sum(1 for r in differed if r["verdict"] != "AUTHENTIC"),
        "recent": [{
            "id": r.get("id"),
            "at": _iso(r.get("created_at")),
            "verdict": r.get("verdict"),
            "engine_verdict": r.get("engine_verdict"),
            "confidence": r.get("confidence"),
            "engine_confidence": r.get("engine_confidence"),
            "decided_by": r.get("decided_by") or "engine thresholds",
        } for r in (differed or judged)[:limit]],
    }


def _iso(value):
    return value.isoformat() if hasattr(value, "isoformat") else value


def flip_report(model: dict, limit: int = 5000) -> dict:
    """What this model would have said about scans already taken.

    Read-only: it replays stored scores, so it needs no photos and runs no pipeline. This is
    the evidence to look at before publishing — how many past verdicts would change, and
    which way.
    """
    if not model or not model.get("ready"):
        return {"scans": 0, "changed": 0, "to_genuine": 0, "to_counterfeit": 0, "undecided": 0}
    rows = list(get_db().verifications.find(
        {}, {"_id": 0, "verdict": 1, "confidence": 1, "score_moire": 1, "score_color": 1,
             "score_correlation": 1, "score_gradient": 1}).sort("id", -1).limit(limit))
    counts = {"scans": 0, "changed": 0, "to_genuine": 0, "to_counterfeit": 0, "undecided": 0}
    for row in rows:
        scores = {"moire": row.get("score_moire"), "color": row.get("score_color"),
                  "correlation": row.get("score_correlation"), "gradient": row.get("score_gradient")}
        if any(scores[k] is None for k in scores):
            continue
        counts["scans"] += 1
        judged = calibration.apply(model, scores, row.get("confidence"))
        if not judged.get("verdict"):
            counts["undecided"] += 1
            continue
        was_genuine = row.get("verdict") == "AUTHENTIC"
        now_genuine = judged["verdict"] == "AUTHENTIC"
        if was_genuine == now_genuine:
            continue
        counts["changed"] += 1
        counts["to_genuine" if now_genuine else "to_counterfeit"] += 1
    return counts
