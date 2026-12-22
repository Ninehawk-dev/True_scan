"""Whether the engine should search a photo for the classic two-Data-Matrix label.

That search runs only when a photo has no colour grids, and on a large photo it takes up to ~14 s
before giving up. While every live label is a colour label it can only ever find nothing, so with
CLASSIC_LABELS=auto (the default) it runs only while some classic label could still be answered.
"""
import time

import cdp_engine
import config
import scan_result
from database import get_db

_CACHE_SECONDS = 300
_cache = {"at": 0.0, "on": True}


def classic_labels_in_use() -> bool:
    """True while any classic (non colour-matrix) code is in an active status, or has no status
    (older codes count as active)."""
    query = {"label_format": {"$ne": "NH-C1"},
             "$or": [{"status": {"$in": list(scan_result.ACTIVE)}}, {"status": None}, {"status": {"$exists": False}}]}
    return get_db().patterns.find_one(query, {"_id": 1}) is not None


def apply(now: float | None = None) -> bool:
    """Set the engine's switch for the next check and return it."""
    mode = config.CLASSIC_LABELS
    if mode in ("on", "1", "true", "yes"):
        on = True
    elif mode in ("off", "0", "false", "no"):
        on = False
    else:
        now = time.monotonic() if now is None else now
        if now - _cache["at"] > _CACHE_SECONDS or _cache["at"] == 0.0:
            _cache.update(at=now, on=classic_labels_in_use())
        on = _cache["on"]
    cdp_engine.CLASSIC_READER = on
    return on


def forget() -> None:
    """Drop the cached answer (tests, or after codes change status)."""
    _cache.update(at=0.0, on=True)
