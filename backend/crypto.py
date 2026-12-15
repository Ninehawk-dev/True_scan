"""Encryption at rest and lookup hashes.

Two jobs, kept apart on purpose:

  Encryption (AES-256-GCM, envelope style). Each brand has its own data key. The data key is
  stored only in wrapped form, encrypted under a master key that lives outside the database
  (an environment variable now; a managed KMS later, behind the same KeyWrapper interface). So a
  copy of the database alone shows no code tokens or seeds. A value is bound to its brand: it
  fails to decrypt if moved to another brand's record.

  Lookup hashes (HMAC-SHA256). To find a code from a scanned token without storing the token
  readable, we store a keyed hash of it and search by that. The key is versioned, so it can be
  rotated: a hash is written "v2:<hex>", and a lookup tries every key still configured.
"""
import base64
import hashlib
import hmac
import secrets
from datetime import datetime
from typing import Optional, Protocol

from cryptography.exceptions import InvalidTag
from cryptography.hazmat.primitives.ciphers.aead import AESGCM

import config
from database import get_db

PLATFORM_SCOPE = 0   # data key for records that belong to no brand
_ENVELOPE = "e1"


class CryptoError(Exception):
    """A stored value could not be decrypted: wrong key, wrong brand, or tampered with."""


# ── Key wrapping ──────────────────────────────────────────────────────────

class KeyWrapper(Protocol):
    def wrap(self, key: bytes) -> bytes: ...
    def unwrap(self, blob: bytes) -> bytes: ...


class LocalKeyWrapper:
    """Wraps data keys with AES-256-GCM under a master key held in the environment."""

    def __init__(self, master_key: bytes):
        if len(master_key) != 32:
            raise ValueError("TRUESCAN_MASTER_KEY must decode to exactly 32 bytes")
        self._aead = AESGCM(master_key)

    def wrap(self, key: bytes) -> bytes:
        nonce = secrets.token_bytes(12)
        return nonce + self._aead.encrypt(nonce, key, b"truescan-data-key")

    def unwrap(self, blob: bytes) -> bytes:
        try:
            return self._aead.decrypt(blob[:12], blob[12:], b"truescan-data-key")
        except InvalidTag as exc:
            raise CryptoError("The master key does not match the stored data keys") from exc


_wrapper: Optional[KeyWrapper] = None
_key_cache: dict[tuple[int, int], bytes] = {}
_newest: dict[int, int] = {}          # brand -> its newest key version, so encrypting doesn't query each time
_lookup_keys: Optional[list[tuple[str, bytes]]] = None


def reset() -> None:
    """Forget cached keys and re-read configuration. For tests and key changes."""
    global _wrapper, _lookup_keys
    _wrapper, _lookup_keys = None, None
    _key_cache.clear()
    _newest.clear()


def set_wrapper(wrapper: KeyWrapper) -> None:
    """Swap in a different wrapper (for example one backed by a cloud KMS)."""
    global _wrapper
    _wrapper = wrapper
    _key_cache.clear()
    _newest.clear()


def _get_wrapper() -> KeyWrapper:
    global _wrapper
    if _wrapper is None:
        if not config.TRUESCAN_MASTER_KEY:
            raise RuntimeError("TRUESCAN_MASTER_KEY is not set")
        _wrapper = LocalKeyWrapper(base64.b64decode(config.TRUESCAN_MASTER_KEY))
    return _wrapper


# ── Per-brand data keys ───────────────────────────────────────────────────

def _data_key(scope: int, version: Optional[int] = None) -> tuple[int, bytes]:
    """(version, key) for a brand: the newest by default, or a specific older version."""
    db = get_db()
    if version is None:
        version = _newest.get(scope)
        if version is None:
            row = db.data_keys.find({"brand_id": scope}).sort("version", -1).limit(1)
            row = next(iter(row), None)
            if row is None:
                return _create_data_key(scope)
            version = _newest[scope] = row["version"]
    cached = _key_cache.get((scope, version))
    if cached is not None:
        return version, cached
    row = db.data_keys.find_one({"brand_id": scope, "version": version})
    if row is None:
        raise CryptoError(f"No data key v{version} for brand {scope}")
    key = _get_wrapper().unwrap(base64.b64decode(row["wrapped"]))
    _key_cache[(scope, version)] = key
    return version, key


def _create_data_key(scope: int) -> tuple[int, bytes]:
    key = secrets.token_bytes(32)
    doc = {"brand_id": scope, "version": 1, "wrapped": base64.b64encode(_get_wrapper().wrap(key)).decode(),
           "created_at": datetime.utcnow()}
    try:
        get_db().data_keys.insert_one(doc)
    except Exception:
        # Another request made this brand's key first (the unique index refused ours): use theirs.
        return _data_key(scope)
    _key_cache[(scope, 1)] = key
    _newest[scope] = 1
    return 1, key


def rotate_data_key(scope: int) -> int:
    """Start a new key version for a brand. New values use it; old values still decrypt.

    Other server instances learn of the new version when they next start (or call reset())."""
    _newest.pop(scope, None)
    version, _ = _data_key(scope)
    key = secrets.token_bytes(32)
    get_db().data_keys.insert_one({"brand_id": scope, "version": version + 1,
                                   "wrapped": base64.b64encode(_get_wrapper().wrap(key)).decode(),
                                   "created_at": datetime.utcnow()})
    _key_cache[(scope, version + 1)] = key
    _newest[scope] = version + 1
    return version + 1


# ── Encrypt / decrypt ─────────────────────────────────────────────────────

def _aad(scope: int, version: int) -> bytes:
    return f"truescan:brand:{scope}:v{version}".encode()


def encrypt(scope: Optional[int], plaintext) -> str:
    """Encrypt a string (or bytes) for a brand. The result is a self-describing text value."""
    scope = PLATFORM_SCOPE if scope is None else int(scope)
    data = plaintext.encode() if isinstance(plaintext, str) else bytes(plaintext)
    version, key = _data_key(scope)
    nonce = secrets.token_bytes(12)
    sealed = AESGCM(key).encrypt(nonce, data, _aad(scope, version))
    return f"{_ENVELOPE}.{version}.{base64.urlsafe_b64encode(nonce + sealed).decode()}"


def decrypt(scope: Optional[int], envelope: str) -> str:
    """The text that `encrypt` sealed. Raises CryptoError for anything that doesn't verify."""
    scope = PLATFORM_SCOPE if scope is None else int(scope)
    try:
        tag, version_text, body = envelope.split(".", 2)
        if tag != _ENVELOPE:
            raise ValueError
        version = int(version_text)
        raw = base64.urlsafe_b64decode(body.encode())
    except (ValueError, AttributeError) as exc:
        raise CryptoError("Not an encrypted value") from exc
    _, key = _data_key(scope, version)
    try:
        return AESGCM(key).decrypt(raw[:12], raw[12:], _aad(scope, version)).decode()
    except InvalidTag as exc:
        raise CryptoError("The value was altered, or belongs to another brand") from exc


# ── Lookup hashes ─────────────────────────────────────────────────────────

def _keys() -> list[tuple[str, bytes]]:
    """Configured lookup keys as [(version, key)], oldest first; the last is the current one."""
    global _lookup_keys
    if _lookup_keys is None:
        parsed = []
        for part in config.LOOKUP_HMAC_KEYS.split(","):
            part = part.strip()
            if not part:
                continue
            version, _, material = part.partition(":")
            parsed.append((version.strip(), base64.b64decode(material.strip())))
        if not parsed:
            raise RuntimeError("LOOKUP_HMAC_KEYS is not set")
        _lookup_keys = parsed
    return _lookup_keys


def _digest(key: bytes, kind: str, value: str) -> str:
    return hmac.new(key, kind.encode() + b"\x00" + value.encode(), hashlib.sha256).hexdigest()


def blind_index(kind: str, value: str) -> str:
    """The keyed hash to store for `value`, made with the current key: "v1:<hex>".

    `kind` separates what is hashed ("token", "seed"), so a token and a seed that happen to
    look alike never collide."""
    version, key = _keys()[-1]
    return f"{version}:{_digest(key, kind, value)}"


def blind_indexes(kind: str, value: str) -> list[str]:
    """Every hash `value` could be stored under, newest key first. Search with $in on this."""
    return [f"{version}:{_digest(key, kind, value)}" for version, key in reversed(_keys())]
