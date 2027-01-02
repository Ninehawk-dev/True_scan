"""How the label was printed, measured from one photo.

Most of these numbers are for observation only and decide nothing; `copy_signs`, `key_tint` and the red and
green strengths are read by backend/scan_decision.py. They are kept on every colour-label scan (and every bench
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


# ── The three signs of a colour copy ────────────────────────────────────────────

_CS = 32                                 # rectified px per module
_CPAD = 1.2                              # modules of paper kept round the code
_CEDGE = 0.75                            # every photo is brought to this edge width (modules) first
_LUMA = np.array([0.299, 0.587, 0.114], np.float32)
_XYZ = np.array([[0.4124, 0.3576, 0.1805], [0.2126, 0.7152, 0.0722], [0.0193, 0.1192, 0.9505]])


def _to_linear(srgb: np.ndarray) -> np.ndarray:
    x = np.clip(srgb, 0, 255) / 255.0
    return np.where(x <= 0.04045, x / 12.92, ((x + 0.055) / 1.055) ** 2.4).astype(np.float32)


def _to_srgb(linear: np.ndarray) -> np.ndarray:
    x = np.clip(linear, 0, 1)
    return (255 * np.where(x <= 0.0031308, 12.92 * x, 1.055 * x ** (1 / 2.4) - 0.055)).astype(np.float32)


def copy_signs(bgr: np.ndarray, homography: np.ndarray, m1, m2, border_edge) -> dict:
    """Three numbers a colour copier lowers, all from the photo itself: no key, no reference pattern, so they
    are there even when the label can't be decoded.

      pm_copy_tint   how much colour the pattern's light blocks still carry (a copier evens their faint tints out)
      pm_copy_red    colour strength of the red cells, in linear light
      pm_copy_green  how much red and blue light the green cells take away

    A sharp photo and a soft one of the same print differ in all three, so every photo is first blurred, in
    linear light, to the same edge width. `m1` / `m2` are the colours as READ. Returns {} when there is too
    little to measure."""
    side = int(round((matrix_label.AUTH_PX / M + 2 * _CPAD) * _CS))
    k = M / _CS
    to_label = np.array([[k, 0, -_CPAD * M], [0, k, -_CPAD * M], [0, 0, 1]], np.float64)
    flat = cv2.warpPerspective(bgr, homography @ to_label, (side, side),
                               flags=cv2.INTER_LINEAR | cv2.WARP_INVERSE_MAP, borderMode=cv2.BORDER_REPLICATE)
    lin = _to_linear(flat[..., ::-1].astype(np.float32))
    if border_edge is not None and border_edge < _CEDGE:
        lin = cv2.GaussianBlur(lin, (0, 0), _CS * float(np.sqrt(_CEDGE ** 2 - border_edge ** 2)) / 2.563)
    rgb = _to_srgb(lin)

    def px(v: float) -> int:
        return int(round((v + _CPAD) * _CS))

    def centre(img, mx, my, lo=0.35, hi=0.65):
        return img[px(my + lo):px(my + hi), px(mx + lo):px(mx + hi)].reshape(-1, 3)

    cells = {"K": [], "R": [], "G": [], "B": []}
    names = {-1: "R", 0: "G", 1: "B"}
    top_x, top_y = matrix_label.TOP_RECT[0] / M, matrix_label.TOP_RECT[1] / M
    right_x, right_y = matrix_label.RIGHT_RECT[0] / M, matrix_label.RIGHT_RECT[1] / M
    for r in range(8):
        for c in range(18):
            inner = 1 <= r <= 6 and 1 <= c <= 16
            for grid, at in ((m1, (top_x + c, top_y + r)), (m2, (right_x + 7 - r, right_y + c))):
                ink = names.get(grid[r - 1][c - 1]) if inner else "K"
                if ink is not None:
                    cells[ink].append(at)

    def black_and_paper(img):
        black = np.median(np.concatenate([centre(img, x, y, 0.4, 0.6) for x, y in cells["K"]]), axis=0)
        ring = []
        for bx, by, bw, bh in ((0, 0, 18, 8), (right_x, right_y, 8, 18)):
            for t in np.linspace(0.08, 0.92, 15):
                spots = [(bx + bw * t, by - 0.85), (bx - 0.85, by + bh * t), (bx + bw + 0.85, by + bh * t)]
                if by > 1:
                    spots.append((bx + bw * t, by + bh + 0.85))
                for x, y in spots:
                    ring.append(img[px(y) - 2:px(y) + 3, px(x) - 2:px(x) + 3].reshape(-1, 3).mean(axis=0))
        ring = np.array(ring)
        grey = ring.mean(axis=1)
        return black, np.median(ring[grey >= np.median(grey)], axis=0)

    black, paper = black_and_paper(lin)
    norm = (lin - black) / np.maximum(paper - black, 1e-4)
    out = {}
    if len(cells["R"]) >= 5:
        red = np.median(np.array([np.median(centre(norm, x, y), axis=0) for x, y in cells["R"]]), axis=0)
        t = (_XYZ @ np.clip(red, 0, None)) / (_XYZ @ np.ones(3))
        f = np.where(t > 0.008856, np.cbrt(t), 7.787 * t + 16 / 116)
        out["pm_copy_red"] = round(float(np.hypot(500 * (f[0] - f[1]), 200 * (f[1] - f[2]))), 2)
    if len(cells["G"]) >= 5:
        green = np.median(np.array([np.median(centre(norm, x, y), axis=0) for x, y in cells["G"]]), axis=0)
        out["pm_copy_green"] = round(float(1 - (green[0] + green[2]) / 2), 4)

    # The pattern, block by block: the colour left once what follows from brightness alone is taken out.
    black, paper = black_and_paper(rgb)
    y0 = px(right_y)
    pattern = ((rgb - black) / np.maximum(paper - black, 1.0))[y0:px(right_y + 18), px(0):px(18)]
    size = pattern.shape[0] / 32
    means = np.array([pattern[int(round((i + 0.2) * size)):int(round((i + 0.8) * size)),
                              int(round((j + 0.2) * size)):int(round((j + 0.8) * size))].reshape(-1, 3).mean(axis=0)
                      for i in range(5, 27) for j in range(5, 27)])
    luma = means @ _LUMA
    basis = np.stack([np.ones_like(luma), luma, luma ** 2], axis=1)
    rest = [axis - basis @ np.linalg.lstsq(basis, axis, rcond=None)[0]
            for axis in ((means[:, 0] - means[:, 1]) / np.sqrt(2), (means[:, 0] + means[:, 1] - 2 * means[:, 2]) / np.sqrt(6))]
    light = np.argsort(luma)[2 * (len(luma) // 3):]
    out["pm_copy_tint"] = round(float(np.sqrt(rest[0][light].var() + rest[1][light].var())), 4)
    return out


# ── The keyed tint: the pattern's third layer, matched block by block ───────────

_KSIDE, _KBLOCK = 512, 16                # the one pattern size this was measured on (every NH-C1 label)
# Every block but the outermost ring and the four corners, where the round markers sit.
_KBLOCKS = np.array([(i, j) for i in range(1, 31) for j in range(1, 31)
                     if not ((i < 5 or i > 26) and (j < 5 or j > 26))])


def _block_means(img: np.ndarray) -> np.ndarray:
    """The mean colour of the middle of every used block (its edges mix with the neighbours')."""
    n = _KSIDE // _KBLOCK
    inner = img.reshape(n, _KBLOCK, n, _KBLOCK, 3)[:, 3:13, :, 3:13]
    return inner.mean(axis=(1, 3))[_KBLOCKS[:, 0], _KBLOCKS[:, 1]]


def _own_tint(blocks: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    """Each block's brightness, and its colour once what follows from brightness alone is taken out."""
    luma = blocks @ _LUMA
    basis = np.stack([luma ** k for k in range(4)], axis=1)
    colour = np.stack([(blocks[:, 0] - blocks[:, 1]) / np.sqrt(2),
                       (blocks[:, 0] + blocks[:, 1] - 2 * blocks[:, 2]) / np.sqrt(6)], axis=1)
    return luma, colour - basis @ np.linalg.lstsq(basis, colour, rcond=None)[0]


def key_tint(bgr: np.ndarray, homography: np.ndarray, pattern_rgb: np.ndarray, reference_rgb: np.ndarray,
             block_size: int) -> dict:
    """How well the pattern's blocks carry the tint the key gave each of them: 0 = not at all, 1 = exactly.

    The pattern has three layers: the waves, the grey blocks, and a faint colour shift of every block
    (cdp_engine.add_rgb_perturbations). The engine's moire and correlation scores match the first two with the
    design; its colour score only averages colour over the whole picture. This matches the third, block by
    block. A copier keeps the grey and loses the tint, so a copy's blocks read near chance.

    It is a match, not an amount: a phone with strong or pale colours hardly moves it. Only the lightest third
    of the blocks is read, where the tint prints most clearly. `bgr` is the whole photo and `homography` takes
    label px to it (for the paper and the black beside the pattern); `pattern_rgb` is the aligned crop and
    `reference_rgb` the design, both 512 px. Returns {} when it can't be measured."""
    if block_size != _KBLOCK or pattern_rgb.shape != (_KSIDE, _KSIDE, 3) or reference_rgb.shape != pattern_rgb.shape:
        return {}
    flat = _rectified(bgr, homography)
    ring, border = [], []
    for rx, ry, rw, rh in (matrix_label.TOP_RECT, matrix_label.RIGHT_RECT):
        for t in np.linspace(0.08, 0.92, 15):
            ring += [(rx + rw * t, ry - 0.6 * M), (rx - 0.6 * M, ry + rh * t), (rx + rw + 0.6 * M, ry + rh * t)]
            border += [(rx + rw * t, ry + 0.5 * M), (rx + 0.5 * M, ry + rh * t)]

    def spots(at):
        return np.array([flat[_px(y) - 2:_px(y) + 3, _px(x) - 2:_px(x) + 3].reshape(-1, 3).mean(axis=0) for x, y in at])

    paper = spots(ring)
    grey = paper.mean(axis=1)
    paper = _to_linear(np.median(paper[grey >= np.median(grey)], axis=0))
    black = _to_linear(np.median(spots(border), axis=0))
    if float((paper - black).mean()) < 0.02:
        return {}
    light = (_to_linear(pattern_rgb.astype(np.float32)) - black) / np.maximum(paper - black, 1e-4)
    _, printed = _own_tint(_block_means(_to_srgb(light) / 255.0))
    luma, design = _own_tint(_block_means(reference_rgb.astype(np.float32) / 255.0))
    lightest = np.array_split(np.argsort(luma), 3)[2]
    design, printed = design[lightest], printed[lightest]
    # A 2 x 2 fit, so an ink or a camera that turns or weakens every tint alike still matches.
    said = design @ np.linalg.lstsq(design, printed, rcond=None)[0]
    return {"pm_key_tint": round(float(np.sqrt((said ** 2).sum() / max(float((printed ** 2).sum()), 1e-12))), 4)}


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
