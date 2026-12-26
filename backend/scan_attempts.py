"""Every photo sent to /api/verify, kept as numbers: retakes and failures as well as answers.

Until now only final answers were stored, so nothing showed how often a shopper was sent back for
another photo, or why. Each row holds the session it belonged to, its try number, what it was sorted
as (scan_decision), the measures the engine took and how long the check took. No photo, no
location and no seed are kept. Rows are removed after KEEP_DAYS by the worker.

The session id is a random string the phone makes for one scan. It only links the photos of that
scan; it is not tied to a person or a device.
"""
import re
from datetime import datetime, timedelta
from typing import Optional

import scan_decision
from database import get_db, get_next_id

KEEP_DAYS = 90
# Photos of one scan more than this far apart are treated as separate scans.
SESSION_WINDOW = timedelta(minutes=15)
_SESSION = re.compile(r"^[A-Za-z0-9_-]{8,64}$")
_NOTE = re.compile(r"[^A-Za-z0-9=().,:_ -]")
_PATH = re.compile(r"(?:^| )path=(still|frame|app|upload)(?: |$)")


def clean_session(value: Optional[str]) -> Optional[str]:
    """The phone's session id, or None when it is missing or malformed."""
    value = (value or "").strip()
    return value if _SESSION.match(value) else None


def clean_note(value: Optional[str]) -> Optional[str]:
    """The phone's account of how it took the photo, reduced to plain characters."""
    value = _NOTE.sub("", value or "")[:200].strip()
    return value or None


def capture_path(note: Optional[str]) -> Optional[str]:
    """How the phone took the photo, from its note: "still" (a photo from the web page), "frame" (a
    frame of the live video), "app" (the phone's own camera), "upload" (a file), or None."""
    note = clean_note(note) or ""
    found = _PATH.search(note)
    # A still that failed was replaced by a video frame (LabelCapture: "still=failed").
    if found and found.group(1) == "still" and "still=failed" in note:
        return "frame"
    return found.group(1) if found else None


def photo_measures(path: str) -> dict:
    """Light and sharpness of a whole photo, for a photo in which no label was found: numbers only.
    Measured at 1024 px on the long side, so phones with different cameras compare. Empty when the
    file can't be read as an image."""
    import cv2
    img = cv2.imread(path, cv2.IMREAD_GRAYSCALE)
    if img is None:
        return {}
    long_side = max(img.shape)
    if long_side > 1024:
        img = cv2.resize(img, None, fx=1024 / long_side, fy=1024 / long_side, interpolation=cv2.INTER_AREA)
    return {
        "photo_px": int(long_side),
        "photo_brightness": round(float(img.mean()), 1),
        "photo_sharpness": round(float(cv2.Laplacian(img, cv2.CV_64F).var()), 1),
        "photo_glare": round(float((img >= 250).mean()), 4),
        "photo_dark": round(float((img <= 15).mean()), 4),
    }


def history(session_id: Optional[str], now: Optional[datetime] = None) -> list[scan_decision.Attempt]:
    """The earlier photos of this scan, oldest first: those after its last answer, within the window."""
    if not session_id:
        return []
    since = (now or datetime.utcnow()) - SESSION_WINDOW
    rows = list(get_db().scan_attempts.find({"session_id": session_id, "created_at": {"$gte": since}},
                                            {"_id": 0}).sort("created_at", 1))
    for i in range(len(rows) - 1, -1, -1):
        if rows[i].get("outcome") == "answered":
            rows = rows[i + 1:]
            break
    return [scan_decision.Attempt(kind=r.get("kind", "photo"), reason=r.get("reason") or "",
                                  measures=r.get("measures") or {}, pattern_id=r.get("pattern_id"))
            for r in rows]


def since_label_change(attempts: list[scan_decision.Attempt], pattern_id: int) -> list[scan_decision.Attempt]:
    """The earlier photos that belong to the scan of this label: those after the last photo that
    named a different one. A shopper who points the phone at another label has started another
    scan, even though the phone kept its session id. Without this, a doubt about one label was held
    against the next (22 Dec 12:11: a copy of one label, then a different label, judged as one scan),
    and the earlier label's tries used up the new label's three."""
    for i in range(len(attempts) - 1, -1, -1):
        other = attempts[i].pattern_id
        if other is not None and other != pattern_id:
            return attempts[i + 1:]
    return attempts


def last_pattern_id(attempts: list[scan_decision.Attempt]) -> Optional[int]:
    """The issued code the latest photo of this scan named, if any did."""
    for a in reversed(attempts):
        if a.pattern_id is not None:
            return a.pattern_id
    return None


def record(*, session_id: Optional[str], decision: Optional[scan_decision.Decision], outcome: str,
           attempt: Optional[scan_decision.Attempt] = None, label_format: Optional[str] = None,
           elapsed_ms: Optional[int] = None, note: Optional[str] = None,
           verification_id: Optional[int] = None) -> int:
    """Keep one photo. `outcome` is "answered", "retake" or "unreadable"."""
    attempt = decision.attempt if decision is not None else attempt
    doc = {
        "id": get_next_id("scan_attempts"),
        "session_id": session_id,
        "try_no": decision.try_no if decision is not None else 1,
        "outcome": outcome,
        "kind": attempt.kind if attempt else None,
        "reason": (decision.reason if decision is not None else attempt.reason if attempt else None) or None,
        "state": decision.state if decision is not None else None,
        "pattern_id": attempt.pattern_id if attempt else None,
        "label_format": label_format,
        "measures": attempt.measures if attempt else {},
        "elapsed_ms": elapsed_ms,
        "note": clean_note(note),
        "capture_path": capture_path(note),
        "verification_id": verification_id,
        "created_at": datetime.utcnow(),
    }
    get_db().scan_attempts.insert_one(doc)
    return doc["id"]


def clear_old(now: Optional[datetime] = None) -> int:
    """Remove photos older than KEEP_DAYS. Returns how many were removed."""
    cutoff = (now or datetime.utcnow()) - timedelta(days=KEEP_DAYS)
    return get_db().scan_attempts.delete_many({"created_at": {"$lt": cutoff}}).deleted_count
