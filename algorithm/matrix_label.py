"""How a colour-matrix label (NH-C1) is drawn: two grid blocks and the pattern, in the classic layout.

The auth block is the same 762 x 762 canonical pixels as a classic label, so the reader and the
pattern alignment reuse one geometry:

  top block    (0, 0)     504 x 224   8 x 18 modules of 28 px, the top grid M1
  pattern      (0, 258)   504 x 504
  right block  (538, 258) 224 x 504   the right grid M2, drawn in its own 8 x 18 frame and then turned
                                      90 degrees clockwise, as classic labels turn their right code

Each block: a solid black border one module wide, and the grid's 6 x 16 cells inside it.

Colours are printed as solid inks only, never tints, so a module's colour does not depend on where
it falls on a halftone screen: red = magenta + yellow, green = cyan + yellow, blue = cyan + magenta,
border = black ink only (one plate, so it can't misregister). The sRGB values are what the same
inks roughly look like on screen; the reader never relies on them, it learns each colour from the
pilot cells on the label it is reading.
"""
from __future__ import annotations

from typing import Iterator, Sequence

from matrix_code import BLOCK_COLS, BLOCK_ROWS, COLS, ROWS
from matrix_core import BLUE, GREEN, RED

MODULE_PX = 28
QUIET_PX = 34
PATTERN_PX = MODULE_PX * BLOCK_COLS                           # 504
TOP_RECT = (0, 0, MODULE_PX * BLOCK_COLS, MODULE_PX * BLOCK_ROWS)                 # x, y, w, h
PATTERN_RECT = (0, TOP_RECT[3] + QUIET_PX, PATTERN_PX, PATTERN_PX)
RIGHT_RECT = (PATTERN_PX + QUIET_PX, PATTERN_RECT[1], MODULE_PX * BLOCK_ROWS, MODULE_PX * BLOCK_COLS)
AUTH_PX = RIGHT_RECT[0] + RIGHT_RECT[2]                       # 762 (square)

BORDER = "K"
INK = {BORDER: "K", RED: "R", GREEN: "G", BLUE: "B"}
CMYK = {"K": (0.0, 0.0, 0.0, 1.0), "R": (0.0, 1.0, 1.0, 0.0), "G": (1.0, 0.0, 1.0, 0.0), "B": (1.0, 1.0, 0.0, 0.0)}
SRGB = {"K": (0, 0, 0), "R": (237, 28, 36), "G": (0, 166, 81), "B": (46, 49, 146)}

assert AUTH_PX == PATTERN_RECT[1] + PATTERN_RECT[3] == 762


def block_frame(grid: Sequence[Sequence[int]]) -> list[list[str]]:
    """One block as 8 x 18 ink letters: border K, cells R/G/B."""
    if len(grid) != ROWS or any(len(row) != COLS for row in grid):
        raise ValueError(f"a grid is {ROWS} x {COLS}")
    frame = [[INK[BORDER]] * BLOCK_COLS for _ in range(BLOCK_ROWS)]
    for r in range(ROWS):
        for c in range(COLS):
            frame[r + 1][c + 1] = INK[grid[r][c]]
    return frame


def modules(m1, m2) -> Iterator[tuple[int, int, str]]:
    """Every module of both blocks as (x_px, y_px, ink) in canonical auth-block pixels (y down);
    each is MODULE_PX square."""
    top = block_frame(m1)
    for r in range(BLOCK_ROWS):
        for c in range(BLOCK_COLS):
            yield TOP_RECT[0] + c * MODULE_PX, TOP_RECT[1] + r * MODULE_PX, top[r][c]
    right = block_frame(m2)
    # Turned 90 degrees clockwise: module (r, c) of the upright frame lands at row c, column 7 - r.
    for r in range(BLOCK_ROWS):
        for c in range(BLOCK_COLS):
            yield RIGHT_RECT[0] + (BLOCK_ROWS - 1 - r) * MODULE_PX, RIGHT_RECT[1] + c * MODULE_PX, right[r][c]


def render_auth_block(m1, m2, pattern_rgb, margin_px: int = 0):
    """The whole auth block as an RGB image (numpy uint8), with a white margin around it."""
    import cv2
    import numpy as np

    size = AUTH_PX + 2 * margin_px
    img = np.full((size, size, 3), 255, dtype=np.uint8)
    px, py, pw, ph = PATTERN_RECT
    pat = pattern_rgb
    if pat.shape[:2] != (ph, pw):
        pat = cv2.resize(pat, (pw, ph), interpolation=cv2.INTER_AREA)
    img[margin_px + py:margin_px + py + ph, margin_px + px:margin_px + px + pw] = pat
    for x, y, ink in modules(m1, m2):
        img[margin_px + y:margin_px + y + MODULE_PX, margin_px + x:margin_px + x + MODULE_PX] = SRGB[ink]
    return img
