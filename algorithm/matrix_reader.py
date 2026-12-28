"""Reading the two colour grids of an NH-C1 label from a photo.

Steps, each kept simple and each with a reason to fail out loud rather than guess:

  1. locate   Find dark, solid quadrilaterals about 18:8 in shape. The "ink" image is 255 minus the
              smallest channel, so black, red, green and blue print all count as ink and white paper
              does not. Several thresholds are tried. The corners are then refined by fitting a line
              to each side of the outline.
  2. check    Rectify each candidate to 18 x 8 modules. A pair is read only if nearly every cell inside
              the borders is ink (a Data Matrix is half bare paper, so classic labels fall through to
              their own reader untouched), and its one-module border reads dark and colourless,
              judged against the block's own darkest modules because phone exposure and halftone
              print lift black well above any fixed level. A border side that alternates ink and
              paper (a Data Matrix clock edge) fails. A pair that is all ink but can't be read is
              reported as "grids_unreadable": a retake, never the classic reader.
  3. pair     The top block is horizontal and the right block vertical. In the label's own frame the
              right block lies right of and below the top block. The layout is a mirror image of itself
              along its diagonal, so the pair is told apart by handedness, which a photo keeps.
  4. sample   Median colour of the central half of each cell, per grid.
  5. colour   Per grid, scale each channel between its black border and the paper white beside it.
              Start the red/green/blue centres from the six pilot cells of both grids, refine them
              with two k-means steps over the grid's own cells, and classify every cell by the nearest
              centre in a two-dimensional colour plane (brightness removed). The distance margin is the
              confidence: weak cells go to Reed-Solomon as erasures, and glare or far-off cells are left
              unread (None). Nothing is ever filled in as a default colour.
  6. no colour  If the pilots hardly differ at all in that colour plane (a black-and-white copy), the
              label is reported as "colour_missing" rather than misread. Weak but present colour (a dull
              print) is read normally; the caller treats a failed read of weak colour as a retake.

The reader knows no keys; matrix_code.decode_grids turns its cells into a label ID.
The photo itself is never altered here; callers keep the original capture for the pattern check.
"""
from __future__ import annotations

from dataclasses import dataclass, field
from typing import Optional

import cv2
import numpy as np

from matrix_code import BLOCK_COLS, BLOCK_ROWS, COLS, PILOTS, ROWS, MatrixReadError
from matrix_core import BLUE, GREEN, RED
from matrix_label import RIGHT_RECT, TOP_RECT

COLOURS = (RED, GREEN, BLUE)
ASPECT = BLOCK_COLS / BLOCK_ROWS                  # 2.25
EDGE_PX = 24                                      # the same, for the border's edge width
SAMPLE_PX = 12                                    # rectified pixels per module
DETECT_MAX_PX = 1600                              # locate on a copy no larger than this
MIN_MODULE_PX = 2.0                               # smaller blocks are not looked at
MAX_CANDIDATES = 10

BORDER_GREY = 0.25                                # border channel spread below this share of white
BORDER_PASS = 0.80                                # share of the 44 border modules that must read as black
BORDER_CONTRAST = 0.35                            # border at least this share of white darker than paper
CLOCK_CHANGES = 0.5                               # a side changing ink/paper this often is a clock edge
MIN_CHROMA_SEPARATION = 0.03                      # an unreadable code with pilots closer than this: no colour
LOW_CHROMA_SEPARATION = 0.12                      # below this the colours are weak: a failed read is a retake
COLOUR_FLOOR = 0.05                               # interior chroma above this counts as coloured
HUE_SHARE = 0.08                                  # a coloured grid shows each of the three hues this often
MAX_PAPER_CELLS = 0.20                            # NH-C1 cells are all ink; a Data Matrix is about half paper
WEAK_MARGIN = 0.25                                # (d2 - d1) / (d2 + d1) below this: erasure
FAR_FACTOR = 0.75                                 # nearest centre farther than this x separation: unread
GLARE_LEVEL = 0.85                                # normalised brightness above this with little colour
NOISY_CELL = 0.15                                 # grey spread inside a cell, share of white - black

_TOP_CORNERS = np.float32([[TOP_RECT[0], TOP_RECT[1]], [TOP_RECT[0] + TOP_RECT[2], TOP_RECT[1]],
                           [TOP_RECT[0] + TOP_RECT[2], TOP_RECT[1] + TOP_RECT[3]],
                           [TOP_RECT[0], TOP_RECT[1] + TOP_RECT[3]]])
_RIGHT_CORNERS = np.float32([[RIGHT_RECT[0], RIGHT_RECT[1]], [RIGHT_RECT[0] + RIGHT_RECT[2], RIGHT_RECT[1]],
                             [RIGHT_RECT[0] + RIGHT_RECT[2], RIGHT_RECT[1] + RIGHT_RECT[3]],
                             [RIGHT_RECT[0], RIGHT_RECT[1] + RIGHT_RECT[3]]])


@dataclass
class GridRead:
    """What the reader saw. m1/m2 are 6 x 16 (upright frames); a cell is -1/0/+1 or None."""
    m1: list
    m2: list
    weak: set                                     # (grid, row, col), grid 0 = top, 1 = right
    top_quad: np.ndarray                          # image corners of the top block, label order TL TR BR BL
    right_quad: np.ndarray                        # image corners of the right block, same order
    homography: np.ndarray                        # label (auth block) pixels -> image pixels, all 8 corners
    corner_error: float                           # that fit's worst corner error, in modules
    px_per_cell: float                            # of the smaller block
    chroma_separation: float                      # smallest distance between colour centres
    unread: int
    pilot_mismatch: int
    stats: dict = field(default_factory=dict)


@dataclass
class _Candidate:
    quad: np.ndarray                              # 4 x 2, winding order
    centre: np.ndarray
    axis: np.ndarray                              # unit vector along the long sides
    module_px: float


# ── 1. Locate ─────────────────────────────────────────────────────────────────

def _odd(n: int) -> int:
    return n if n % 2 else n + 1


def _refine(points: np.ndarray, quad: np.ndarray) -> np.ndarray:
    """Fit a line to each side's outline points and intersect neighbours. Falls back to the
    rough corners if a side has too few points or the result moves too far."""
    lines = []
    for i in range(4):
        a, b = quad[i], quad[(i + 1) % 4]
        ab = b - a
        length = float(np.hypot(*ab))
        if length < 1:
            return quad
        u = ab / length
        normal = np.array([-u[1], u[0]])
        rel = points - a
        t = rel @ u / length
        dist = np.abs(rel @ normal)
        sel = points[(t > 0.12) & (t < 0.88) & (dist < max(2.0, 0.06 * length))]
        if len(sel) < 5:
            return quad
        vx, vy, x0, y0 = cv2.fitLine(sel.astype(np.float32), cv2.DIST_HUBER, 0, 0.01, 0.01).ravel()
        lines.append((np.array([x0, y0]), np.array([vx, vy])))
    out = []
    for i in range(4):
        (p1, d1), (p2, d2) = lines[i - 1], lines[i]
        mat = np.array([d1, -d2]).T
        if abs(np.linalg.det(mat)) < 1e-6:
            return quad
        s, _ = np.linalg.solve(mat, p2 - p1)
        out.append(p1 + s * d1)
    out = np.array(out)
    short = min(np.hypot(*(quad[(i + 1) % 4] - quad[i])) for i in range(4))
    if np.max(np.hypot(*(out - quad).T)) > 0.5 * short:
        return quad
    return out


def _quad_shape(quad: np.ndarray) -> tuple[float, np.ndarray, float]:
    """(long/short ratio, unit long axis, mean short side) of a winding-order quad."""
    sides = [quad[(i + 1) % 4] - quad[i] for i in range(4)]
    lens = [float(np.hypot(*s)) for s in sides]
    if lens[0] + lens[2] >= lens[1] + lens[3]:
        long_a, long_b, long_len, short_len = sides[0], -sides[2], lens[0] + lens[2], lens[1] + lens[3]
    else:
        long_a, long_b, long_len, short_len = sides[1], -sides[3], lens[1] + lens[3], lens[0] + lens[2]
    axis = long_a / max(np.hypot(*long_a), 1e-9) + long_b / max(np.hypot(*long_b), 1e-9)
    axis = axis / max(np.hypot(*axis), 1e-9)
    return long_len / max(short_len, 1e-9), axis, short_len / 2


def _candidates(bgr: np.ndarray) -> list[_Candidate]:
    h, w = bgr.shape[:2]
    scale = min(1.0, DETECT_MAX_PX / max(h, w))
    small = cv2.resize(bgr, None, fx=scale, fy=scale, interpolation=cv2.INTER_AREA) if scale < 1 else bgr
    ink = (255 - small.min(axis=2)).astype(np.uint8)
    ink = cv2.GaussianBlur(ink, (3, 3), 0)
    masks = [cv2.threshold(ink, 0, 255, cv2.THRESH_BINARY + cv2.THRESH_OTSU)[1]]
    masks += [np.where(ink > t, 255, 0).astype(np.uint8) for t in (70, 110, 150)]
    block = _odd(max(31, min(small.shape[:2]) // 6))
    masks.append(cv2.adaptiveThreshold(ink, 255, cv2.ADAPTIVE_THRESH_MEAN_C, cv2.THRESH_BINARY, block, -15))

    min_area = (BLOCK_ROWS * BLOCK_COLS) * (MIN_MODULE_PX * scale) ** 2
    found: list[_Candidate] = []
    for mask in masks:
        contours, _ = cv2.findContours(mask, cv2.RETR_LIST, cv2.CHAIN_APPROX_NONE)
        for cnt in contours:
            area = cv2.contourArea(cnt)
            if area < min_area:
                continue
            peri = cv2.arcLength(cnt, True)
            approx = cv2.approxPolyDP(cnt, 0.03 * peri, True)
            if len(approx) != 4 or not cv2.isContourConvex(approx):
                continue
            quad = approx.reshape(4, 2).astype(np.float64)
            if area < 0.85 * cv2.contourArea(quad.astype(np.float32)):
                continue
            quad = _refine(cnt.reshape(-1, 2).astype(np.float64), quad)
            ratio, axis, _ = _quad_shape(quad)
            if not (ASPECT / 1.45 <= ratio <= ASPECT * 1.45):
                continue
            quad = (quad + 0.5) / scale - 0.5
            centre = quad.mean(axis=0)
            module = float(np.sqrt(cv2.contourArea(quad.astype(np.float32)) / (BLOCK_ROWS * BLOCK_COLS)))
            if any(np.hypot(*(c.centre - centre)) < 1.5 * min(c.module_px, module)
                   and 0.8 < c.module_px / module < 1.25 for c in found):
                continue
            found.append(_Candidate(quad=quad, centre=centre, axis=axis, module_px=module))
    return found


# ── 2. Rectify and check ──────────────────────────────────────────────────────

def _ordered(quad: np.ndarray, centre: np.ndarray, xhat: np.ndarray, yhat: np.ndarray) -> np.ndarray:
    """The quad's corners as TL, TR, BR, BL in the frame (xhat right, yhat down)."""
    rel = quad - centre
    return quad[np.argsort(np.arctan2(rel @ yhat, rel @ xhat))]


def _rectify(bgr: np.ndarray, corners: np.ndarray, cols: int, rows: int):
    """Modules of a block, read from the photo: (medians rows x cols x 3, spread rows x cols,
    paper white 3, border black 3, share of border modules that read as black ink, or 0 when the
    border is too faint or has a clock edge)."""
    s = SAMPLE_PX
    width, height = cols * s, rows * s
    dst = np.float32([[s, s], [s + width, s], [s + width, s + height], [s, s + height]])
    mat = cv2.getPerspectiveTransform(corners.astype(np.float32), dst)
    warped = cv2.warpPerspective(bgr, mat, (width + 2 * s, height + 2 * s), flags=cv2.INTER_LINEAR,
                                 borderMode=cv2.BORDER_REPLICATE).astype(np.float32)
    lo, hi = int(0.2 * s), int(0.8 * s)
    ring = np.concatenate([
        warped[lo:hi, :].reshape(-1, 3), warped[-hi:-lo, :].reshape(-1, 3),
        warped[:, lo:hi].reshape(-1, 3), warped[:, -hi:-lo].reshape(-1, 3)])
    ring_grey = ring.mean(axis=1)
    white = np.median(ring[ring_grey >= np.median(ring_grey)], axis=0)

    q0, q1 = s // 4, s - s // 4
    med = np.zeros((rows, cols, 3), np.float32)
    spread = np.zeros((rows, cols), np.float32)
    for r in range(rows):
        for c in range(cols):
            y0, x0 = s + r * s, s + c * s
            patch = warped[y0 + q0:y0 + q1, x0 + q0:x0 + q1].reshape(-1, 3)
            med[r, c] = np.median(patch, axis=0)
            spread[r, c] = patch.mean(axis=1).std()
    border = np.zeros((rows, cols), bool)
    border[0, :] = border[-1, :] = border[:, 0] = border[:, -1] = True
    black = np.median(med[border], axis=0)
    white_grey = max(float(white.mean()), 1.0)
    # Dark is judged against this block's own darkest modules, not a fixed share of the paper: phone
    # exposure and halftone print lift black to half the paper's brightness or more.
    grey_level = med.mean(axis=2)
    midpoint = (float(np.percentile(grey_level, 10)) + white_grey) / 2
    ink = (grey_level < midpoint) & ((med.max(axis=2) - med.min(axis=2)) < BORDER_GREY * white_grey)
    # The border must be clearly darker than the paper, not just the darkest part of a grey patch.
    if white_grey - float(np.median(grey_level[border])) < BORDER_CONTRAST * white_grey:
        return med, spread, white, black, 0.0
    # A Data Matrix's two clock sides alternate ink and paper module by module. A solid border read a
    # little off-register loses a run of modules at one end instead, which is not alternation.
    for side in (ink[0, :], ink[-1, :], ink[:, 0], ink[:, -1]):
        changes = int(np.count_nonzero(side[1:] != side[:-1]))
        if changes >= CLOCK_CHANGES * (len(side) - 1):
            return med, spread, white, black, 0.0
    return med, spread, white, black, float(np.mean(ink[border]))


def _border_edge(bgr: np.ndarray, quad: np.ndarray, cols: int, rows: int) -> Optional[float]:
    """How wide the step from paper to the block's black border is in the photo, in modules (10-90 %
    width, all four sides). It needs no colour and no decode, so it tells an out-of-focus or shaken photo
    from a print whose colours are weak. None when the border doesn't stand out."""
    s = EDGE_PX
    dst = np.float32([[2 * s, 2 * s], [(cols + 2) * s, 2 * s], [(cols + 2) * s, (rows + 2) * s], [2 * s, (rows + 2) * s]])
    flat = cv2.warpPerspective(bgr, cv2.getPerspectiveTransform(quad.astype(np.float32), dst),
                               ((cols + 4) * s, (rows + 4) * s), flags=cv2.INTER_LINEAR,
                               borderMode=cv2.BORDER_REPLICATE).astype(np.float32).mean(axis=2)
    before, after = int(1.5 * s), int(0.8 * s)       # paper outside the edge, border inside it
    sides = (flat, flat[::-1], flat.T, flat.T[::-1])
    profiles = np.array([side[2 * s - before:2 * s + after, (i + 2) * s + s // 4:(i + 3) * s - s // 4].mean(axis=1)
                         for side, n in zip(sides, (cols, cols, rows, rows)) for i in range(n)])
    paper, ink = np.median(profiles[:, :s // 2], axis=1), profiles[:, -(s // 3):].mean(axis=1)
    clear = paper - ink > 25
    if clear.sum() < 10:
        return None
    step = np.median((paper[clear, None] - profiles[clear]) / (paper - ink)[clear, None], axis=0)
    slope = np.clip(np.gradient(step), 0, None)
    if slope.sum() <= 0:
        return None
    t = np.arange(len(step))
    mean = (slope * t).sum() / slope.sum()
    return float(2.563 * np.sqrt((slope * (t - mean) ** 2).sum() / slope.sum()) / s)


def _measure_focus(bgr: np.ndarray, read: GridRead) -> None:
    """Adds "border_edge" (the mean over both blocks) to the read's stats."""
    widths = [_border_edge(bgr, read.top_quad, BLOCK_COLS, BLOCK_ROWS),
              _border_edge(bgr, read.right_quad, BLOCK_ROWS, BLOCK_COLS)]
    if None not in widths:
        read.stats["border_edge"] = round(sum(widths) / 2, 3)


# ── 5. Colour ─────────────────────────────────────────────────────────────────

def _plane(n: np.ndarray) -> np.ndarray:
    """Normalised RGB -> two opponent colour axes, brightness removed."""
    r, g, b = n[..., 2], n[..., 1], n[..., 0]      # images are BGR
    return np.stack([(r - g) / np.sqrt(2), (r + g - 2 * b) / np.sqrt(6)], axis=-1)


def _normalise(med, white, black):
    span = np.maximum(white - black, 1.0)
    return np.clip((med - black) / span, -0.2, 1.3)


_HUE_CENTRES = np.radians([30.0, 150.0, 270.0])   # red, green, blue in the opponent plane


def _grid_like(blocks) -> tuple[bool, bool]:
    """(all ink, coloured) for a pair of blocks.

    All ink: nearly every cell inside the borders is printed, as on an NH-C1 grid or a black-and-white
    copy of one. A Data Matrix is about half bare paper, even a classic one printed in many dark hues,
    and so is most of a copy-detection pattern. Coloured: all ink, and red, green and blue all show,
    however faint. A code printed in one colour, or in grey, is not coloured."""
    all_ink, coloured = True, True
    for n, _, _ in blocks:
        inner = n[1:-1, 1:-1]
        pts = _plane(inner).reshape(-1, 2)
        chroma = np.hypot(pts[:, 0], pts[:, 1])
        paper = (inner.mean(axis=-1).ravel() > 0.75) & (chroma < 0.1)
        if np.mean(paper) > MAX_PAPER_CELLS:
            return False, False
        hue = np.arctan2(pts[:, 1], pts[:, 0]) % (2 * np.pi)
        lit = chroma > COLOUR_FLOOR
        for centre in _HUE_CENTRES:
            near = np.abs((hue - centre + np.pi) % (2 * np.pi) - np.pi) < np.pi / 3
            if np.mean(lit & near) < HUE_SHARE:
                coloured = False
    return all_ink, coloured


def _classify(blocks):
    """blocks: for the top and right grid, (normalised 8 x 18 x 3, spread 8 x 18, white-black span).
    Returns (grids, weak, unread, separation, pilot_mismatch, pilot_distances) or raises
    colour_missing. `pilot_distances` are the three distances between the pilot colours' centres:
    red-green, red-blue and green-blue. Green-blue is nearly always the smallest (both inks are
    dark), so `separation` mostly reports that one; a colour copy loses its red first."""
    inner = [(n[1:-1, 1:-1], sp[1:-1, 1:-1], span) for n, sp, span in blocks]
    planes = [_plane(n) for n, _, _ in inner]
    bright = [n.mean(axis=-1) for n, _, _ in inner]

    pilot_pts = {k: [] for k in COLOURS}
    for g in range(2):
        for (r, c), colour in PILOTS.items():
            if not (bright[g][r, c] > GLARE_LEVEL and np.hypot(*planes[g][r, c]) < 0.1):
                pilot_pts[colour].append(planes[g][r, c])
    if any(not pts for pts in pilot_pts.values()):
        raise MatrixReadError("grids_unreadable", "pilot cells lost to glare")
    base = np.array([np.mean(pilot_pts[k], axis=0) for k in COLOURS])
    pairs = {name: float(np.hypot(*(base[i] - base[j]))) for name, i, j in (("rg", 0, 1), ("rb", 0, 2), ("gb", 1, 2))}
    sep = min(pairs.values())
    # Even faint colour is read: a dull print still carries its code, and the caller decides on
    # "colour_missing" only once the code has failed to decode.

    grids, weak, unread, mismatch, seps = [], set(), 0, 0, []
    for g in range(2):
        pts = planes[g].reshape(-1, 2)
        centres = base.copy()
        glare = ((bright[g] > GLARE_LEVEL) & (np.hypot(planes[g][..., 0], planes[g][..., 1]) < 0.1)).ravel()
        for _ in range(2):                         # two k-means steps over this grid's own cells
            dist = np.linalg.norm(pts[:, None, :] - centres[None, :, :], axis=-1)
            label = dist.argmin(axis=1)
            for k in range(3):
                members = pts[(label == k) & ~glare]
                if len(members) >= 5:
                    centres[k] = members.mean(axis=0)
        local_sep = min(float(np.hypot(*(centres[i] - centres[j]))) for i in range(3) for j in range(i + 1, 3))
        seps.append(local_sep)
        dist = np.linalg.norm(pts[:, None, :] - centres[None, :, :], axis=-1)
        order = np.sort(dist, axis=1)
        label = dist.argmin(axis=1)
        margin = (order[:, 1] - order[:, 0]) / (order[:, 1] + order[:, 0] + 1e-9)
        _, spread, span = inner[g]
        noisy = (spread / max(float(np.mean(span)), 1.0)).ravel() > NOISY_CELL
        grid = [[None] * COLS for _ in range(ROWS)]
        for idx in range(ROWS * COLS):
            r, c = divmod(idx, COLS)
            if glare[idx] or order[idx, 0] > FAR_FACTOR * local_sep:
                unread += 1
                continue
            grid[r][c] = COLOURS[int(label[idx])]
            if margin[idx] < WEAK_MARGIN or noisy[idx]:
                weak.add((g, r, c))
        for (r, c), colour in PILOTS.items():
            if grid[r][c] != colour:
                mismatch += 1
        grids.append(grid)
    return grids, weak, unread, min(seps + [sep]), mismatch, pairs


# ── 3. Pair, then read ────────────────────────────────────────────────────────

def _frame(top: _Candidate, right: _Candidate):
    """(xhat, yhat) of the label if `top` is the top block and `right` the right one, else None."""
    d = right.centre - top.centre
    xhat = top.axis if d @ top.axis > 0 else -top.axis
    yhat = np.array([-xhat[1], xhat[0]])
    if d @ yhat <= 0:
        return None
    if abs(right.axis @ yhat) < 0.8:
        return None
    if not 0.6 < right.module_px / top.module_px < 1.67:
        return None
    gap = float(np.hypot(*d)) / ((top.module_px + right.module_px) / 2)
    if not 12 <= gap <= 30:                       # 20.1 modules on the label
        return None
    return xhat, yhat


def _read_pair(bgr, top: _Candidate, right: _Candidate, xhat, yhat) -> tuple[Optional[GridRead], bool]:
    """(the read, or None when the pair doesn't read as NH-C1 grids; whether its cells are coloured
    NH-C1 ink). A pair that isn't all ink (a Data Matrix, part of a pattern) is never read."""
    top_q = _ordered(top.quad, top.centre, xhat, yhat)
    right_q = _ordered(right.quad, right.centre, xhat, yhat)
    t_med, t_sp, t_white, t_black, t_border = _rectify(bgr, top_q, BLOCK_COLS, BLOCK_ROWS)
    r_med, r_sp, r_white, r_black, r_border = _rectify(bgr, right_q, BLOCK_ROWS, BLOCK_COLS)
    # The right block is printed turned 90 degrees clockwise: upright module (r, c) sits at (c, 7 - r).
    r_med, r_sp = np.rot90(r_med, k=1, axes=(0, 1)), np.rot90(r_sp, k=1, axes=(0, 1))
    blocks = [(_normalise(t_med, t_white, t_black), t_sp, t_white - t_black),
              (_normalise(r_med, r_white, r_black), r_sp, r_white - r_black)]
    all_ink, coloured = _grid_like(blocks)
    if not all_ink:
        return None, False
    if t_border < BORDER_PASS or r_border < BORDER_PASS:
        return None, coloured
    if t_white.mean() < t_black.mean() + 40 or r_white.mean() < r_black.mean() + 40:
        return None, coloured
    (m1, m2), weak, unread, sep, mismatch, pairs = _classify(blocks)

    label_pts = np.concatenate([_TOP_CORNERS, _RIGHT_CORNERS])
    image_pts = np.concatenate([top_q, right_q]).astype(np.float32)
    hom, _ = cv2.findHomography(label_pts, image_pts, 0)
    proj = cv2.perspectiveTransform(label_pts.reshape(-1, 1, 2), hom).reshape(-1, 2)
    module = min(top.module_px, right.module_px)
    error = float(np.max(np.hypot(*(proj - image_pts).T))) / module
    # Paper white and border black beside the grids, as grey levels (0-255), for measures that need
    # the label's own white and black rather than the whole photo's.
    grey = lambda bgr3: float(bgr3 @ np.array([0.114, 0.587, 0.299], np.float32))      # noqa: E731
    paper, ink = (grey(t_white) + grey(r_white)) / 2, (grey(t_black) + grey(r_black)) / 2
    return GridRead(m1=m1, m2=m2, weak=weak, top_quad=top_q, right_quad=right_q, homography=hom,
                    corner_error=error, px_per_cell=module, chroma_separation=sep, unread=unread,
                    pilot_mismatch=mismatch,
                    stats={"border": (t_border, r_border), "weak": len(weak), "unread": unread,
                           "paper": round(paper, 1), "black": round(ink, 1),
                           "sep_rg": round(pairs["rg"], 3), "sep_rb": round(pairs["rb"], 3),
                           "sep_gb": round(pairs["gb"], 3)}), coloured


def read_grids(image_bgr: np.ndarray) -> GridRead:
    """Find and read both grids. Raises MatrixReadError:
      "not_found"        no grid pair in the photo (a classic label, or no label);
      "grids_unreadable" an NH-C1 pair is there (red, green and blue cells) but can't be read: a retake;
      "colour_missing"   the grids are there but carry no colour (a black-and-white copy)."""
    if image_bgr is None or image_bgr.ndim != 3 or image_bgr.shape[2] != 3:
        raise MatrixReadError("not_found", "not a colour image")
    found = sorted(_candidates(image_bgr), key=lambda c: -c.module_px)[:MAX_CANDIDATES]
    best: Optional[GridRead] = None
    best_coloured = False
    unreadable: Optional[MatrixReadError] = None
    for top in found:
        for right in found:
            if top is right:
                continue
            frame = _frame(top, right)
            if frame is None:
                continue
            try:
                read, coloured = _read_pair(image_bgr, top, right, *frame)
            except MatrixReadError as exc:             # pilots lost to glare
                unreadable = unreadable or exc
                continue
            if read is None:
                if coloured:
                    unreadable = unreadable or MatrixReadError("grids_unreadable", "grid borders unclear")
                continue
            if best is None or (read.pilot_mismatch, read.unread + len(read.weak)) < \
                    (best.pilot_mismatch, best.unread + len(best.weak)):
                best, best_coloured = read, coloured
    if best is not None:
        _measure_focus(image_bgr, best)
        if best.pilot_mismatch <= 3:
            return best
    # What was measured on the best pair, so the server can tell a colourless print from a poor photo.
    info = ({"chroma_separation": round(best.chroma_separation, 3), "px_per_cell": round(best.px_per_cell, 2),
             "unread": best.unread, "weak": len(best.weak), "pilot_mismatch": best.pilot_mismatch,
             **{k: best.stats[k] for k in ("sep_rg", "sep_rb", "sep_gb", "border_edge") if k in best.stats}}
            if best is not None else {})
    if best is not None and best.chroma_separation < MIN_CHROMA_SEPARATION and not best_coloured:
        raise MatrixReadError("colour_missing", f"pilot colours {best.chroma_separation:.3f} apart", info)
    if best is not None:
        # An all-ink pair with a solid border, in the label's layout, but its pilots don't read.
        failed = MatrixReadError("grids_unreadable", unreadable.detail if unreadable else "pilot cells misread", info)
        failed.read = best                             # its print can still be measured (print_measures.copy_signs)
        raise failed
    if unreadable is not None:
        raise unreadable
    raise MatrixReadError("not_found", "no pair of colour grids found")
