"""What the two coloured grids carry, and how a misread grid is put right (profile NH-C1).

A label has two grid blocks, each 8 x 18 modules: the same footprint as the 8x18 Data Matrix codes
that classic labels print, so every layout position stays the same.

  block   row 0 and row 7, column 0 and column 17 are solid black: the reader finds the block by it
  inside  6 rows x 16 columns of cells, each red, green or blue (trit -1, 0, +1). This is the grid:
          M1 for the top block, M2 for the right block (in its own upright frame), so Y=6, X=16, Z=16.
  pilots  6 cells per grid always hold the same colours (red, green, blue twice): the reader learns
          what red, green and blue look like in this photo from them
  data    the other 90 cells per grid, 180 in all

The 180 data cells hold 30 bytes, 6 cells per byte, top grid first, row by row:

  payload  7 bytes   header (profile number << 4 | key version), label ID (4 bytes, big-endian),
                     tag (first 2 bytes of an HMAC of header + ID under the label key)
  parity  23 bytes   Reed-Solomon over GF(256), polynomial 0x11D (the QR code field)

Before a byte becomes cells it is XORed with a fixed public mask (so the colours look random rather
than repeating) and spread over 0-728 (b * 729 // 256), so every cell is about equally likely to be
any colour. Six cells can spell 729 values and only 256 of them are used, so most misread cells turn
their byte into a value no label uses: that byte is then treated as missing, which Reed-Solomon can
repair twice as cheaply as a wrong byte.

Reed-Solomon here corrects e wrong bytes and s missing bytes whenever 2e + s <= 23.

Standard library only.
"""
from __future__ import annotations

import hashlib
import hmac
from dataclasses import dataclass
from typing import Callable, Optional, Sequence

import matrix_core
from matrix_core import BLUE, GREEN, NH_C1, RED

# ── Layout ───────────────────────────────────────────────────────────────────

BLOCK_ROWS, BLOCK_COLS = 8, 18
ROWS, COLS = BLOCK_ROWS - 2, BLOCK_COLS - 2              # 6 x 16 cells inside the black border
PILOTS: dict[tuple[int, int], int] = {                     # (row, col) inside the border -> colour
    (0, 0): RED, (0, 15): GREEN, (5, 0): BLUE, (5, 15): RED, (2, 7): GREEN, (3, 8): BLUE,
}
DATA_CELLS: tuple[tuple[int, int], ...] = tuple(
    (r, c) for r in range(ROWS) for c in range(COLS) if (r, c) not in PILOTS)
TRITS_PER_BYTE = 6
TOTAL_BYTES = 2 * len(DATA_CELLS) // TRITS_PER_BYTE       # 30
DATA_BYTES = 7
PARITY_BYTES = TOTAL_BYTES - DATA_BYTES                    # 23

PROFILE_NUMBER = 1                                         # NH-C1 in the header's top four bits
MAX_KEY_VERSION = 15
LABEL_ID_LIMIT = 2 ** 31

_MASK = hashlib.sha256(b"NH-C1 whitening v1").digest()[:TOTAL_BYTES]

assert len(DATA_CELLS) == 90 and TOTAL_BYTES == 30


class MatrixReadError(ValueError):
    """The grids could not be turned into a payload. `reason` says why, for the scan record; `info`
    carries what was measured before the read stopped (colour separation, cell size), when anything was."""

    def __init__(self, reason: str, detail: str = "", info: dict | None = None):
        super().__init__(f"{reason}: {detail}" if detail else reason)
        self.reason = reason
        self.detail = detail
        self.info = dict(info or {})


# ── GF(256) and Reed-Solomon ─────────────────────────────────────────────────

_EXP = [0] * 512
_LOG = [0] * 256
_x = 1
for _i in range(255):
    _EXP[_i] = _x
    _LOG[_x] = _i
    _x <<= 1
    if _x & 0x100:
        _x ^= 0x11D
for _i in range(255, 512):
    _EXP[_i] = _EXP[_i - 255]


def _mul(a: int, b: int) -> int:
    return 0 if a == 0 or b == 0 else _EXP[_LOG[a] + _LOG[b]]


def _div(a: int, b: int) -> int:
    if b == 0:
        raise ZeroDivisionError("division by zero in GF(256)")
    return 0 if a == 0 else _EXP[(_LOG[a] + 255 - _LOG[b]) % 255]


def _pow(a: int, n: int) -> int:
    return _EXP[(_LOG[a] * n) % 255]


def _inverse(a: int) -> int:
    return _EXP[255 - _LOG[a]]


def _poly_mul(p: list[int], q: list[int]) -> list[int]:
    out = [0] * (len(p) + len(q) - 1)
    for i, a in enumerate(p):
        for j, b in enumerate(q):
            out[i + j] ^= _mul(a, b)
    return out


def _poly_eval(p: list[int], x: int) -> int:
    """p is highest degree first."""
    y = p[0]
    for coef in p[1:]:
        y = _mul(y, x) ^ coef
    return y


def _generator(nsym: int) -> list[int]:
    g = [1]
    for i in range(nsym):
        g = _poly_mul(g, [1, _pow(2, i)])
    return g


def rs_encode(data: Sequence[int], nsym: int) -> list[int]:
    """Data followed by nsym parity bytes (systematic; generator roots 2^0 .. 2^(nsym-1), as in QR codes)."""
    gen = _generator(nsym)
    remainder = list(data) + [0] * nsym
    for i in range(len(data)):
        coef = remainder[i]
        if coef:
            for j in range(1, len(gen)):
                remainder[i + j] ^= _mul(gen[j], coef)
    return list(data) + remainder[len(data):]


def _poly_add(p: list[int], q: list[int]) -> list[int]:
    """Highest degree first, aligned at the low end."""
    out = [0] * max(len(p), len(q))
    for i, a in enumerate(p):
        out[i + len(out) - len(p)] = a
    for i, b in enumerate(q):
        out[i + len(out) - len(q)] ^= b
    return out


def _poly_scale(p: list[int], k: int) -> list[int]:
    return [_mul(a, k) for a in p]


def _syndromes(msg: list[int], nsym: int) -> list[int]:
    """[0] followed by the nsym syndromes (the leading 0 keeps the indices of the textbook algorithm)."""
    return [0] + [_poly_eval(msg, _pow(2, i)) for i in range(nsym)]


def _forney_syndromes(synd: list[int], erasures: list[int], n: int) -> list[int]:
    """Syndromes with the known erasures taken out, so Berlekamp-Massey looks only for errors."""
    fsynd = list(synd[1:])
    for pos in erasures:
        x = _pow(2, n - 1 - pos)
        for j in range(len(fsynd) - 1):
            fsynd[j] = _mul(fsynd[j], x) ^ fsynd[j + 1]
    return fsynd


def _error_locator(fsynd: list[int], nsym: int, erase_count: int) -> list[int]:
    """Berlekamp-Massey on the Forney syndromes. Highest degree first."""
    err_loc, old_loc = [1], [1]
    for i in range(nsym - erase_count):
        delta = fsynd[i]
        for j in range(1, len(err_loc)):
            delta ^= _mul(err_loc[-(j + 1)], fsynd[i - j])
        old_loc = old_loc + [0]
        if delta:
            if len(old_loc) > len(err_loc):
                new_loc = _poly_scale(old_loc, delta)
                old_loc = _poly_scale(err_loc, _inverse(delta))
                err_loc = new_loc
            err_loc = _poly_add(err_loc, _poly_scale(old_loc, delta))
    while len(err_loc) > 1 and err_loc[0] == 0:
        del err_loc[0]
    errors = len(err_loc) - 1
    if errors * 2 + erase_count > nsym:
        raise MatrixReadError("uncorrectable", "too many wrong bytes")
    return err_loc


def _find_errors(err_loc_low_first: list[int], n: int) -> list[int]:
    """Chien search: message positions of the errors."""
    errors = len(err_loc_low_first) - 1
    found = [n - 1 - i for i in range(n) if _poly_eval(err_loc_low_first, _pow(2, i)) == 0]
    if len(found) != errors:
        raise MatrixReadError("uncorrectable", "error positions could not be found")
    return found


def _correct_errata(msg: list[int], synd: list[int], positions: list[int]) -> list[int]:
    """Forney's algorithm for known error and erasure positions (generator roots start at 2^0)."""
    coef_pos = [len(msg) - 1 - p for p in positions]
    loc = [1]
    for c in coef_pos:
        loc = _poly_mul(loc, _poly_add([1], [_pow(2, c), 0]))
    # Error evaluator: (S(x) * Lambda(x)) mod x^(len(loc)), on the reversed syndromes.
    product = _poly_mul(synd[::-1], loc)
    evaluator = product[-len(loc):][::-1]
    xs = [_pow(2, c) for c in coef_pos]
    out = list(msg)
    for i, xi in enumerate(xs):
        xi_inv = _inverse(xi)
        loc_prime = 1
        for j, xj in enumerate(xs):
            if j != i:
                loc_prime = _mul(loc_prime, 1 ^ _mul(xi_inv, xj))
        if loc_prime == 0:
            raise MatrixReadError("uncorrectable", "error value could not be computed")
        y = _mul(xi, _poly_eval(evaluator[::-1], xi_inv))
        out[positions[i]] ^= _div(y, loc_prime)
    return out


def rs_decode(msg: Sequence[int], nsym: int, erasures: Sequence[int] = ()) -> tuple[list[int], int]:
    """Correct `msg` (data + parity). `erasures` are byte positions known to be unreliable.

    Returns (corrected message, number of bytes changed). Raises MatrixReadError when the damage is
    beyond 2 * errors + erasures <= nsym, or when the result does not check out."""
    original = list(msg)
    work = list(msg)
    erasures = sorted(set(erasures))
    if len(erasures) > nsym:
        raise MatrixReadError("uncorrectable", f"{len(erasures)} missing bytes, at most {nsym} can be filled")
    for pos in erasures:
        if not 0 <= pos < len(work):
            raise ValueError("erasure position out of range")
        work[pos] = 0
    synd = _syndromes(work, nsym)
    if not any(synd):
        return work, sum(1 for a, b in zip(original, work) if a != b)
    fsynd = _forney_syndromes(synd, erasures, len(work))
    err_loc = _error_locator(fsynd, nsym, len(erasures))
    errors = _find_errors(err_loc[::-1], len(work))
    work = _correct_errata(work, synd, erasures + [p for p in errors if p not in erasures])
    if any(_syndromes(work, nsym)):
        raise MatrixReadError("uncorrectable", "correction did not check out")
    return work, sum(1 for a, b in zip(original, work) if a != b)


# ── Bytes <-> cells ──────────────────────────────────────────────────────────

def _byte_to_trits(b: int) -> list[int]:
    v = b * 729 // 256
    digits = []
    for _ in range(TRITS_PER_BYTE):
        digits.append(v % 3)
        v //= 3
    return [d - 1 for d in reversed(digits)]


def _trits_to_byte(trits: Sequence[int]) -> Optional[int]:
    """The byte six cells spell, or None when they spell a value no byte maps to."""
    v = 0
    for t in trits:
        v = v * 3 + (t + 1)
    b = -(-v * 256 // 729)          # ceil(v * 256 / 729)
    return b if b < 256 and b * 729 // 256 == v else None


def subkey(key: bytes, purpose: str) -> bytes:
    """A separate key for each use of the label key, so a tag never doubles as a seed."""
    if not isinstance(key, (bytes, bytearray)) or len(key) < matrix_core.MIN_KEY_BYTES:
        raise ValueError(f"the label key must be at least {matrix_core.MIN_KEY_BYTES} bytes")
    return hmac.new(bytes(key), b"NH-C1 " + purpose.encode("ascii"), hashlib.sha256).digest()


def _tag(key: bytes, head: bytes) -> bytes:
    return hmac.new(subkey(key, "tag"), head, hashlib.sha256).digest()[:2]


def _payload(label_id: int, key_version: int, key: bytes) -> bytes:
    if not isinstance(label_id, int) or isinstance(label_id, bool) or not 0 <= label_id < LABEL_ID_LIMIT:
        raise ValueError("the label ID must be an integer from 0 to 2^31 - 1")
    if not isinstance(key_version, int) or not 1 <= key_version <= MAX_KEY_VERSION:
        raise ValueError(f"the key version must be 1 to {MAX_KEY_VERSION}")
    head = bytes([(PROFILE_NUMBER << 4) | key_version]) + label_id.to_bytes(4, "big")
    return head + _tag(key, head)


def _empty_grid() -> list[list[Optional[int]]]:
    grid: list[list[Optional[int]]] = [[None] * COLS for _ in range(ROWS)]
    for (r, c), colour in PILOTS.items():
        grid[r][c] = colour
    return grid


def encode_grids(label_id: int, key_version: int, key: bytes) -> tuple[list[list[int]], list[list[int]]]:
    """The two 6 x 16 grids (M1 top, M2 right) for a label."""
    codeword = rs_encode(_payload(label_id, key_version, key), PARITY_BYTES)
    trits = [t for i, b in enumerate(codeword) for t in _byte_to_trits(b ^ _MASK[i])]
    m1, m2 = _empty_grid(), _empty_grid()
    for i, t in enumerate(trits):
        grid = m1 if i < len(DATA_CELLS) else m2
        r, c = DATA_CELLS[i % len(DATA_CELLS)]
        grid[r][c] = t
    return m1, m2  # type: ignore[return-value]


@dataclass(frozen=True)
class Decoded:
    label_id: int
    key_version: int
    m1: tuple[tuple[int, ...], ...]        # the issued grids, rebuilt after correction
    m2: tuple[tuple[int, ...], ...]
    corrected: int                         # bytes Reed-Solomon changed
    erasures: int                          # bytes treated as missing
    cells_wrong: int                       # data cells in the photo that differ from the issued grids


def decode_grids(m1: Sequence[Sequence[Optional[int]]], m2: Sequence[Sequence[Optional[int]]],
                 key_lookup: Callable[[int], Optional[bytes]],
                 weak: Optional[set] = None) -> Decoded:
    """Read the payload from two 6 x 16 grids of read colours.

    A cell may be None (unreadable). `weak` holds (grid, row, col) for cells read with little margin,
    grid 0 = top, 1 = right; their bytes are first treated as missing, and if that is too many, read
    as they are. Raises MatrixReadError with reason "uncorrectable", "unknown_profile", "unknown_key"
    or "bad_tag". Nothing is ever guessed: an unreadable cell is never taken as green."""
    for label, grid in (("M1", m1), ("M2", m2)):
        if len(grid) != ROWS or any(len(row) != COLS for row in grid):
            raise MatrixReadError("uncorrectable", f"{label} must be {ROWS} x {COLS}")
    weak = weak or set()
    received, missing, shaky = [], [], []
    for i in range(TOTAL_BYTES):
        trits, unsure, unread = [], False, False
        for k in range(TRITS_PER_BYTE):
            n = i * TRITS_PER_BYTE + k
            g = 0 if n < len(DATA_CELLS) else 1
            r, c = DATA_CELLS[n % len(DATA_CELLS)]
            cell = (m1, m2)[g][r][c]
            if cell not in (RED, GREEN, BLUE) or isinstance(cell, bool):
                unread = True
                break
            trits.append(cell)
            unsure |= (g, r, c) in weak
        value = None if unread else _trits_to_byte(trits)
        if value is None:
            received.append(0)
            missing.append(i)
        else:
            received.append(value ^ _MASK[i])
            if unsure:
                shaky.append(i)

    last_error: Optional[MatrixReadError] = None
    for erase in (missing + shaky, missing):
        try:
            fixed, changed = rs_decode(received, PARITY_BYTES, erase)
        except MatrixReadError as exc:
            last_error = exc
            continue
        break
    else:
        raise last_error or MatrixReadError("uncorrectable")

    head, tag = bytes(fixed[:5]), bytes(fixed[5:DATA_BYTES])
    if head[0] >> 4 != PROFILE_NUMBER:
        raise MatrixReadError("unknown_profile", f"profile number {head[0] >> 4}")
    key_version = head[0] & 0x0F
    key = key_lookup(key_version)
    if not key:
        raise MatrixReadError("unknown_key", f"key version {key_version}")
    if not hmac.compare_digest(_tag(key, head), tag):
        raise MatrixReadError("bad_tag")
    label_id = int.from_bytes(head[1:5], "big")
    if label_id >= LABEL_ID_LIMIT:
        raise MatrixReadError("bad_tag", "label ID out of range")

    good1, good2 = encode_grids(label_id, key_version, key)
    wrong = sum(1 for g, (got, want) in enumerate(((m1, good1), (m2, good2)))
                for r, c in DATA_CELLS if got[r][c] != want[r][c])
    return Decoded(label_id=label_id, key_version=key_version,
                   m1=tuple(tuple(row) for row in good1), m2=tuple(tuple(row) for row in good2),
                   corrected=changed, erasures=len(erase), cells_wrong=wrong)


# ── Seed and pattern ─────────────────────────────────────────────────────────

def matrix_seed(m1, m2, key: bytes) -> bytes:
    """The 32-byte seed of a label: HMAC-SHA256 over the NH-C1 byte layout, under the label's seed key."""
    return matrix_core.derive_seed(m1, m2, subkey(key, "seed"), NH_C1)


def pattern_words(seed: bytes) -> tuple[int, ...]:
    """Adapter A1: the 32-byte seed as eight big-endian 32-bit words, every bit used, for the pattern
    generator (cdp_engine accepts this tuple wherever it accepts an integer seed)."""
    if not isinstance(seed, (bytes, bytearray)) or len(seed) != matrix_core.SEED_BYTES:
        raise ValueError("a matrix seed is 32 bytes")
    return tuple(int.from_bytes(seed[i:i + 4], "big") for i in range(0, 32, 4))


def points(m1, m2) -> tuple[matrix_core.Point, ...]:
    """The crossing points of the two grids, for the 3D view."""
    return matrix_core.intersections(m1, m2, NH_C1)
