"""Matrix system core: two grids that meet like two walls, and the seed derived from them.

M1[y][x] is the top grid (the X-Y wall); M2[y][z] is the right grid (the Z-Y wall). Both share the
row index y. Each cell value gets a depth from its own matrix's table. In each row, every pair of cells
with equal depths is a crossing point (x, y, z, d). The seed is a keyed MAC over the profile, the
sizes, every grid value and every point, in one fixed byte layout, so identical grids give identical
bytes on any machine.

This module is the deterministic core only. Reading grids from a photo, error correction, key
management and pattern generation live elsewhere. Standard library only.

Byte layout (append order):
  profile name   ASCII bytes, no terminator
  Y, X, Z        one unsigned byte each
  grid values    every M1 cell, then every M2 cell, row by row, left to right, as the profile's code byte
  point count    four-byte unsigned big-endian
  points         each (x, y, z, d) as four unsigned bytes, in traversal order (y, then x, then z)
"""
from __future__ import annotations

import hashlib
import hmac
from dataclasses import dataclass
from typing import Mapping, Sequence

MAX_DIMENSION = 255
MAX_CANDIDATES = 1_000_000
MIN_KEY_BYTES = 16
SEED_BYTES = 32

Grid = Sequence[Sequence[int]]
Point = tuple[int, int, int, int]


def _is_int(value: object) -> bool:
    return isinstance(value, int) and not isinstance(value, bool)


@dataclass(frozen=True)
class Profile:
    """A versioned set of rules. Changing any field means a new profile name."""
    name: str
    values: tuple[int, ...]          # the cell values a grid may hold
    codes: Mapping[int, int]         # value -> byte written in the layout
    depth1: Mapping[int, int]        # value -> depth on the top grid (M1)
    depth2: Mapping[int, int]        # value -> depth on the right grid (M2)

    def __post_init__(self) -> None:
        name = self.name.encode("ascii")  # raises for non-ASCII names
        if not name:
            raise ValueError("a profile needs a name")
        if not self.values or len(set(self.values)) != len(self.values):
            raise ValueError("profile values must be distinct and non-empty")
        for table_name in ("codes", "depth1", "depth2"):
            table = getattr(self, table_name)
            if set(table) != set(self.values):
                raise ValueError(f"profile {table_name} must cover exactly the profile values")
            if not all(_is_int(v) and 0 <= v <= 255 for v in table.values()):
                raise ValueError(f"profile {table_name} entries must be integers 0-255")
        if len(set(self.codes.values())) != len(self.values):
            raise ValueError("each value needs its own code byte")


# Binary profile for the black/white Data Matrix modules: 0 = light, 1 = dark.
# A crossing exists where the two cells differ (M1 light meets M2 dark at depth 1, M1 dark meets M2 light at depth 2).
NH_B1 = Profile(
    name="NH-B1",
    values=(0, 1),
    codes={0: 0x00, 1: 0x01},
    depth1={0: 1, 1: 2},
    depth2={0: 2, 1: 1},
)

# Colour profile for the printed R/G/B grids: red = -1, green = 0, blue = +1. The depth tables are the
# engineering guide's (red meets green, green meets blue, blue meets red). Named NH-C1, not NH-T1,
# because the seed is a keyed HMAC rather than the guide's plain SHA-256 test digest.
RED, GREEN, BLUE = -1, 0, 1
NH_C1 = Profile(
    name="NH-C1",
    values=(RED, GREEN, BLUE),
    codes={RED: 0x00, GREEN: 0x01, BLUE: 0x02},
    depth1={RED: 1, GREEN: 2, BLUE: 3},
    depth2={RED: 3, GREEN: 1, BLUE: 2},
)


def validate_grids(m1: Grid, m2: Grid, profile: Profile = NH_B1) -> tuple[int, int, int]:
    """Check both grids and return (Y, X, Z). Raises ValueError on anything that isn't a clean grid."""
    sizes = []
    for label, grid in (("M1", m1), ("M2", m2)):
        if isinstance(grid, (str, bytes)) or not isinstance(grid, Sequence) or len(grid) == 0:
            raise ValueError(f"{label} must be a non-empty list of rows")
        width = None
        for y, row in enumerate(grid):
            if isinstance(row, (str, bytes)) or not isinstance(row, Sequence) or len(row) == 0:
                raise ValueError(f"{label} row {y} must be a non-empty list of cells")
            if width is None:
                width = len(row)
            elif len(row) != width:
                raise ValueError(f"{label} is not rectangular: row {y} has {len(row)} cells, expected {width}")
            for x, cell in enumerate(row):
                if not _is_int(cell) or cell not in profile.codes:
                    raise ValueError(f"{label}[{y}][{x}] = {cell!r} is not a {profile.name} value")
        sizes.append((len(grid), width))
    (rows1, x_size), (rows2, z_size) = sizes
    if rows1 != rows2:
        raise ValueError(f"M1 has {rows1} rows and M2 has {rows2}; they must share every row")
    for label, n in (("Y", rows1), ("X", x_size), ("Z", z_size)):
        if n > MAX_DIMENSION:
            raise ValueError(f"{label} = {n} is over the limit of {MAX_DIMENSION}")
    if rows1 * x_size * z_size > MAX_CANDIDATES:
        raise ValueError(f"{rows1 * x_size * z_size} candidate crossings is over the limit of {MAX_CANDIDATES}")
    return rows1, x_size, z_size


def intersections(m1: Grid, m2: Grid, profile: Profile = NH_B1) -> tuple[Point, ...]:
    """Every crossing (x, y, z, d) where the two cells in the same row have equal depths, by y, then x, then z."""
    y_size, x_size, z_size = validate_grids(m1, m2, profile)
    points: list[Point] = []
    for y in range(y_size):
        row2 = [profile.depth2[v] for v in m2[y]]
        for x in range(x_size):
            d = profile.depth1[m1[y][x]]
            for z in range(z_size):
                if row2[z] == d:
                    points.append((x, y, z, d))
    return tuple(points)


def serialize(m1: Grid, m2: Grid, profile: Profile = NH_B1) -> bytes:
    """The exact bytes the seed is computed over."""
    y_size, x_size, z_size = validate_grids(m1, m2, profile)
    points = intersections(m1, m2, profile)
    out = bytearray(profile.name.encode("ascii"))
    out += bytes((y_size, x_size, z_size))
    for grid in (m1, m2):
        for row in grid:
            out += bytes(profile.codes[v] for v in row)
    out += len(points).to_bytes(4, "big")
    for point in points:
        out += bytes(point)
    return bytes(out)


def derive_seed(m1: Grid, m2: Grid, key: bytes, profile: Profile = NH_B1) -> bytes:
    """32 raw bytes: HMAC-SHA256 under a server-held key over serialize(). Without the key the seed can't be computed."""
    if not isinstance(key, (bytes, bytearray)) or len(key) < MIN_KEY_BYTES:
        raise ValueError(f"the key must be at least {MIN_KEY_BYTES} bytes")
    seed = hmac.new(bytes(key), serialize(m1, m2, profile), hashlib.sha256).digest()
    assert len(seed) == SEED_BYTES
    return seed
