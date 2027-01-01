"""Tamper-evident audit log of what staff and vendors do.

The log is insert-only: nothing here edits or deletes an event. Each event stores the hash of the
one before it, so changing or removing any past event breaks every hash after it and
`verify_chain()` reports where. That shows tampering; it cannot stop someone with full database
access from rewriting the whole chain. So the latest hash is also exported ("anchored") to a
place that database access cannot reach: a local append-only file for now, an S3 Object Lock
bucket later, behind the same AnchorExporter interface. In production also give the application
a database user that may only insert into `audit_events`.
"""
import hashlib
import json
import os
from datetime import datetime
from typing import Any, Optional, Protocol

from fastapi import Request
from pymongo.errors import DuplicateKeyError

import config
from database import get_db
from netutil import client_ip

GENESIS = "0" * 64
_SECRET_WORDS = ("password", "secret", "token", "totp", "hash", "key")
_MAX_ATTEMPTS = 12


def _scrub(value: Any) -> Any:
    """Drop anything secret-looking, so a careless caller cannot put a password in the log."""
    if isinstance(value, dict):
        return {k: ("[removed]" if any(w in str(k).lower() for w in _SECRET_WORDS) else _scrub(v))
                for k, v in value.items()}
    if isinstance(value, (list, tuple)):
        return [_scrub(v) for v in value]
    if isinstance(value, datetime):
        return value.isoformat()
    return value


def _canonical(event: dict) -> str:
    return json.dumps(event, sort_keys=True, separators=(",", ":"), default=str)


def _hash(prev_hash: str, event: dict) -> str:
    return hashlib.sha256((prev_hash + _canonical(event)).encode()).hexdigest()


def record(request: Optional[Request], action: str, target: Optional[str] = None,
           before: Any = None, after: Any = None, actor: Optional[dict] = None) -> dict:
    """Append one event and return it.

    `actor` is for events with no signed-in request (a failed sign-in, the migration). Otherwise
    the signed-in account on `request` is used.
    """
    account = actor or (getattr(request.state, "account", None) if request is not None else None) or {}
    base = {
        "at": datetime.utcnow().isoformat(),
        "actor": {"id": account.get("id"), "username": account.get("username"), "role": account.get("role"),
                  "brand_id": account.get("brand_id"), "vendor_id": account.get("vendor_id")},
        "action": action,
        "target": target,
        "before": _scrub(before),
        "after": _scrub(after),
        "ip": client_ip(request) if request is not None else None,
        "request_id": getattr(request.state, "request_id", None) if request is not None else None,
    }
    events = get_db().audit_events
    for _ in range(_MAX_ATTEMPTS):
        last = next(iter(events.find({}, {"_id": 0, "seq": 1, "hash": 1}).sort("seq", -1).limit(1)), None)
        seq = (last["seq"] + 1) if last else 1
        prev = last["hash"] if last else GENESIS
        event = {"seq": seq, **base, "prev_hash": prev}
        event["hash"] = _hash(prev, {k: v for k, v in event.items() if k not in ("hash", "prev_hash")})
        try:
            events.insert_one(dict(event))
            return event
        except DuplicateKeyError:
            continue   # another request took this position first: read the new tail and go again
    raise RuntimeError("Could not append to the audit log")


def verify_chain(limit: Optional[int] = None) -> dict:
    """Recompute every hash in order. {"ok": True, "checked": n} or where the chain breaks."""
    rows = list(get_db().audit_events.find({}, {"_id": 0}).sort("seq", 1))
    if limit:
        rows = rows[-limit:]
    # Checking only the newest `limit` events trusts the first one's link to what came before it.
    prev = rows[0]["prev_hash"] if rows and limit else GENESIS
    expected_seq = rows[0]["seq"] if rows and limit else 1
    for row in rows:
        body = {k: v for k, v in row.items() if k not in ("hash", "prev_hash")}
        if row["seq"] != expected_seq:
            return {"ok": False, "checked": expected_seq - 1, "broken_at": expected_seq, "why": "missing event"}
        if row["prev_hash"] != prev or row["hash"] != _hash(prev, body):
            return {"ok": False, "checked": expected_seq - 1, "broken_at": row["seq"], "why": "hash mismatch"}
        prev, expected_seq = row["hash"], expected_seq + 1
    return {"ok": True, "checked": len(rows)}


def account_target(account: dict) -> str:
    """How the log names a person: with their brand or vendor, so that organisation finds it in its own log too."""
    for field, kind in (("brand_id", "brand"), ("vendor_id", "vendor")):
        if account.get(field) is not None:
            return f"{kind}:{account[field]}/account:{account['id']}"
    return f"account:{account['id']}"


def recent(limit: int = 100, action_prefix: Optional[str] = None, brand_id: Optional[int] = None) -> list[dict]:
    query: dict = {}
    if action_prefix:
        query["action"] = {"$regex": "^" + action_prefix}
    if brand_id is not None:
        query["actor.brand_id"] = brand_id
    return list(get_db().audit_events.find(query, {"_id": 0}).sort("seq", -1).limit(limit))


def search(*, limit: int = 100, action_prefix: Optional[str] = None, actor: Optional[str] = None,
           usernames: Optional[list[str]] = None,
           target: Optional[str] = None, brand_id: Optional[int] = None, vendor_id: Optional[int] = None,
           since: Optional[str] = None, until: Optional[str] = None, before_seq: Optional[int] = None) -> list[dict]:
    """Newest first. Every filter narrows; `before_seq` pages backwards from the last row seen.

    `action_prefix` may hold several, separated by commas. `actor` is part of a username; `usernames`
    are whole ones that match as well (people found by their name).

    A brand or vendor matches an event when it was the actor's organisation *or* the thing acted on,
    so a brand's page shows what Godmode and its vendors did to it as well as what its own team did."""
    import re
    clauses: list[dict] = []
    prefixes = [re.escape(p.strip()) for p in (action_prefix or "").split(",") if p.strip()]
    if prefixes:
        clauses.append({"action": {"$regex": f"^(?:{'|'.join(prefixes)})"}})
    if actor:
        typed = {"actor.username": {"$regex": re.escape(actor), "$options": "i"}}
        clauses.append({"$or": [typed, {"actor.username": {"$in": usernames}}]} if usernames else typed)
    if target:
        clauses.append({"target": {"$regex": re.escape(target), "$options": "i"}})
    if brand_id is not None:
        clauses.append({"$or": [{"actor.brand_id": brand_id}, {"target": {"$regex": rf"(^|/)brand:{brand_id}(/|$)"}}]})
    if vendor_id is not None:
        clauses.append({"$or": [{"actor.vendor_id": vendor_id}, {"target": {"$regex": rf"(^|/)vendor:{vendor_id}(/|$)"}}]})
    if since:
        clauses.append({"at": {"$gte": since}})
    if until:
        clauses.append({"at": {"$lte": until}})
    if before_seq is not None:
        clauses.append({"seq": {"$lt": before_seq}})
    query = {"$and": clauses} if clauses else {}
    return list(get_db().audit_events.find(query, {"_id": 0}).sort("seq", -1).limit(limit))


# ── Anchoring ─────────────────────────────────────────────────────────────

class AnchorExporter(Protocol):
    def export(self, anchor: dict) -> None: ...


class FileAnchorExporter:
    """Appends one JSON line per anchor to a file. Replace with an object-lock bucket in production."""

    def __init__(self, path: str):
        self.path = path

    def export(self, anchor: dict) -> None:
        os.makedirs(os.path.dirname(self.path) or ".", exist_ok=True)
        with open(self.path, "a", encoding="utf-8") as f:
            f.write(json.dumps(anchor, sort_keys=True) + "\n")


_exporter: Optional[AnchorExporter] = None


def set_exporter(exporter: Optional[AnchorExporter]) -> None:
    global _exporter
    _exporter = exporter


def export_anchor() -> Optional[dict]:
    """Send the newest event's hash to the anchor store. Returns what was sent, or None if the log is empty."""
    last = next(iter(get_db().audit_events.find({}, {"_id": 0, "seq": 1, "hash": 1}).sort("seq", -1).limit(1)), None)
    if not last:
        return None
    anchor = {"seq": last["seq"], "hash": last["hash"], "at": datetime.utcnow().isoformat()}
    (_exporter or FileAnchorExporter(config.AUDIT_ANCHOR_FILE)).export(anchor)
    return anchor
