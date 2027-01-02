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


# Whether a photo whose grids can't be decoded shows a given label: the share of the cells it did read that are as
# that label was issued. Chance gives a third. Measured on the 88 stored photos that don't decode, against all 162
# issued labels (2 Jan): where the label is known another way it fitted 0.63-1.00; the poorest copies still fitted one
# label at 0.51-0.57, with every other label at 0.46 or less. A wrong label reached 0.50 once in 14,000 comparisons, and
# only one label is compared here. Photos of test labels that were never issued fitted none (at most 0.50).
SAME_LABEL_SHARE = 0.50
MIN_CELLS_READ = 40


def shows_label(cells: Optional[str], label_id: int, version: int) -> Optional[bool]:
    """Whether the cells a photo showed (cdp_engine._cells_as_read) are this label's; None when too few were read
    to say. It only settles which label an unread photo is stored against, never whether a label passes."""
    if not cells or len(cells) != 2 * matrix_code.ROWS * matrix_code.COLS:
        return None
    names = {"R": -1, "G": 0, "B": 1}
    read = right = 0
    for g, grid in enumerate(grids(label_id, version)):
        for r, c in matrix_code.DATA_CELLS:                    # the reference cells are the same on every label
            seen = names.get(cells[(g * matrix_code.ROWS + r) * matrix_code.COLS + c])
            if seen is not None:
                read += 1
                right += seen == grid[r][c]
    return None if read < MIN_CELLS_READ else right / read >= SAME_LABEL_SHARE


def seed_for(label_id: int, version: int) -> bytes:
    """The label's 32-byte matrix seed."""
    m1, m2 = grids(label_id, version)
    return matrix_code.matrix_seed(m1, m2, key(version))


def pattern_seed(label_id: int, version: int) -> tuple[int, ...]:
    """What the pattern generator is given for this label (adapter A1)."""
    return matrix_code.pattern_words(seed_for(label_id, version))
