"""Reading the two colour grids of an NH-C1 label from a photo.

Steps, each kept simple and each with a reason to fail out loud rather than guess:

  1. locate   Find dark, solid quadrilaterals about 18:8 in shape. The "ink" image is 255 minus the
              smallest channel, so black, red, green and blue print all count as ink and white paper
              does not. Several thresholds are tried. The corners are then refined by fitting a line
              to each side of the outline.
  2. check    Rectify each candidate to 18 x 8 modules. Keep it only if its one-module border reads
              dark and colourless against the paper just outside it. A classic black/white Data Matrix
              fails here (its clock edges alternate), so classic labels fall through to their own
              reader untouched.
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
  6. no colour  If the pilots barely differ in that colour plane (a black-and-white copy), the label
              is reported as "colour_missing" rather than misread.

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
SAMPLE_PX = 12                                    # rectified pixels per module
DETECT_MAX_PX = 1600                              # locate on a copy no larger than this
MIN_MODULE_PX = 2.0                               # smaller blocks are not looked at
MAX_CANDIDATES = 10

BORDER_DARK = 0.45                                # border grey below this share of paper white
BORDER_GREY = 0.25                                # and channel spread below this share
BORDER_PASS = 0.80                                # share of the 44 border modules that must pass
MIN_CHROMA_SEPARATION = 0.12                      # pilot centres closer than this: no colour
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
    paper white 3, border black 3, share of border modules that look like black ink)."""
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
    edge = med[border]
    black = np.median(edge, axis=0)
    white_grey = max(float(white.mean()), 1.0)
    dark = edge.mean(axis=1) < BORDER_DARK * white_grey
    grey = (edge.max(axis=1) - edge.min(axis=1)) < BORDER_GREY * white_grey
    return med, spread, white, black, float(np.mean(dark & grey))


# ── 5. Colour ─────────────────────────────────────────────────────────────────

def _plane(n: np.ndarray) -> np.ndarray:
    """Normalised RGB -> two opponent colour axes, brightness removed."""
    r, g, b = n[..., 2], n[..., 1], n[..., 0]      # images are BGR
    return np.stack([(r - g) / np.sqrt(2), (r + g - 2 * b) / np.sqrt(6)], axis=-1)


def _normalise(med, white, black):
    span = np.maximum(white - black, 1.0)
    return np.clip((med - black) / span, -0.2, 1.3)


def _classify(blocks):
    """blocks: for the top and right grid, (normalised 8 x 18 x 3, spread 8 x 18, white-black span).
    Returns (grids, weak, unread, separation, pilot_mismatch) or raises colour_missing."""
    inner = [(n[1:-1, 1:-1], sp[1:-1, 1:-1], span) for n, sp, span in blocks]
    planes = [_plane(n) for n, _, _ in inner]
    bright = [n.mean(axis=-1) for n, _, _ in inner]

    pilot_pts = {k: [] for k in COLOURS}
    for g in range(2):
        for (r, c), colour in PILOTS.items():
            if not (bright[g][r, c] > GLARE_LEVEL and np.hypot(*planes[g][r, c]) < 0.1):
                pilot_pts[colour].append(planes[g][r, c])
    if any(not pts for pts in pilot_pts.values()):
        raise MatrixReadError("colour_missing", "pilot cells unreadable")
    base = np.array([np.mean(pilot_pts[k], axis=0) for k in COLOURS])
    sep = min(float(np.hypot(*(base[i] - base[j]))) for i in range(3) for j in range(i + 1, 3))
    if sep < MIN_CHROMA_SEPARATION:
        raise MatrixReadError("colour_missing", f"pilot colours {sep:.3f} apart")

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
    return grids, weak, unread, min(seps + [sep]), mismatch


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


def _read_pair(bgr, top: _Candidate, right: _Candidate, xhat, yhat) -> Optional[GridRead]:
    top_q = _ordered(top.quad, top.centre, xhat, yhat)
    right_q = _ordered(right.quad, right.centre, xhat, yhat)
    t_med, t_sp, t_white, t_black, t_border = _rectify(bgr, top_q, BLOCK_COLS, BLOCK_ROWS)
    r_med, r_sp, r_white, r_black, r_border = _rectify(bgr, right_q, BLOCK_ROWS, BLOCK_COLS)
    if t_border < BORDER_PASS or r_border < BORDER_PASS:
        return None
    if t_white.mean() < t_black.mean() + 40 or r_white.mean() < r_black.mean() + 40:
        return None
    # The right block is printed turned 90 degrees clockwise: upright module (r, c) sits at (c, 7 - r).
    r_med, r_sp = np.rot90(r_med, k=1, axes=(0, 1)), np.rot90(r_sp, k=1, axes=(0, 1))
    blocks = [(_normalise(t_med, t_white, t_black), t_sp, t_white - t_black),
              (_normalise(r_med, r_white, r_black), r_sp, r_white - r_black)]
    (m1, m2), weak, unread, sep, mismatch = _classify(blocks)

    label_pts = np.concatenate([_TOP_CORNERS, _RIGHT_CORNERS])
    image_pts = np.concatenate([top_q, right_q]).astype(np.float32)
    hom, _ = cv2.findHomography(label_pts, image_pts, 0)
    proj = cv2.perspectiveTransform(label_pts.reshape(-1, 1, 2), hom).reshape(-1, 2)
    module = min(top.module_px, right.module_px)
    error = float(np.max(np.hypot(*(proj - image_pts).T))) / module
    return GridRead(m1=m1, m2=m2, weak=weak, top_quad=top_q, right_quad=right_q, homography=hom,
                    corner_error=error, px_per_cell=module, chroma_separation=sep, unread=unread,
                    pilot_mismatch=mismatch,
                    stats={"border": (t_border, r_border), "weak": len(weak), "unread": unread})


def read_grids(image_bgr: np.ndarray) -> GridRead:
    """Find and read both grids. Raises MatrixReadError "not_found" when no grid pair is in the
    photo (a classic label, or no label), or "colour_missing" when the grids are there but carry
    no colour."""
    if image_bgr is None or image_bgr.ndim != 3 or image_bgr.shape[2] != 3:
        raise MatrixReadError("not_found", "not a colour image")
    found = sorted(_candidates(image_bgr), key=lambda c: -c.module_px)[:MAX_CANDIDATES]
    best: Optional[GridRead] = None
    no_colour: Optional[MatrixReadError] = None
    for top in found:
        for right in found:
            if top is right:
                continue
            frame = _frame(top, right)
            if frame is None:
                continue
            try:
                read = _read_pair(image_bgr, top, right, *frame)
            except MatrixReadError as exc:
                no_colour = no_colour or exc
                continue
            if read is None:
                continue
            if best is None or (read.pilot_mismatch, read.unread + len(read.weak)) < \
                    (best.pilot_mismatch, best.unread + len(best.weak)):
                best = read
    if best is not None and best.pilot_mismatch <= 3:
        return best
    if no_colour is not None:
        raise no_colour
    raise MatrixReadError("not_found", "no pair of colour grids found")
