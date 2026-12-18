"""The keys behind colour-matrix labels (MATRIX_KEYS), and the label's grids and pattern seed made from them.

Everything that turns a code record into its grids goes through here, so the key is read in one place.
"""
import base64
from typing import Optional

import config
import matrix_code

FORMAT = "NH-C1"
CLASSIC = "classic"

_cache: Optional[tuple[str, dict[int, bytes]]] = None


def _parsed() -> dict[int, bytes]:
    global _cache
    raw = config.MATRIX_KEYS or ""
    if _cache is not None and _cache[0] == raw:
        return _cache[1]
    keys: dict[int, bytes] = {}
    for part in raw.split(","):
        part = part.strip()
        if not part:
            continue
        version, _, material = part.partition(":")
        number = int(version.strip().lstrip("vV"))
        key = base64.b64decode(material.strip())
        if not 1 <= number <= matrix_code.MAX_KEY_VERSION or len(key) < 32:
            raise RuntimeError("MATRIX_KEYS entries must be <1-15>:<base64 of at least 32 bytes>")
        keys[number] = key
    _cache = (raw, keys)
    return keys


def configured() -> bool:
    try:
        return bool(_parsed())
    except (RuntimeError, ValueError):
        return False


def key(version: int) -> Optional[bytes]:
    """The key with this version number, or None."""
    try:
        return _parsed().get(int(version))
    except (RuntimeError, ValueError):
        return None


def current_version() -> int:
    """The newest configured key's version (the last entry). Raises when none is set."""
    raw = [p for p in (config.MATRIX_KEYS or "").split(",") if p.strip()]
    if not raw or not configured():
        raise RuntimeError("MATRIX_KEYS is not set, so colour-matrix labels can't be made")
    return int(raw[-1].partition(":")[0].strip().lstrip("vV"))


def is_matrix(pattern: dict) -> bool:
    return pattern.get("label_format") == FORMAT


def grids(label_id: int, version: int):
    """The two grids of a label from its ID and key version."""
    k = key(version)
    if not k:
        raise RuntimeError(f"matrix key version {version} is not configured")
    return matrix_code.encode_grids(label_id, version, k)


def seed_for(label_id: int, version: int) -> bytes:
    """The label's 32-byte matrix seed."""
    m1, m2 = grids(label_id, version)
    return matrix_code.matrix_seed(m1, m2, key(version))


def pattern_seed(label_id: int, version: int) -> tuple[int, ...]:
    """What the pattern generator is given for this label (adapter A1)."""
    return matrix_code.pattern_words(seed_for(label_id, version))
