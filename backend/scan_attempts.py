"""Every photo sent to /api/verify, kept as numbers: retakes and failures as well as answers.

Until now only final answers were stored, so nothing showed how often a shopper was sent back for
another photo, or why. Each row holds the session it belonged to, its try number, what it was sorted
as (scan_decision), the measures the engine took and how long the check took. No location and no
seed are kept. A photo that was sent back for another one also keeps a hash of its file, to recognise
the same file sent again, and the picture itself (keep_photo): without it nobody could look at why an
original was asked for again. Rows and their pictures are removed after KEEP_DAYS by the worker.

The session id is a random string the phone makes for one scan. It only links the photos of that
scan; it is not tied to a person or a device.
"""
import io
import logging
import os
import re
import shutil
from datetime import datetime, timedelta
from typing import Optional

import config
import scan_decision
from database import get_db, get_next_id, keep_private_file, private_file_path

logger = logging.getLogger("uvicorn.error")

KEEP_DAYS = 90
# Anyone can send photos, so the pictures of retakes stop being kept long before they could fill the disk
# that the print files, the answered scans and the next deploy also need. The numbers are always kept.
MIN_FREE_BYTES = 3 * 1024 ** 3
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


def _rows(session_id: Optional[str], now: Optional[datetime] = None) -> list[dict]:
    """The stored rows of this scan, oldest first: those after its last answer, within the window."""
    if not session_id:
        return []
    since = (now or datetime.utcnow()) - SESSION_WINDOW
    rows = list(get_db().scan_attempts.find({"session_id": session_id, "created_at": {"$gte": since}},
                                            {"_id": 0}).sort("created_at", 1))
    for i in range(len(rows) - 1, -1, -1):
        if rows[i].get("outcome") == "answered":
            return rows[i + 1:]
    return rows


def history(session_id: Optional[str], now: Optional[datetime] = None) -> list[scan_decision.Attempt]:
    """The earlier photos of this scan, oldest first: those after its last answer, within the window."""
    return [scan_decision.Attempt(kind=r.get("kind", "photo"), reason=r.get("reason") or "",
                                  measures=r.get("measures") or {}, pattern_id=r.get("pattern_id"))
            for r in _rows(session_id, now)]


def same_photo_again(session_id: Optional[str], photo_hash: Optional[str],
                     now: Optional[datetime] = None) -> Optional[dict]:
    """The answer this very photo already got in this scan, when it was sent back for another one.

    Two different photos never share a hash, so a match means the same file was sent twice (a
    "try again" button, or a retry after a dropped connection). It is not a second look at the
    label: it gets the same request for another photo, and is not counted as a try. Returns
    {"reason", "try_no"} or None."""
    if not photo_hash:
        return None
    rows = _rows(session_id, now)
    for r in reversed(rows):
        if r.get("photo_hash") == photo_hash and r.get("outcome") == "retake":
            return {"reason": r.get("reason"), "try_no": rows[-1].get("try_no", 1)}
    return None


def since_label_change(attempts: list[scan_decision.Attempt], pattern_id: Optional[int]) -> list[scan_decision.Attempt]:
    """The earlier photos that belong to the scan of this label: those after the last photo that
    named a different one. A shopper who points the phone at another label has started another
    scan, even though the phone kept its session id. Without this, a doubt about one label was held
    against the next (22 Dec 12:11: a copy of one label, then a different label, judged as one scan),
    and the earlier label's tries used up the new label's three. `pattern_id` is None for a photo that
    shows a label nobody could name, but not the one named before."""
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
           verification_id: Optional[int] = None, photo_hash: Optional[str] = None) -> int:
    """Keep one photo. `outcome` is "answered", "retake" or "unreadable". `photo_hash` (a retake
    only) is the SHA-256 of the file, kept so the same file sent again is recognised."""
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
        "photo_hash": photo_hash,
        "created_at": datetime.utcnow(),
    }
    get_db().scan_attempts.insert_one(doc)
    return doc["id"]


_ORIENTATION = 0x0112
_JFIF, _ADOBE, _COMMENT, _SCAN_DATA = 0xE0, 0xEE, 0xFE, 0xDA


def plain_photo(data: bytes) -> tuple[bytes, str]:
    """The same picture without what the camera wrote beside it: the place, the phone, a small preview, a
    motion clip. Returns (bytes, file extension).

    A JPEG's own picture data is copied as it is, never compressed again, so the engine measures the same
    numbers on the kept file. Its colour profile and its rotation stay: both change how it is read."""
    from PIL import Image, ImageOps
    with Image.open(io.BytesIO(data)) as photo:
        if data[:2] != b"\xff\xd8":
            clean = ImageOps.exif_transpose(photo).convert("RGB")
            clean.info = {}
            out = io.BytesIO()
            clean.save(out, "PNG", icc_profile=photo.info.get("icc_profile"))
            return out.getvalue(), ".png"
        turn = photo.getexif().get(_ORIENTATION)

    parts, i = [], 2
    while True:
        if i + 4 > len(data) or data[i] != 0xFF:
            raise ValueError("not a complete JPEG")
        marker = data[i + 1]
        if marker == 0xFF:          # padding between two parts
            i += 1
            continue
        if marker == _SCAN_DATA:
            break
        part = data[i:i + 2 + int.from_bytes(data[i + 2:i + 4], "big")]
        is_detail = 0xE0 <= marker <= 0xEF or marker == _COMMENT
        if not is_detail or marker in (_JFIF, _ADOBE) or part[4:16] == b"ICC_PROFILE\0":
            parts.append(part)
        i += len(part)
    if turn in range(2, 9):
        exif = Image.Exif()
        exif[_ORIENTATION] = turn
        body = exif.tobytes()
        parts.insert(1 if parts and parts[0][1] == _JFIF else 0, b"\xff\xe1" + (len(body) + 2).to_bytes(2, "big") + body)
    # Inside the picture data this pair of bytes only ever means "end". What a phone adds after it (a second
    # picture, a motion clip) carries its own details.
    end = data.find(b"\xff\xd9", i)
    if end < 0:
        raise ValueError("not a complete JPEG")
    return b"\xff\xd8" + b"".join(parts) + data[i:end + 2], ".jpg"


def keep_photo(attempt_id: int, path: str) -> Optional[str]:
    """Keep the picture of a photo that was sent back, on this server's own disk, never served. Returns its
    address, or None when it could not be kept: that is logged and never changes the answer."""
    rows = get_db().scan_attempts
    try:
        if shutil.disk_usage(config.DATA_DIR).free < MIN_FREE_BYTES:
            raise OSError("not enough free disk space for the pictures of retakes")
        with open(path, "rb") as f:
            data, ext = plain_photo(f.read())
        with open(path, "wb") as f:       # the capture is dropped right after this
            f.write(data)
        kept = keep_private_file(path, "retakes", f"retake_{attempt_id}{ext}")["secure_url"]
    except Exception as exc:   # an odd file from some phone must never cost the shopper the answer
        logger.warning("Picture of scan photo %s not kept: %s", attempt_id, exc)
        return None
    rows.update_one({"id": attempt_id}, {"$set": {"photo": kept}})
    return kept


def clear_old(now: Optional[datetime] = None) -> int:
    """Remove photos older than KEEP_DAYS, with their pictures. Returns how many were removed. A row whose
    picture can't be deleted stays, so the next run tries again."""
    rows = get_db().scan_attempts
    old = {"created_at": {"$lt": (now or datetime.utcnow()) - timedelta(days=KEEP_DAYS)}}
    stuck = []
    for row in rows.find({**old, "photo": {"$ne": None}}, {"_id": 0, "id": 1, "photo": 1}):
        try:
            os.remove(private_file_path(row["photo"]))
        except FileNotFoundError:
            pass
        except OSError as exc:
            logger.warning("Picture of scan photo %s not removed: %s", row["id"], exc)
            stuck.append(row["id"])
    return rows.delete_many({**old, "id": {"$nin": stuck}}).deleted_count
