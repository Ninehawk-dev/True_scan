"""How the label was printed, measured from one photo: for observation only.

None of these numbers decides anything. They are kept on every colour-label scan (and every bench
photo) so that a physical bench can show which of them, if any, tell an original print from a copy.
Every key starts with "pm_" so the scan record picks them up as a group.

Grid measures (after the colour grids decoded, so the issued colour of every cell is known):

  per colour      for red, green and blue cells separately: lightness L*, chroma C*, saturation and
                  the colour difference dE76 from the label's reference ink, with each channel first
                  scaled between the black border and the paper beside it (so exposure and white
                  balance largely drop out)
  edge sharpness  the 10-90 % width of the edge between two cells of different colour, and of the
                  edge between the black border and the paper, in modules; their ratio. Camera blur
                  widens both alike; a copier's colour misregistration widens only the colour edges
  bleeding        how far a cell's colour moves towards its neighbour's in a band 0.15-0.35 module
                  from their shared edge (0 = none, 1 = the neighbour's colour)

Tone measures (on the pattern, against the grid's own paper and black):

  shadow          ink in the pattern's darkest tones, as a share of the border's black
  highlight       ink in the pattern's lightest tones (a copier drops these first)
  contrast        fine local contrast of the pattern against the reference's
"""
from __future__ import annotations

import cv2
import numpy as np

import matrix_label

M = matrix_label.MODULE_PX               # label px per module
S = 24                                   # rectified px per module (finer than the camera, so the warp adds little blur)
_SCALE = S / M                           # rectified px per label px
_PAD = M                                 # label px of paper kept round the code
_INKS = {"R": "red", "G": "green", "B": "blue"}


def _rectified(bgr: np.ndarray, homography: np.ndarray) -> np.ndarray:
    """The whole code (and one module of paper round it) in label space, RGB float, S px per module."""
    side = int(round((matrix_label.AUTH_PX + 2 * _PAD) * _SCALE))
    to_label = np.array([[1 / _SCALE, 0, -_PAD], [0, 1 / _SCALE, -_PAD], [0, 0, 1]], np.float64)
    flat = cv2.warpPerspective(bgr, homography @ to_label, (side, side),
                               flags=cv2.INTER_LINEAR | cv2.WARP_INVERSE_MAP, borderMode=cv2.BORDER_REPLICATE)
    return flat[..., ::-1].astype(np.float32)


def _px(v: float) -> int:
    return int(round((v + _PAD) * _SCALE))


def _patch(img: np.ndarray, x: float, y: float, lo: float = 0.3, hi: float = 0.7) -> np.ndarray:
    """The middle of the module whose top-left is (x, y) in label px, as N x 3 pixels."""
    return img[_px(y + lo * M):_px(y + hi * M), _px(x + lo * M):_px(x + hi * M)].reshape(-1, 3)


def _rise(profile: np.ndarray) -> float | None:
    """Width (in samples) of an edge in a profile that runs from about 0 to about 1, as the 10-90 %
    width of a blurred step: 2.563 x the spread of the profile's slope. Read from the slope's spread
    rather than from two crossings, so a very sharp edge (one or two samples) still gives a steady
    number instead of jumping between whole samples."""
    p = np.asarray(profile, np.float64)
    if not (p[:3].mean() < 0.35 and p[-3:].mean() > 0.65):
        return None
    half = np.nonzero(p >= 0.5)[0]
    if not len(half):
        return None
    centre = int(half[0])
    reach = max(3, len(p) // 3)
    lo, hi = max(centre - reach, 1), min(centre + reach, len(p) - 1)
    slope = np.clip(np.gradient(p)[lo:hi], 0, None)
    if slope.sum() < 0.5:
        return None
    t = np.arange(lo, hi, dtype=np.float64)
    mean = float((slope * t).sum() / slope.sum())
    spread = float(np.sqrt((slope * (t - mean) ** 2).sum() / slope.sum()))
    return 2.563 * spread


def _lab(rgb01: np.ndarray) -> np.ndarray:
    return cv2.cvtColor(np.clip(rgb01, 0, 1).astype(np.float32).reshape(1, -1, 3), cv2.COLOR_RGB2Lab).reshape(-1, 3)


def grid_measures(bgr: np.ndarray, homography: np.ndarray, m1, m2) -> dict:
    """Per-colour, edge and bleeding measures of a decoded label. `homography` maps label px to the
    photo; m1 / m2 are the grids as issued. Returns {} when the photo gives too little to measure."""
    img = _rectified(bgr, homography)
    inks = {(x, y): ink for x, y, ink in matrix_label.modules(m1, m2)}
    blocks = (matrix_label.TOP_RECT, matrix_label.RIGHT_RECT)

    # Paper beside the blocks, black from the border modules: each channel is scaled between them.
    ring = []
    for rx, ry, rw, rh in blocks:
        for t in np.linspace(0.1, 0.9, 9):
            for x, y in ((rx + rw * t, ry - 0.5 * M), (rx + rw * t, ry + rh + 0.5 * M),
                         (rx - 0.5 * M, ry + rh * t), (rx + rw + 0.5 * M, ry + rh * t)):
                ring.append(img[_px(y), _px(x)])
    ring = np.array(ring)
    grey = ring.mean(axis=1)
    paper = np.median(ring[grey >= np.median(grey)], axis=0)
    black = np.median(np.concatenate([_patch(img, x, y) for (x, y), ink in inks.items() if ink == "K"]), axis=0)
    span = np.maximum(paper - black, 1.0)
    if float(span.mean()) < 30:
        return {}
    norm = (img - black) / span

    out = {}
    # 1. Per colour
    centres = {}
    for (x, y), ink in inks.items():
        if ink in _INKS:
            centres[(x, y)] = np.median(_patch(norm, x, y), axis=0)
    for ink, name in _INKS.items():
        vals = np.array([c for (x, y), c in centres.items() if inks[(x, y)] == ink])
        if not len(vals):
            continue
        med = np.clip(np.median(vals, axis=0), 0, 1)
        lab = _lab(med)[0]
        ref = _lab(np.array(matrix_label.SRGB[ink], np.float32) / 255.0)[0]
        out[f"pm_{name}_L"] = round(float(lab[0]), 2)
        out[f"pm_{name}_C"] = round(float(np.hypot(lab[1], lab[2])), 2)
        out[f"pm_{name}_S"] = round(float((med.max() - med.min()) / max(med.max(), 1e-3)), 3)
        out[f"pm_{name}_dE"] = round(float(np.linalg.norm(lab - ref)), 2)

    # 2. Edges: black border against paper, all round both blocks
    border = []
    for rx, ry, rw, rh in blocks:
        n = max(int(rw / M), int(rh / M))
        for t in np.linspace(2 / n, 1 - 2 / n, 8):
            for side in ("top", "bottom", "left", "right"):
                if side in ("top", "bottom"):
                    x = rx + rw * t
                    if side == "top":
                        ys = np.arange(ry - 0.9 * M, ry + 0.45 * M, M / S / 2)
                    else:
                        ys = np.arange(ry + rh + 0.9 * M, ry + rh - 0.45 * M, -M / S / 2)
                    prof = [img[_px(y), _px(x - 0.3 * M):_px(x + 0.3 * M)].mean() for y in ys]
                else:
                    y = ry + rh * t
                    if side == "left":
                        xs = np.arange(rx - 0.9 * M, rx + 0.45 * M, M / S / 2)
                    else:
                        xs = np.arange(rx + rw + 0.9 * M, rx + rw - 0.45 * M, -M / S / 2)
                    prof = [img[_px(y - 0.3 * M):_px(y + 0.3 * M), _px(x)].mean() for x in xs]
                prof = np.array(prof)
                lo, hi = prof[-3:].mean(), prof[:3].mean()
                if hi - lo < 20:
                    continue
                width = _rise((hi - prof) / (hi - lo))            # paper -> ink, rising
                if width is not None:
                    border.append(width / (2 * S))                # half-px steps -> modules
    # ... and between neighbouring cells of different colour, with how far each bleeds into the other
    cell, bleed = [], []
    step = M / S / 2
    for (x, y), ink in inks.items():
        if ink not in _INKS:
            continue
        for dx, dy in ((M, 0), (0, M)):
            other = inks.get((x + dx, y + dy))
            if other not in _INKS or other == ink:
                continue
            a, b = centres[(x, y)], centres[(x + dx, y + dy)]
            d = b - a
            dd = float(d @ d)
            if dd < 0.05:
                continue
            ts = np.arange(-0.5 * M, 0.5 * M, step)
            if dx:
                ex = x + M
                prof = [float(((norm[_px(y + 0.3 * M):_px(y + 0.7 * M), _px(ex + t)] - a) @ d).mean() / dd) for t in ts]
                band_a = norm[_px(y + 0.3 * M):_px(y + 0.7 * M), _px(ex - 0.35 * M):_px(ex - 0.15 * M)]
                band_b = norm[_px(y + 0.3 * M):_px(y + 0.7 * M), _px(ex + 0.15 * M):_px(ex + 0.35 * M)]
            else:
                ey = y + M
                prof = [float(((norm[_px(ey + t), _px(x + 0.3 * M):_px(x + 0.7 * M)] - a) @ d).mean() / dd) for t in ts]
                band_a = norm[_px(ey - 0.35 * M):_px(ey - 0.15 * M), _px(x + 0.3 * M):_px(x + 0.7 * M)]
                band_b = norm[_px(ey + 0.15 * M):_px(ey + 0.35 * M), _px(x + 0.3 * M):_px(x + 0.7 * M)]
            width = _rise(np.array(prof))
            if width is not None:
                cell.append(width / (2 * S))
            ta = float(((band_a.reshape(-1, 3) - a) @ d).mean() / dd)
            tb = float(((band_b.reshape(-1, 3) - a) @ d).mean() / dd)
            bleed.append((ta + (1 - tb)) / 2)
    if len(border) >= 8:
        out["pm_edge_border"] = round(float(np.median(border)), 3)
    if len(cell) >= 8:
        out["pm_edge_cell"] = round(float(np.median(cell)), 3)
    if "pm_edge_border" in out and "pm_edge_cell" in out:
        out["pm_edge_ratio"] = round(out["pm_edge_cell"] / max(out["pm_edge_border"], 1e-3), 3)
    if len(bleed) >= 8:
        out["pm_bleed"] = round(float(np.median(bleed)), 3)
    return out


_MARGIN = 72 / 512                       # as cdp_engine.tone_transfer
_SIGMA = 3 / 512


def tone_distribution(captured_gray: np.ndarray, reference_gray: np.ndarray, paper: float, black: float) -> dict:
    """Shadow ink, highlight ink and fine contrast of the pattern, against the grid's paper and black
    (grey levels, 0-255, from the grid reader)."""
    h, w = captured_gray.shape[:2]
    if reference_gray.shape[:2] != (h, w):
        reference_gray = cv2.resize(reference_gray, (w, h), interpolation=cv2.INTER_AREA)
    span = float(paper) - float(black)
    if span < 30:
        return {}
    m = int(round(_MARGIN * w))
    cap = captured_gray[m:h - m, m:w - m].astype(np.float32)
    ref = reference_gray[m:h - m, m:w - m].astype(np.float32)
    refb = cv2.GaussianBlur(ref, (0, 0), _SIGMA * w)
    edges = np.percentile(refb, np.linspace(0, 100, 9))
    darkest = cap[refb <= edges[1]]
    lightest = cap[refb >= edges[7]]
    if not darkest.size or not lightest.size:
        return {}
    ink = (float(paper) - cap) / span
    ref_ink = (255.0 - ref) / 255.0

    def dog(x):
        return cv2.GaussianBlur(x, (0, 0), 2.0) - cv2.GaussianBlur(x, (0, 0), 4.0)

    return {"pm_tone_shadow": round((float(paper) - float(np.median(darkest))) / span, 3),
            "pm_tone_highlight": round((float(paper) - float(np.median(lightest))) / span, 3),
            "pm_tone_contrast": round(float(dog(ink).std()) / max(float(dog(ref_ink).std()), 1e-6), 3)}
