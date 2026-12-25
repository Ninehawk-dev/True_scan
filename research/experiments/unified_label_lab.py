"""Lab U1: every way found to put the scanner link and the SecureCode on one small label.

Builds each candidate as a real, encoded symbol at its true printed size, writes them to one A4 test
sheet (PDF, PNG preview, one SVG per candidate), then photographs each one in simulation (print blur,
distance, tilt and turn, glare, a colour copy, a black-and-white copy) and reads it back with the
decoders a phone or our server would use:

  link        zxing-cpp, a standard reader for QR, Data Matrix, Aztec and rMQR
  SecureCode  the live engine (colour grids, 3D crossing points, pattern score), with a demo key
  frame       the prototype frame decoder, for the layouts only our own scanner could read

Nothing here touches the production label format, the backend or the deployed system. The labels are
made with a demo key and never verify on the live server.

Run:  backend/.venv/Scripts/python research/experiments/unified_label_lab.py --base https://<host> [--out DIR] [--quick]
`--base` is the verification address the server uses (VERIFY_BASE_URL); it is not kept in this file.
What a phone's own camera opens cannot be tested here: the sheet says what is expected, and the
print has to confirm it.
"""
import argparse
import base64
import contextlib
import io
import json
import os
import sys
import tempfile
from dataclasses import dataclass, field

import cv2
import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
with contextlib.redirect_stdout(io.StringIO()):
    import make_frame_prototype as fp          # puts backend/ and algorithm/ on the path
    import cdp_engine
    import matrix_core
    import matrix_label
    import matrix_reader
import zxingcpp

try:
    from reportlab.graphics.barcode import qrencoder
except Exception:                               # reportlab's barcode package trips over a missing libdmtx DLL
    sys.modules["pylibdmtx"] = None
    from reportlab.graphics.barcode import qrencoder

PER_PX = 7.5 / matrix_label.PATTERN_PX          # mm per label px at the 7.5 mm pattern
CODE = matrix_label.AUTH_PX * PER_PX            # 11.34 mm: the SecureCode block
CELL = matrix_label.MODULE_PX * PER_PX          # 0.417 mm: one grid cell
MARGIN = 1.0                                    # paper kept round the SecureCode today (artwork.QUIET_MM)
K, WHITE = (0, 0, 0), (255, 255, 255)
RGB = {k: v for k, v in matrix_label.SRGB.items()}


# ── Symbols ──────────────────────────────────────────────────────────────────

def qr(text: str, version=None, level: str = "M") -> np.ndarray:
    """A QR symbol as a 0/1 matrix (1 is dark), no quiet zone. Upper-case text uses the compact mode."""
    alnum = set("0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ $%*+-./:")
    data = qrencoder.QRAlphaNum(text) if set(text) <= alnum else text
    for v in ([version] if version else range(1, 41)):
        q = qrencoder.QRCode(v, getattr(qrencoder.QRErrorCorrectLevel, level))
        q.addData(data)
        try:
            q.make()
        except Exception:
            if version:
                raise
            continue
        n = q.getModuleCount()
        return np.array([[1 if q.isDark(r, c) else 0 for c in range(n)] for r in range(n)], np.uint8)
    raise ValueError("too long for a QR")


def zx(text: str, fmt) -> np.ndarray:
    img = zxingcpp.write_barcode_to_image(zxingcpp.create_barcode(text, fmt), scale=1, add_quiet_zones=False)
    return (np.array(img) < 128).astype(np.uint8)


# Rectangular Data Matrix (ECC 200), which the library does not offer: ISO/IEC 16022, ASCII encodation.
_DM_RECT = {(8, 18): (5, 7, 1), (8, 32): (10, 11, 2), (12, 26): (16, 14, 1), (12, 36): (22, 18, 2),
            (16, 36): (32, 24, 2), (16, 48): (49, 28, 2)}     # rows, cols: data codewords, check codewords, regions


def _dm_gf():
    exp, log = [0] * 510, [0] * 256
    x = 1
    for i in range(255):
        exp[i], log[x] = x, i
        x <<= 1
        if x & 0x100:
            x ^= 0x12D
    for i in range(255, 510):
        exp[i] = exp[i - 255]
    return exp, log


def _dm_check(data: list, n: int) -> list:
    exp, log = _dm_gf()
    gen = [1]
    for i in range(1, n + 1):
        nxt = [0] * (len(gen) + 1)
        for j, g in enumerate(gen):
            nxt[j] ^= g
            if g:
                nxt[j + 1] ^= exp[log[g] + i]
        gen = nxt
    rem = [0] * n
    for d in data:
        f = d ^ rem[0]
        rem = rem[1:] + [0]
        if f:
            for j in range(n):
                if gen[j + 1]:
                    rem[j] ^= exp[log[f] + log[gen[j + 1]]]
    return rem


def _dm_place(nrow: int, ncol: int) -> list:
    """ISO/IEC 16022 annex F: which (codeword, bit) each cell of the mapping matrix holds."""
    arr = [[None] * ncol for _ in range(nrow)]

    def module(row, col, ch, bit):
        if row < 0:
            row += nrow
            col += 4 - ((nrow + 4) % 8)
        if col < 0:
            col += ncol
            row += 4 - ((ncol + 4) % 8)
        arr[row][col] = (ch, bit)

    def utah(row, col, ch):
        for bit, (dr, dc) in enumerate(((-2, -2), (-2, -1), (-1, -2), (-1, -1), (-1, 0), (0, -2), (0, -1), (0, 0)), 1):
            module(row + dr, col + dc, ch, bit)

    corners = {
        1: ((nrow - 1, 0), (nrow - 1, 1), (nrow - 1, 2), (0, ncol - 2), (0, ncol - 1), (1, ncol - 1), (2, ncol - 1), (3, ncol - 1)),
        2: ((nrow - 3, 0), (nrow - 2, 0), (nrow - 1, 0), (0, ncol - 4), (0, ncol - 3), (0, ncol - 2), (0, ncol - 1), (1, ncol - 1)),
        3: ((nrow - 3, 0), (nrow - 2, 0), (nrow - 1, 0), (0, ncol - 2), (0, ncol - 1), (1, ncol - 1), (2, ncol - 1), (3, ncol - 1)),
        4: ((nrow - 1, 0), (nrow - 1, ncol - 1), (0, ncol - 3), (0, ncol - 2), (0, ncol - 1), (1, ncol - 3), (1, ncol - 2), (1, ncol - 1)),
    }

    def corner(which, ch):
        for bit, (r, c) in enumerate(corners[which], 1):
            module(r, c, ch, bit)

    ch, row, col = 1, 4, 0
    while True:
        if row == nrow and col == 0:
            corner(1, ch); ch += 1
        if row == nrow - 2 and col == 0 and ncol % 4:
            corner(2, ch); ch += 1
        if row == nrow - 2 and col == 0 and ncol % 8 == 4:
            corner(3, ch); ch += 1
        if row == nrow + 4 and col == 2 and not ncol % 8:
            corner(4, ch); ch += 1
        while True:
            if row < nrow and col >= 0 and arr[row][col] is None:
                utah(row, col, ch); ch += 1
            row -= 2; col += 2
            if not (row >= 0 and col < ncol):
                break
        row += 1; col += 3
        while True:
            if row >= 0 and col < ncol and arr[row][col] is None:
                utah(row, col, ch); ch += 1
            row += 2; col -= 2
            if not (row < nrow and col >= 0):
                break
        row += 3; col += 1
        if not (row < nrow or col < ncol):
            break
    if arr[nrow - 1][ncol - 1] is None:
        arr[nrow - 1][ncol - 1] = arr[nrow - 2][ncol - 2] = "dark"
    return arr


def dm_rect(text: str, rows: int, cols: int) -> np.ndarray:
    ndata, ncheck, regions = _DM_RECT[(rows, cols)]
    words, i = [], 0
    while i < len(text):
        if text[i:i + 2].isdigit() and len(text[i:i + 2]) == 2:
            words.append(130 + int(text[i:i + 2])); i += 2
        else:
            words.append(ord(text[i]) + 1); i += 1
    if len(words) > ndata:
        raise ValueError(f"{len(words)} codewords do not fit {rows}x{cols} ({ndata})")
    if len(words) < ndata:
        words.append(129)
    while len(words) < ndata:
        pad = 129 + ((149 * (len(words) + 1)) % 253) + 1
        words.append(pad - 254 if pad > 254 else pad)
    words += _dm_check(words, ncheck)
    mrow, mcol = rows - 2, cols - 2 * regions
    place = _dm_place(mrow, mcol)
    bits = np.zeros((mrow, mcol), np.uint8)
    for r in range(mrow):
        for c in range(mcol):
            cell = place[r][c]
            if cell == "dark":
                bits[r, c] = 1
            elif cell is not None:
                bits[r, c] = (words[cell[0] - 1] >> (8 - cell[1])) & 1
    out = np.zeros((rows, cols), np.uint8)
    rw = mcol // regions
    for g in range(regions):
        x0 = g * (rw + 2)
        out[1:-1, x0 + 1:x0 + 1 + rw] = bits[:, g * rw:(g + 1) * rw]
        out[:, x0] = 1                                  # solid left edge
        out[-1, x0:x0 + rw + 2] = 1                     # solid bottom edge
        out[0, x0:x0 + rw + 2:2] = 1                    # clock track along the top
        out[1::2, x0 + rw + 1] = 1                      # clock track down the right
    return out


# ── A candidate, as shapes in mm ─────────────────────────────────────────────

@dataclass
class Design:
    id: str
    title: str
    fmt: str                     # what carries the link
    camera: str                  # what a phone's own camera is expected to do
    w: float = 0.0               # bounding box in mm, quiet zones included
    h: float = 0.0
    url: str = ""                # what the link symbol must decode to ("" when there is none)
    label_id: int = 0
    rects: list = field(default_factory=list)       # (x, y, w, h, rgb, ink)
    images: list = field(default_factory=list)      # (x, y, size_mm, rgb array)
    text: list = field(default_factory=list)        # (x, y, size_pt, string)
    code_at: tuple = (0.0, 0.0)  # the SecureCode block's top-left
    module: float = 0.0          # the link symbol's module, mm
    standard: bool = False       # a complete standard symbol with its full quiet zone
    custom: dict = None          # for our own frame: {"t": .., "sides": ..}
    note: str = ""

    def area(self) -> float:
        return self.w * self.h


def add_code(d: Design, x: float, y: float, pattern=None) -> None:
    """The SecureCode with its top-left at (x, y): both grids as solid inks, the pattern as an image."""
    m1, m2, words, _ = fp.grids_and_pattern(d.label_id)
    d.code_at = (x, y)
    by_row = {}
    for px, py, ink in matrix_label.modules(m1, m2):
        by_row.setdefault(py, []).append((px, ink))
    for py, cells in by_row.items():                   # runs of one ink along a row
        cells.sort()
        start, prev, ink = cells[0][0], cells[0][0], cells[0][1]
        for px, nxt in cells[1:] + [(None, None)]:
            if px is not None and px == prev + matrix_label.MODULE_PX and nxt == ink:
                prev = px
                continue
            d.rects.append((x + start * PER_PX, y + py * PER_PX, (prev - start + matrix_label.MODULE_PX) * PER_PX,
                            CELL, RGB[ink], ink))
            start, prev, ink = px, px, nxt
    if pattern is None:
        pattern, _ = cdp_engine.regenerate_reference(words, block_size=16, pattern_size=512)
    px, py, pw, _ = matrix_label.PATTERN_RECT
    d.images.append((x + px * PER_PX, y + py * PER_PX, pw * PER_PX, pattern))


def add_symbol(d: Design, mat: np.ndarray, x: float, y: float, m: float, hole=None) -> None:
    """A black-and-white symbol with its top-left module at (x, y). `hole` (r0, r1, c0, c1) is left unprinted."""
    rows, cols = mat.shape
    for r in range(rows):
        c = 0
        while c < cols:
            dark = mat[r, c] and not (hole and hole[0] <= r < hole[1] and hole[2] <= c < hole[3])
            if not dark:
                c += 1
                continue
            e = c
            while e + 1 < cols and mat[r, e + 1] and not (hole and hole[0] <= r < hole[1] and hole[2] <= e + 1 < hole[3]):
                e += 1
            d.rects.append((x + c * m, y + r * m, (e - c + 1) * m, m, K, "K"))
            c = e + 1
    d.module = m


def beside(d: Design, mat: np.ndarray, m: float, quiet: int, side: str, share: bool = True, gap_min: float = MARGIN) -> Design:
    """The SecureCode with a symbol on one side. The symbol's quiet zone (`quiet` modules) and the
    code's paper margin overlap when `share` is set: the paper between them is the larger of the two."""
    rows, cols = mat.shape
    sw, sh, q = cols * m, rows * m, quiet * m
    gap = max(q, gap_min) if share else q + MARGIN
    if side in ("left", "right"):
        d.h = max(CODE + 2 * MARGIN, sh + 2 * q)
        d.w = q + sw + gap + CODE + MARGIN
        cy, sy = (d.h - CODE) / 2, (d.h - sh) / 2
        if side == "left":
            add_symbol(d, mat, q, sy, m)
            add_code(d, q + sw + gap, cy)
        else:
            add_code(d, MARGIN, cy)
            add_symbol(d, mat, MARGIN + CODE + gap, sy, m)
    else:
        d.w = max(CODE + 2 * MARGIN, sw + 2 * q)
        d.h = q + sh + gap + CODE + MARGIN
        cx, sx = (d.w - CODE) / 2, (d.w - sw) / 2
        if side == "above":
            add_symbol(d, mat, sx, q, m)
            add_code(d, cx, q + sh + gap)
        else:
            add_code(d, cx, MARGIN)
            add_symbol(d, mat, sx, MARGIN + CODE + gap, m)
    return d


def in_qr(d: Design, mat: np.ndarray, hole: int, paper: float = 0.45) -> Design:
    """A QR with the SecureCode in a centred hole of `hole` modules (with `paper` mm of white round it)."""
    n = mat.shape[0]
    m = (CODE + 2 * paper) / hole
    q = 4 * m
    lo, hi = (n - hole) // 2, (n + hole) // 2
    d.w = d.h = n * m + 2 * q
    add_symbol(d, mat, q, q, m, hole=(lo, hi, lo, hi))
    add_code(d, q + lo * m + paper, q + lo * m + paper)
    return d


def hybrid_pattern(label_id: int, mat: np.ndarray, depth: float, quiet: int, keep_markers: bool) -> np.ndarray:
    """The label's own pattern, made darker where a QR module is dark and lighter where it is light."""
    _, _, words, _ = fp.grids_and_pattern(label_id)
    pattern, _ = cdp_engine.regenerate_reference(words, block_size=16, pattern_size=512)
    n = mat.shape[0] + 2 * quiet
    full = np.zeros((n, n), np.uint8)
    full[quiet:quiet + mat.shape[0], quiet:quiet + mat.shape[1]] = mat
    mask = cv2.resize(full, (512, 512), interpolation=cv2.INTER_NEAREST).astype(bool)[..., None]
    p = pattern.astype(np.float32)
    out = np.where(mask, p * (1 - depth), 255 - (255 - p) * (1 - depth))
    if keep_markers:
        ring = np.zeros((512, 512), bool)
        yy, xx = np.mgrid[0:512, 0:512]
        for cx, cy in ((40, 40), (472, 40), (472, 472), (40, 472)):
            ring |= (xx - cx) ** 2 + (yy - cy) ** 2 <= 22 ** 2
        out[ring] = p[ring]
    return np.clip(out, 0, 255).astype(np.uint8)


def candidates(base: str) -> list:
    url = f"{base.rstrip('/')}/shop/scan"                       # artwork.common_link
    short = f"{base.rstrip('/').upper()}/S"                     # needs a short route on the server (not live)
    yes, likely = "yes (standard QR)", "untested (not standard)"
    dm_cam, no_cam = "iPhone no, Android some", "no (own scanner only)"
    v3 = qr(url, level="M")
    out, n = [], [0]

    def new(id_, title, fmt, camera, **kw) -> Design:
        n[0] += 1
        d = Design(id_, title, fmt, camera, label_id=fp.FIRST_ID + 100 + n[0], **kw)
        out.append(d)
        return d

    def ver(mat):
        return (mat.shape[0] - 17) // 4

    # A. A standard QR as its own symbol
    beside(new("A1", "QR left, 12 mm (today)", f"QR v{ver(v3)}-M", yes, url=url, standard=True), v3, 12 / 37, 4, "left", share=False)
    beside(new("A2", "QR below, 12 mm", f"QR v{ver(v3)}-M", yes, url=url, standard=True), v3, 12 / 37, 4, "below", share=False)
    beside(new("A3", "QR above, 12 mm", f"QR v{ver(v3)}-M", yes, url=url, standard=True), v3, 12 / 37, 4, "above", share=False)
    beside(new("A4", "QR left, 12 mm, shared margin", f"QR v{ver(v3)}-M", yes, url=url, standard=True), v3, 12 / 37, 4, "left")
    beside(new("A5", "QR left, 10 mm", f"QR v{ver(v3)}-M", yes, url=url, standard=True), v3, 10 / 37, 4, "left")
    beside(new("A6", "QR left, 8.5 mm", f"QR v{ver(v3)}-M", yes, url=url, standard=True), v3, 8.5 / 37, 4, "left")
    v2 = qr(short, level="M")
    beside(new("A7", "QR left, short link", f"QR v{ver(v2)}-M", yes, url=short, standard=True,
               note="needs a short /s route"), v2, 12 / 37, 4, "left")
    beside(new("A8", "QR left, short link, small", f"QR v{ver(v2)}-M", yes, url=short, standard=True,
               note="needs a short /s route"), v2, 0.25, 4, "left")
    beside(new("A9", "QR left, 2-module quiet zone", f"QR v{ver(v3)}-M", likely, url=url), v3, 12 / 37, 2, "left")
    beside(new("A10", "QR below, 8.5 mm", f"QR v{ver(v3)}-M", yes, url=url, standard=True), v3, 8.5 / 37, 4, "below")

    # B. A QR wrapped round the SecureCode
    v5 = qr(url, version=5, level="H")
    for ring in (1, 2, 3, 4):
        in_qr(new(f"B{ring}", f"QR ring {ring} module{'s' if ring > 1 else ''} wide", "QR v5-H, holed", likely, url=url),
              v5, v5.shape[0] - 2 * ring)
    in_qr(new("B5", "SecureCode inside QR v11", "QR v11-H, holed", likely, url=url), qr(url, version=11, level="H"), 29)
    in_qr(new("B6", "SecureCode inside QR v17", "QR v17-H, holed", likely, url=url), qr(url, version=17, level="H"), 39)

    # C. Data Matrix
    dm = zx(url, zxingcpp.BarcodeFormat.DataMatrix)
    beside(new("C1", "Data Matrix left", f"Data Matrix {dm.shape[0]}x{dm.shape[1]}", dm_cam, url=url, standard=True), dm, 12 / 37, 1, "left")
    beside(new("C2", "Data Matrix left, small", f"Data Matrix {dm.shape[0]}x{dm.shape[1]}", dm_cam, url=url, standard=True), dm, 0.25, 1, "left")
    strip = dm_rect(url, 16, 48)
    beside(new("C3", "Data Matrix strip below", "Data Matrix 16x48", dm_cam, url=url, standard=True), strip, CODE / 48, 1, "below", gap_min=0.6)
    beside(new("C4", "Data Matrix strip left", "Data Matrix 16x48", dm_cam, url=url, standard=True), np.rot90(strip), CODE / 48, 1, "left", gap_min=0.6)
    strip2 = dm_rect(short, 16, 36)
    beside(new("C5", "DM strip below, short link", "Data Matrix 16x36", dm_cam, url=short, standard=True,
               note="needs a short /s route"), strip2, CODE / 36, 1, "below", gap_min=0.6)

    # D. In the empty corner between the two grids (3.3 mm square)
    corner_x = matrix_label.RIGHT_RECT[0] * PER_PX
    corner = matrix_label.TOP_RECT[3] * PER_PX
    for id_, title, mat, quiet, fmt, cam in (("D1", "QR in the corner", v3, 2, f"QR v{ver(v3)}-M", likely),
                                              ("D2", "Data Matrix in the corner", dm, 1, "Data Matrix 24x24", dm_cam)):
        d = new(id_, title, fmt, cam, url=url, w=CODE + 2 * MARGIN, h=CODE + 2 * MARGIN)
        add_code(d, MARGIN, MARGIN)
        m = corner / (mat.shape[0] + 2 * quiet)
        add_symbol(d, mat, MARGIN + corner_x + quiet * m, MARGIN + quiet * m, m)

    # E. The QR drawn into the pattern itself (the pattern stays; its tone carries the QR)
    for id_, depth, keep in (("E1", 0.35, True), ("E2", 0.55, True), ("E3", 0.55, False), ("E4", 0.75, False)):
        d = new(id_, f"QR in pattern, {depth:.2f}{'' if keep else ', no markers'}", f"QR v{ver(v3)}-M in tone",
                likely, url=url, w=CODE + 2 * MARGIN, h=CODE + 2 * MARGIN)
        add_code(d, MARGIN, MARGIN, pattern=hybrid_pattern(d.label_id, v3, depth, 2, keep))
        d.module = 7.5 / (v3.shape[0] + 4)

    # F. Other rectangular and compact standards
    rm = zx(url, zxingcpp.BarcodeFormat.RMQRCode)
    beside(new("F1", "rMQR strip below", f"rMQR R{rm.shape[0]}x{rm.shape[1]}", "no (needs an app)", url=url, standard=True),
           rm, CODE / rm.shape[1], 2, "below", gap_min=0.6)
    az = zx(url, zxingcpp.BarcodeFormat.Aztec)
    beside(new("F2", "Aztec left", f"Aztec {az.shape[0]}x{az.shape[0]}", dm_cam, url=url, standard=True),
           az, 12 / 37, 1, "left")

    # G. Our own frame code (label number, not a link): L, U and full
    for id_, title, t, sides in (("G1", "Own frame, L shape", 2, "lb"), ("G2", "Own frame, U shape", 2, "lbr"),
                                 ("G3", "Own frame, 1 module", 1, "ltrb"), ("G4", "Own frame, 2 modules", 2, "ltrb")):
        d = new(id_, title, "own frame code", no_cam, custom={"t": t, "sides": sides})
        g = fp.geometry(t)
        reach = -g["origin"] * PER_PX + 0.5                       # frame plus half a mm of paper
        pad = {s: (reach if s in sides else MARGIN) for s in "ltrb"}
        d.w, d.h = pad["l"] + CODE + pad["r"], pad["t"] + CODE + pad["b"]
        add_code(d, pad["l"], pad["t"])
        for (i, j), ink in fp.frame_cells(d.label_id, t).items():
            side = "t" if i < t else "b" if i >= g["n"] - t else "l" if j < t else "r"
            also = "l" if j < t else "r" if j >= g["n"] - t else side          # a corner cell belongs to two sides
            if ink and (side in sides and also in sides):
                o = g["origin"] * PER_PX
                d.rects.append((pad["l"] + o + j * CELL, pad["t"] + o + i * CELL, CELL, CELL, K, "K"))
        d.module = CELL

    # H. No link on the label at all
    d = new("H1", "SecureCode alone", "no link on the label", "via the pack's own QR",
            w=CODE + 2 * MARGIN, h=CODE + 2 * MARGIN)
    add_code(d, MARGIN, MARGIN)
    d = new("H2", "SecureCode + link as text", "printed text", "Live Text / Lens, maybe",
            w=CODE + 2 * MARGIN, h=CODE + 2 * MARGIN + 3.6)
    add_code(d, MARGIN, MARGIN)
    plain = url.split("://", 1)[1]
    cut = plain.index("/")
    d.text = [(MARGIN, MARGIN + CODE + 1.9, 4.2, plain[:cut]), (MARGIN, MARGIN + CODE + 3.6, 4.2, plain[cut:])]
    return out


# ── Drawing: raster, PDF, SVG ────────────────────────────────────────────────

def raster(d: Design, ppm: float) -> np.ndarray:
    """The candidate as an RGB image at `ppm` px per mm."""
    img = np.full((int(round(d.h * ppm)), int(round(d.w * ppm)), 3), 255, np.uint8)
    for x, y, size, rgb in d.images:
        s = int(round(size * ppm))
        x0, y0 = int(round(x * ppm)), int(round(y * ppm))
        img[y0:y0 + s, x0:x0 + s] = cv2.resize(rgb, (s, s), interpolation=cv2.INTER_AREA if s < rgb.shape[0] else cv2.INTER_NEAREST)
    for x, y, w, h, rgb, _ in d.rects:
        img[int(round(y * ppm)):int(round((y + h) * ppm)), int(round(x * ppm)):int(round((x + w) * ppm))] = rgb
    for x, y, pt, s in d.text:
        cv2.putText(img, s, (int(x * ppm), int(y * ppm)), cv2.FONT_HERSHEY_SIMPLEX, pt * 0.3528 * ppm / 30, (0, 0, 0),
                    max(1, int(ppm / 20)), cv2.LINE_AA)
    return img


def svg(d: Design) -> str:
    parts = [f'<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="{d.w:.3f}mm" '
             f'height="{d.h:.3f}mm" viewBox="0 0 {d.w:.3f} {d.h:.3f}" shape-rendering="crispEdges">',
             f'<title>{d.id} {d.title}</title><rect width="{d.w:.3f}" height="{d.h:.3f}" fill="#fff"/>']
    for x, y, size, rgb in d.images:
        ok, png = cv2.imencode(".png", cv2.cvtColor(rgb, cv2.COLOR_RGB2BGR))
        parts.append(f'<image x="{x:.4f}" y="{y:.4f}" width="{size:.4f}" height="{size:.4f}" preserveAspectRatio="none" '
                     f'xlink:href="data:image/png;base64,{base64.b64encode(png.tobytes()).decode()}"/>')
    for x, y, w, h, rgb, _ in d.rects:
        parts.append(f'<rect x="{x:.4f}" y="{y:.4f}" width="{w:.4f}" height="{h:.4f}" fill="rgb{tuple(rgb)}"/>')
    for x, y, pt, s in d.text:
        parts.append(f'<text x="{x:.3f}" y="{y:.3f}" font-family="Helvetica, Arial, sans-serif" font-size="{pt * 0.3528:.3f}">{s}</text>')
    return "\n".join(parts + ["</svg>"])


def caption(d: Design) -> list:
    return [f"{d.id}  {d.title}", f"{d.w:.1f} x {d.h:.1f} mm = {d.area():.0f} mm2", f"{d.fmt}" + (f", {d.module:.2f} mm module" if d.module else ""),
            f"phone camera: {d.camera}"]


def sheet_pdf(designs: list, path: str, base: str) -> list:
    """The A4 sheet. Returns each candidate's position on the page, for the preview."""
    from PIL import Image
    from reportlab.lib.units import mm
    from reportlab.lib.utils import ImageReader
    from reportlab.pdfgen import canvas

    W, H = 210.0, 297.0
    c = canvas.Canvas(path, pagesize=(W * mm, H * mm))
    c.setTitle("TrueScan lab U1: one label for the link and the SecureCode")
    c.setFont("Helvetica-Bold", 10)
    c.drawString(9 * mm, (H - 9) * mm, "Lab U1 - the scanner link and the SecureCode on one label: every layout, at true size")
    c.setFont("Helvetica", 6.5)
    c.drawString(9 * mm, (H - 12.6) * mm, "Print at 100 % (Actual size), best quality, plain white paper. The line must measure 100 mm. "
                                         "Demo labels: they do not verify on the live scanner.")
    c.setLineWidth(0.25)
    c.line(9 * mm, (H - 15.5) * mm, 109 * mm, (H - 15.5) * mm)
    for k in range(11):
        c.line((9 + 10 * k) * mm, (H - 15.5) * mm, (9 + 10 * k) * mm, (H - 16.7) * mm)
    cols, cell_w, cell_h, left, top = 6, 32.2, 38.6, 8.5, 20.0
    spots = []
    for i, d in enumerate(designs):
        cx, cy = left + (i % cols) * cell_w, top + (i // cols) * cell_h
        x0, y0 = cx + (cell_w - d.w) / 2, cy + max(0.0, (29.4 - d.h) / 2)
        spots.append((d.id, x0, y0))
        for x, y, size, rgb in d.images:
            c.drawImage(ImageReader(Image.fromarray(rgb)), (x0 + x) * mm, (H - y0 - y - size) * mm, width=size * mm, height=size * mm)
        for x, y, w, h, rgb, ink in d.rects:
            c.setFillColorCMYK(*matrix_label.CMYK[ink])
            c.rect((x0 + x) * mm, (H - y0 - y - h) * mm, w * mm, h * mm, stroke=0, fill=1)
        c.setFillColorCMYK(0, 0, 0, 1)
        for x, y, pt, s in d.text:
            c.setFont("Helvetica", pt)
            c.drawString((x0 + x) * mm, (H - y0 - y) * mm, s)
        for k, line in enumerate(caption(d)):
            c.setFont("Helvetica-Bold" if k == 0 else "Helvetica", 4.6 if k else 5.0)
            c.drawString((cx + 0.6) * mm, (H - cy - 31.0 - 1.9 * k) * mm, line[:38])
    c.showPage()
    c.save()
    return spots


def sheet_png(designs: list, spots: list, path: str, ppm: float = 300 / 25.4) -> None:
    from PIL import Image, ImageDraw, ImageFont
    page = np.full((int(297 * ppm), int(210 * ppm), 3), 255, np.uint8)
    at = {i: (x, y) for i, x, y in spots}
    for d in designs:
        img = raster(d, ppm)
        x, y = int(at[d.id][0] * ppm), int(at[d.id][1] * ppm)
        page[y:y + img.shape[0], x:x + img.shape[1]] = img
    pil = Image.fromarray(page)
    draw = ImageDraw.Draw(pil)
    try:
        font, bold = ImageFont.truetype("arial.ttf", int(1.75 * ppm)), ImageFont.truetype("arialbd.ttf", int(1.9 * ppm))
    except OSError:
        font = bold = ImageFont.load_default()
    cols, cell_w, cell_h, left, top = 6, 32.2, 38.6, 8.5, 20.0
    for i, d in enumerate(designs):
        cx, cy = left + (i % cols) * cell_w, top + (i // cols) * cell_h
        for k, line in enumerate(caption(d)):
            draw.text(((cx + 0.6) * ppm, (cy + 29.6 + 1.9 * k) * ppm), line[:38], fill=(0, 0, 0), font=bold if k == 0 else font)
    draw.text((9 * ppm, 6.5 * ppm), "Lab U1 - the scanner link and the SecureCode on one label (preview; print the PDF)", fill=(0, 0, 0), font=bold)
    pil.save(path)


# ── Photographing and reading ────────────────────────────────────────────────

PRINT_PPM = 600 / 25.4           # the label is first laid on a 600 dpi printer's dot grid
CONDITIONS = ("clean", "far", "soft", "turned", "glare", "colour_copy", "bw_copy")


def printed(d: Design) -> np.ndarray:
    """The candidate as an office printer lays it down: every edge snapped to whole 600 dpi dots
    (so a module that is not a whole number of dots comes out uneven), then ink that spreads a
    little and darkens the edges. Kinder than a real printer, which also screens the colours."""
    img = raster(d, PRINT_PPM).astype(np.float32)
    img = cv2.GaussianBlur(img, (0, 0), 0.7)                                     # ink spread, about 0.03 mm
    return 255.0 * (img / 255.0) ** 1.5                                          # dot gain: dark edges grow


def photo(d: Design, condition: str, rng) -> np.ndarray:
    """A phone photo (BGR) of the printed candidate under one condition."""
    img = printed(d)
    if condition == "colour_copy":
        grey = img.mean(axis=2, keepdims=True)
        img = np.clip(((grey + 0.5 * (img - grey)) - 12) / 0.86, 0, 255)
        img = cv2.GaussianBlur(img, (0, 0), 0.05 * PRINT_PPM)
    if condition == "bw_copy":
        grey = np.clip((img.mean(axis=2) - 20) / 0.75, 0, 255)
        img = np.repeat(cv2.GaussianBlur(grey, (0, 0), 0.05 * PRINT_PPM)[..., None], 3, axis=2)
    ppm = {"far": 19.0}.get(condition, 31.0)                                     # camera px per mm
    pad = int(6 * PRINT_PPM)
    img = cv2.copyMakeBorder(img, pad, pad, pad, pad, cv2.BORDER_CONSTANT, value=(255, 255, 255))
    h, w = img.shape[:2]
    k = ppm / PRINT_PPM
    angle = {"turned": 27.0}.get(condition, float(rng.uniform(-4, 4)))
    rot = cv2.getRotationMatrix2D((w / 2, h / 2), angle, k)
    cos, sin = abs(rot[0, 0]), abs(rot[0, 1])
    ow, oh = int(w * cos + h * sin) + 20, int(w * sin + h * cos) + 20
    rot[0, 2] += ow / 2 - w / 2
    rot[1, 2] += oh / 2 - h / 2
    tilt = {"turned": 0.10}.get(condition, 0.03)
    src = np.float32([[0, 0], [ow, 0], [ow, oh], [0, oh]])
    dst = np.float32([[ow * tilt, 0], [ow, oh * tilt * 0.5], [ow * (1 - tilt * 0.5), oh], [0, oh * (1 - tilt)]])
    persp = cv2.getPerspectiveTransform(src, dst) @ np.vstack([rot, [0, 0, 1]])
    out = cv2.warpPerspective(cv2.GaussianBlur(img, (0, 0), max(0.5 / k, 0.01)), persp, (ow, oh), borderValue=(205, 200, 190))
    out = cv2.GaussianBlur(out, (0, 0), {"soft": 2.2}.get(condition, 0.9))
    yy, xx = np.mgrid[0:oh, 0:ow].astype(np.float32)
    out = out * (0.82 + 0.18 * xx / ow)[..., None]
    if condition == "glare":
        gx, gy = rng.uniform(0.3, 0.7) * ow, rng.uniform(0.3, 0.7) * oh
        out += (170 * np.exp(-(((xx - gx) / (0.16 * ow)) ** 2 + ((yy - gy) / (0.16 * oh)) ** 2)))[..., None]
    out += rng.normal(0, 3.0, out.shape)
    ok, jpg = cv2.imencode(".jpg", cv2.cvtColor(np.clip(out, 0, 255).astype(np.uint8), cv2.COLOR_RGB2BGR), [cv2.IMWRITE_JPEG_QUALITY, 90])
    return cv2.imdecode(jpg, cv2.IMREAD_COLOR)


def read_link(bgr: np.ndarray, url: str) -> bool:
    return any(b.text == url for b in zxingcpp.read_barcodes(cv2.cvtColor(bgr, cv2.COLOR_BGR2GRAY)))


def read_own_frame(bgr: np.ndarray, d: Design) -> bool:
    """Our own frame, with the sides that are not printed treated as missing (the repair data fills them)."""
    import read_frame_prototype as rf
    grey = cv2.cvtColor(bgr, cv2.COLOR_BGR2GRAY)
    t, sides = d.custom["t"], d.custom["sides"]
    g = fp.geometry(t)
    for top, right, xhat, yhat in rf.pairs(bgr):
        hom = rf.homography(top, right, xhat, yhat)
        side_px = g["n"] * rf.PX
        to_label = np.array([[fp.MODULE / rf.PX, 0, g["origin"]], [0, fp.MODULE / rf.PX, g["origin"]], [0, 0, 1]])
        flat = cv2.warpPerspective(grey, hom @ to_label, (side_px, side_px), flags=cv2.INTER_LINEAR | cv2.WARP_INVERSE_MAP,
                                   borderMode=cv2.BORDER_REPLICATE)
        q = rf.PX // 4

        def cell(i, j):
            return float(flat[i * rf.PX + q:(i + 1) * rf.PX - q, j * rf.PX + q:(j + 1) * rf.PX - q].mean())

        def printed(i, j):
            side = "t" if i < t else "b" if i >= g["n"] - t else "l" if j < t else "r"
            also = "l" if j < t else "r" if j >= g["n"] - t else side
            return side in sides and also in sides

        corners = [cell(i, j) for i, j in g["corners"] if printed(i, j)]
        if not corners:
            continue
        black = float(np.median(corners))
        mid = int(round((t * fp.MODULE + fp.GAP / 2) / fp.MODULE * rf.PX))
        paper = float(np.median(np.concatenate([flat[mid, side_px // 5:-side_px // 5], flat[side_px // 5:-side_px // 5, mid]])))
        if paper - black < 25:
            continue
        values = np.array([cell(i, j) for i, j in g["data"]])
        present = [printed(i, j) for i, j in g["data"]]
        hard = list((values < (paper + black) / 2).astype(int))
        unsure = [(not p) or abs(v - (paper + black) / 2) < rf.MARGIN * (paper - black) for p, v in zip(present, values)]
        try:
            return fp.decode(hard, unsure, t, rf._key)["label_id"] == d.label_id
        except Exception:
            continue
    return False


def read_code(bgr: np.ndarray, d: Design, tmp: str) -> dict:
    """The live engine on the photo: grids, 3D crossing points, pattern."""
    path = os.path.join(tmp, "shot.png")
    cv2.imwrite(path, bgr)
    with contextlib.redirect_stdout(io.StringIO()):
        try:
            res = cdp_engine.verify_pattern(path, uploads_dir=tmp)
        except Exception as exc:
            return {"grids": f"error {type(exc).__name__}", "id": False, "points": False, "score": None, "verdict": None, "retake": False}
    m = res.get("matrix") or {}
    m1, m2, _, _ = fp.grids_and_pattern(d.label_id)
    want = [list(p) for p in matrix_core.intersections(m1, m2, matrix_core.NH_C1)]
    return {"grids": m.get("status") or "not_found", "id": res.get("seed_recovered") == d.label_id,
            "points": m.get("points") == want, "score": round(float(res.get("confidence") or 0), 3),
            "verdict": res.get("verdict"), "retake": bool(res.get("retake_requested")),
            "fit": m.get("pattern_fit"), "blur": m.get("pattern_blur_blocks")}


def test(designs: list, trials: int, engine_conditions: tuple) -> dict:
    cdp_engine.MATRIX_KEY_LOOKUP = lambda v: fp.DEMO_KEY if v == fp.KEY_VERSION else None
    cdp_engine.MATRIX_SEED_CHECK = None
    cdp_engine.PATTERN_LOOKUP = lambda lid: {"label_format": "NH-C1", "matrix_key_version": fp.KEY_VERSION,
                                             "block_size": 16, "pattern_size": 512}
    cdp_engine.CLASSIC_READER = False
    rng = np.random.default_rng(2026)
    results = {}
    with tempfile.TemporaryDirectory() as tmp:
        for d in designs:
            row = {"link": {}, "own": {}, "code": {}}
            for cond in CONDITIONS:
                shots = [photo(d, cond, rng) for _ in range(trials)]
                if d.url:
                    row["link"][cond] = sum(read_link(s, d.url) for s in shots)
                if d.custom:
                    row["own"][cond] = sum(read_own_frame(s, d) for s in shots)
                if cond in engine_conditions:
                    row["code"][cond] = read_code(shots[0], d, tmp)
            results[d.id] = row
            link = " ".join(f"{c}:{v}/{trials}" for c, v in (row["link"] or row["own"]).items())
            code = row["code"].get("clean", {})
            print(f"{d.id:<4} link {link or '-':<86} | code {code.get('grids')}, id {code.get('id')}, 3D {code.get('points')}, "
                  f"score {code.get('score')}", flush=True)
    return results


# ── Judging and the write-up ─────────────────────────────────────────────────

def judge(d: Design, r: dict, trials: int) -> dict:
    link = r["link"] or r["own"]
    clean = link.get("clean", 0) == trials if link else None
    hard = sum(link.get(c, 0) for c in ("far", "soft", "turned", "glare")) if link else 0
    code = r["code"]
    ok = [c for c, v in code.items() if c != "bw_copy" and v["grids"] == "ok" and v["id"] and v["points"]]
    honest = [c for c in code if c != "bw_copy"]
    scores = [v["score"] for c, v in code.items() if c not in ("bw_copy", "colour_copy") and v["score"] is not None and v["grids"] == "ok"]
    if not (d.url or d.custom):
        kind = "no link on the label"
    elif d.custom:
        kind = "custom decoder only" if clean else "non-functional"
    elif not clean:
        kind = "non-functional"
    elif d.standard:
        kind = "standard-compliant"
    else:
        kind = "experimentally decodable"
    dots = d.module / (25.4 / 600) if d.module else None
    printable = None if dots is None else ("fine" if dots >= 6 else "marginal" if dots >= 4 else "too small")
    return {"kind": kind, "link_clean": clean, "link_hard": f"{hard}/{4 * trials}" if link else "-",
            "link_colour_copy": link.get("colour_copy") if link else None, "link_bw_copy": link.get("bw_copy") if link else None,
            "code_ok": f"{len(ok)}/{len(honest)}", "code_all": len(ok) == len(honest) and bool(honest),
            "score_min": min(scores) if scores else None, "dots": None if dots is None else round(dots, 1), "printable": printable}


def write_up(designs: list, results: dict, trials: int, out_dir: str, base_area: float) -> str:
    rows = [(d, judge(d, results[d.id], trials)) for d in designs]
    order = {"standard-compliant": 0, "experimentally decodable": 1, "no link on the label": 2, "custom decoder only": 3, "non-functional": 4}
    rows.sort(key=lambda t: (order[t[1]["kind"]], not t[1]["code_all"], t[0].area()))
    lines = ["# Lab U1: the scanner link and the SecureCode on one label", "",
             "Simulated photographs read by a standard reader (zxing-cpp) and by the live engine with a demo key. "
             "`link hard` counts reads over four harder photographs (far, soft, turned, glare). "
             "`SecureCode` counts the photographs (clean, far, turned, glare, colour copy) on which the engine read the grids, "
             "named the right label and rebuilt the same 3D crossing points. What a phone's own camera opens is an expectation "
             "from the format, not a measurement: the print has to confirm it.", "",
             "| # | Layout | Size mm | Area mm2 | vs today | Link code | Module mm (600 dpi dots) | Class | Link clean | Link hard | SecureCode | Lowest score | Phone camera |",
             "|---|---|---|---|---|---|---|---|---|---|---|---|---|"]
    for d, j in rows:
        mod = f"{d.module:.2f} ({j['dots']}, {j['printable']})" if d.module else "-"
        clean = "-" if j["link_clean"] is None else ("yes" if j["link_clean"] else "no")
        lines.append(f"| {d.id} | {d.title}{' *' + d.note + '*' if d.note else ''} | {d.w:.1f} x {d.h:.1f} | {d.area():.0f} | "
                     f"{100 * d.area() / base_area:.0f} % | {d.fmt} | {mod} | {j['kind']} | {clean} | {j['link_hard']} | {j['code_ok']} | "
                     f"{j['score_min'] if j['score_min'] is not None else '-'} | {d.camera} |")
    path = os.path.join(out_dir, "unified-label-results.md")
    with open(path, "w", encoding="utf-8") as f:
        f.write("\n".join(lines) + "\n")
    with open(os.path.join(out_dir, "unified-label-results.json"), "w", encoding="utf-8") as f:
        json.dump({d.id: {"title": d.title, "format": d.fmt, "camera": d.camera, "w_mm": round(d.w, 2), "h_mm": round(d.h, 2),
                          "area_mm2": round(d.area(), 1), "module_mm": round(d.module, 3), "url": d.url, "label_id": d.label_id,
                          "note": d.note, "judged": j, "raw": results[d.id]} for d, j in rows}, f, indent=1)
    return path


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--base", default=os.environ.get("VERIFY_BASE_URL", ""), help="the verification address (VERIFY_BASE_URL)")
    ap.add_argument("--out", default=os.path.join(os.path.dirname(os.path.dirname(HERE)), "reports", "unified-label"))
    ap.add_argument("--quick", action="store_true", help="one photograph per condition, engine on the clean one only")
    ap.add_argument("--only", help="comma-separated candidate ids")
    args = ap.parse_args()
    if not args.base:
        sys.exit("Give the verification address with --base (or VERIFY_BASE_URL).")
    os.makedirs(os.path.join(args.out, "svg"), exist_ok=True)
    with contextlib.redirect_stdout(io.StringIO()):
        designs = candidates(args.base)
    if args.only:
        designs = [d for d in designs if d.id in args.only.split(",")]
    print(f"{len(designs)} candidates")
    spots = sheet_pdf(designs, os.path.join(args.out, "unified-label-sheet.pdf"), args.base)
    sheet_png(designs, spots, os.path.join(args.out, "unified-label-sheet.png"))
    for d in designs:
        with open(os.path.join(args.out, "svg", f"{d.id}.svg"), "w", encoding="utf-8") as f:
            f.write(svg(d))
    trials = 1 if args.quick else 3
    results = test(designs, trials, ("clean",) if args.quick else ("clean", "far", "turned", "glare", "colour_copy", "bw_copy"))
    base_area = next((d.area() for d in designs if d.id == "A1"), designs[0].area())
    print(write_up(designs, results, trials, args.out, base_area))


if __name__ == "__main__":
    main()
