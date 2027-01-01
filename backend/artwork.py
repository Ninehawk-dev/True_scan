"""Place SecureCodes onto packaging artwork PDFs.

The artwork page is never re-rendered: each output page is the original page's
content with the SecureCode drawn on top, so colours, sizes and fonts pass
through untouched. The SecureCode is drawn exactly like the Pattern + Matrix
PDF: pattern image at the exact size, each DataMatrix module as a vector rect.
"""
import io
import os
import tempfile
from concurrent.futures import ThreadPoolExecutor
from functools import lru_cache
from typing import Iterable, Optional

from pypdf import PageObject, PdfReader, PdfWriter, Transformation
from pypdf.generic import NameObject, RectangleObject
from reportlab.lib.units import mm
from reportlab.lib.utils import ImageReader
from reportlab.pdfgen import canvas as rl_canvas

import config
import dm_color_config
import matrix_keys
import matrix_label
import seam_band
from cdp_engine import calculate_auth_block_layout, generate_cropped_dm, generate_pattern, split_seed_for_dm

# The whole SecureCode block is this many times the pattern's side (layout 762 / 504 px).
BLOCK_PER_PATTERN = 762 / 504
PATTERN_SIZES_MM = (7.5, 15.0)
ROTATIONS = (0, 90, 180, 270)
MAX_PAGES = 20
MAX_ARTWORK_BYTES = 25 * 1024 * 1024
# Paper-white margin knocked out around the code, so the DataMatrix light modules and quiet
# zones read on any artwork colour. It is part of the placed footprint.
QUIET_MM = 1.0

# The QR that carries the code's token. Its size includes the 4-module quiet zone every QR needs,
# and below 12 mm common phones stop reading it once it is printed on a pack.
MIN_QR_MM = 12.0
# A QR joined to the SecureCode makes one mark with it: the same height as the code where that is
# at least the minimum, and never larger than this beside the 15 mm pattern.
MAX_JOINED_QR_MM = 16.0
JOIN_SIDES = ("left", "right", "above", "below")
# The small QR printed in the empty corner between a colour label's two grids. It carries only the short
# scanner link (config.SHORT_LINK), which fits the smallest QR (version 1, 21 modules), so its ink is
# 4.5 mm beside the 7.5 mm pattern. It has 1 module of white of its own and keeps the grids' own white.
CORNER = "corner"
CORNER_MODULES = 21
CORNER_INK_PER_PATTERN = 4.5 / 7.5
# Stands in for the verification address on proofs, so placement can be checked before the real
# address exists. It is never used on a real print file.
PROOF_VERIFY_BASE = "https://verify.invalid"
PROOF_TOKEN = "PROOFPROOFPROOFPROOF"

# Sheet printing: many labels per sheet, each with its own code. Sizes in mm.
PAPERS = {"A4": (210.0, 297.0), "A3": (297.0, 420.0), "Letter": (215.9, 279.4)}
MIN_GUTTER_MM = 10.0   # at least 1 cm between labels, for cutting
MIN_MARGIN_MM = 5.0    # most desktop printers cannot print closer to the edge
MIN_LABEL_MM = 15.0
MAX_PER_SHEET = 200
CROP_MARK_LEN_MM = 3.0
CROP_MARK_GAP_MM = 1.5


def sheet_defaults() -> dict:
    return {"enabled": False, "paper": "A4", "orientation": "portrait",
            "margin_mm": 10.0, "gutter_mm": MIN_GUTTER_MM, "columns": None, "rows": None, "crop_marks": True}


def sheet_layout(sheet: dict, page: dict, placement: Optional[dict] = None) -> dict:
    """The grid one sheet is printed with: label size, how many fit, and why not more.

    The label may be scaled to a chosen width; the SecureCode never is, so its position moves
    with the artwork while its size stays exactly as placed.
    """
    paper_w, paper_h = PAPERS.get(sheet.get("paper", "A4"), PAPERS["A4"])
    if sheet.get("orientation") == "landscape":
        paper_w, paper_h = paper_h, paper_w
    # The SecureCode keeps its exact size, so the label keeps its designed size too: scaling the
    # artwork would shrink the space the code was placed in while the code stayed put.
    label_w, label_h = page["width_mm"], page["height_mm"]
    scale = 1.0
    margin = max(float(sheet.get("margin_mm", 10.0)), MIN_MARGIN_MM)
    gutter = max(float(sheet.get("gutter_mm", MIN_GUTTER_MM)), MIN_GUTTER_MM)

    usable_w, usable_h = paper_w - 2 * margin, paper_h - 2 * margin
    fit = lambda space, size: int((space + gutter) // (size + gutter)) if size > 0 else 0
    max_cols, max_rows = fit(usable_w, label_w), fit(usable_h, label_h)
    cols = min(int(sheet["columns"]), max_cols) if sheet.get("columns") else max_cols
    rows = min(int(sheet["rows"]), max_rows) if sheet.get("rows") else max_rows
    cols, rows = max(cols, 0), max(rows, 0)

    problem = None
    if max_cols < 1 or max_rows < 1:
        problem = (f"A {label_w:.1f} × {label_h:.1f} mm label doesn't fit on {sheet.get('paper', 'A4')} "
                   f"with {margin:.0f} mm margins. Use a bigger sheet, or smaller margins.")

    per_sheet = min(cols * rows, MAX_PER_SHEET)
    return {"paper_width_mm": paper_w, "paper_height_mm": paper_h, "label_width_mm": round(label_w, 2),
            "label_height_mm": round(label_h, 2), "scale": scale, "margin_mm": margin, "gutter_mm": gutter,
            "columns": cols, "rows": rows, "max_columns": max_cols, "max_rows": max_rows,
            "per_sheet": per_sheet, "crop_marks": bool(sheet.get("crop_marks", True)), "problem": problem}


def _slot_origins(layout: dict) -> list[tuple[float, float]]:
    """Top-left corner of each label on the sheet, in mm from the sheet's top-left, reading order."""
    step_x = layout["label_width_mm"] + layout["gutter_mm"]
    step_y = layout["label_height_mm"] + layout["gutter_mm"]
    return [(layout["margin_mm"] + c * step_x, layout["margin_mm"] + r * step_y)
            for r in range(layout["rows"]) for c in range(layout["columns"])]


def _crop_marks(c: rl_canvas.Canvas, left_mm: float, top_mm: float, layout: dict) -> None:
    """Corner marks just outside a label, so a guillotine has a line to follow."""
    w, h = layout["label_width_mm"], layout["label_height_mm"]
    paper_h = layout["paper_height_mm"]
    c.setStrokeColorCMYK(0, 0, 0, 1)
    c.setLineWidth(0.25)
    for x_mm in (left_mm, left_mm + w):
        for y_mm in (top_mm, top_mm + h):
            gap = CROP_MARK_GAP_MM * (1 if x_mm > left_mm else -1)
            c.line((x_mm + gap) * mm, (paper_h - y_mm) * mm, (x_mm + gap + CROP_MARK_LEN_MM * (1 if x_mm > left_mm else -1)) * mm,
                   (paper_h - y_mm) * mm)
            vgap = CROP_MARK_GAP_MM * (1 if y_mm > top_mm else -1)
            c.line(x_mm * mm, (paper_h - y_mm - vgap) * mm, x_mm * mm,
                   (paper_h - y_mm - vgap - CROP_MARK_LEN_MM * (1 if y_mm > top_mm else -1)) * mm)


def footprint_mm(size_mm: float, white_backing: bool = True) -> float:
    """Side of the square the SecureCode occupies on the artwork."""
    return size_mm * BLOCK_PER_PATTERN + (2 * QUIET_MM if white_backing else 0.0)
PT_PER_MM = mm


def _box(page: PageObject):
    """The page's trim box when it has one (where the printed piece is cut), else its media box."""
    box = page.trimbox if "/TrimBox" in page else page.mediabox
    return float(box.left), float(box.bottom), float(box.width), float(box.height)


def describe_pdf(path: str) -> list[dict]:
    """Page sizes in mm, from each page's trim box. Raises ValueError for anything unusable."""
    try:
        reader = PdfReader(path)
    except Exception as exc:
        raise ValueError("That file isn't a readable PDF") from exc
    if reader.is_encrypted:
        raise ValueError("The PDF is password-protected; export it without a password")
    if not reader.pages:
        raise ValueError("The PDF has no pages")
    if len(reader.pages) > MAX_PAGES:
        raise ValueError(f"Artwork PDFs can have at most {MAX_PAGES} pages")
    pages = []
    for page in reader.pages:
        if int(page.get("/Rotate", 0) or 0) % 360:
            raise ValueError("A page in this PDF is rotated. Export it with page rotation 0 so the SecureCode lands where you place it")
        left, bottom, width, height = _box(page)
        view = page.cropbox  # what PDF viewers, and the dashboard preview, show
        pages.append({"width_mm": round(width / PT_PER_MM, 2), "height_mm": round(height / PT_PER_MM, 2),
                      "trim_box": "/TrimBox" in page,
                      "view_width_mm": round(float(view.width) / PT_PER_MM, 2),
                      "view_height_mm": round(float(view.height) / PT_PER_MM, 2),
                      "trim_left_mm": round((left - float(view.left)) / PT_PER_MM, 2),
                      "trim_top_mm": round((float(view.top) - (bottom + height)) / PT_PER_MM, 2)})
    return pages


def validate_placement(placement: dict, pages: list[dict]) -> Optional[str]:
    """Why a placement can't be printed, or None when it's fine."""
    page = placement.get("page", 0)
    if not isinstance(page, int) or not 0 <= page < len(pages):
        return "Choose a page that exists in the artwork"
    if placement.get("size_mm") not in PATTERN_SIZES_MM:
        return "Pattern size must be 7.5 or 15 mm"
    if placement.get("rotation") not in ROTATIONS:
        return "Rotation must be 0, 90, 180 or 270 degrees"
    block = footprint_mm(placement["size_mm"], placement.get("white_backing", True))
    x, y = placement.get("x_mm"), placement.get("y_mm")
    if not isinstance(x, (int, float)) or not isinstance(y, (int, float)) or x < 0 or y < 0:
        return "Position must be at least 0 mm from the top-left edge"
    if x + block > pages[page]["width_mm"] + 1e-6 or y + block > pages[page]["height_mm"] + 1e-6:
        return (f"The SecureCode ({block:.1f} mm square, including its white margin) would run off the page: keep it within "
                f"{pages[page]['width_mm']} × {pages[page]['height_mm']} mm")

    qr_problem = _check_qr(placement, pages[page], block)
    if qr_problem:
        return qr_problem

    # The seal band is optional, and sized to the artwork rather than fixed.
    band = placement.get("seam")
    if band:
        bw, bh = band.get("width_mm"), band.get("height_mm")
        bx, by = band.get("x_mm"), band.get("y_mm")
        if not all(isinstance(v, (int, float)) for v in (bw, bh, bx, by)):
            return "The seal band needs a position and a size in mm"
        if bx < 0 or by < 0:
            return "The seal band must be at least 0 mm from the top-left edge"
        if bx + bw > pages[page]["width_mm"] + 1e-6 or by + bh > pages[page]["height_mm"] + 1e-6:
            return (f"The seal band would run off the page: keep it within "
                    f"{pages[page]['width_mm']} × {pages[page]['height_mm']} mm")
        too_small = seam_band.fits(bw, bh)
        if too_small:
            return too_small
        return band_clash(placement)
    return None


def _overlap(ax, ay, aw, ah, bx, by, bw, bh) -> bool:
    """Two boxes that only touch along an edge do not overlap. A joined QR touches the code, and its
    position is kept to a thousandth of a mm, so anything under two of those is touching."""
    eps = 2e-3
    return ax < bx + bw - eps and bx < ax + aw - eps and ay < by + bh - eps and by < ay + ah - eps


def joined_qr(placement: dict) -> dict:
    """Where a QR joined to the SecureCode sits, so the two print as one mark.

    The QR's white square touches the code's footprint on the chosen side and is centred on it. The
    code's 1 mm white margin and the QR's own quiet zone leave over 2 mm of paper between the two
    inks, which the grid reader needs beside each grid. The QR is as tall as the code block where
    that is at least the smallest QR that scans, and at most MAX_JOINED_QR_MM. It is never turned
    with the code: a QR reads at any angle."""
    backing = placement.get("white_backing", True)
    foot = footprint_mm(placement["size_mm"], backing)
    size = max(MIN_QR_MM, min(placement["size_mm"] * BLOCK_PER_PATTERN, MAX_JOINED_QR_MM))
    gap = 0.0 if backing else QUIET_MM
    x, y, centred = placement["x_mm"], placement["y_mm"], (foot - size) / 2
    qx, qy = {"left": (x - gap - size, y + centred), "right": (x + foot + gap, y + centred),
              "above": (x + centred, y - gap - size), "below": (x + centred, y + foot + gap)}[placement["qr"]["joined"]]
    return {"x_mm": round(qx, 3), "y_mm": round(qy, 3), "size_mm": round(size, 3)}


def _corner_box(size_mm: float) -> tuple[float, float, float]:
    """The corner QR's white square on an unturned code: its left and bottom edges, in mm to the right
    of and below the code block's top-left corner, and its side. It reaches past the block's top and
    right edges, so the bottom edge is what is fixed."""
    px = size_mm / matrix_label.PATTERN_PX
    module = size_mm * CORNER_INK_PER_PATTERN / CORNER_MODULES
    left = (matrix_label.PATTERN_PX + matrix_label.QUIET_PX) * px - module
    bottom = (matrix_label.PATTERN_RECT[1] - matrix_label.QUIET_PX) * px + module
    return left, bottom, (CORNER_MODULES + 2) * module


def corner_qr(placement: dict) -> dict:
    """Where the corner QR (with its white) lands on the artwork. It is part of the mark, so it turns
    with the code."""
    left, bottom, side = _corner_box(placement["size_mm"])
    block = placement["size_mm"] * BLOCK_PER_PATTERN
    dx, dy = left + side / 2 - block / 2, bottom - side / 2 - block / 2     # from the code's centre, y down
    for _ in range(int(placement.get("rotation") or 0) // 90):
        dx, dy = -dy, dx
    half = footprint_mm(placement["size_mm"], placement.get("white_backing", True)) / 2 - side / 2
    return {"x_mm": round(placement["x_mm"] + half + dx, 3), "y_mm": round(placement["y_mm"] + half + dy, 3),
            "size_mm": round(side, 3)}


def has_corner_qr(placement: dict) -> bool:
    return (placement.get("qr") or {}).get("joined") == CORNER


def short_link() -> str:
    """The link the corner QR carries. Raises ValueError when none is set, or when it would need a
    bigger QR than the corner holds (over 20 characters, or letters outside the compact QR alphabet)."""
    link = config.SHORT_LINK
    if not link:
        raise ValueError("The small corner QR needs the short scanner link (SHORT_LINK)")
    if len(link) > 20 or not all(ch in "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ $%*+-./:" for ch in link):
        raise ValueError("The short scanner link must be at most 20 characters, in capitals, to fit the corner QR")
    return link


@lru_cache(maxsize=4)
def _corner_rows(link: str) -> tuple:
    """The corner QR's rows of dark (True) and light squares. Every label carries the same link, so they are
    worked out once and not for each label."""
    from reportlab.graphics.barcode.qr import QrCodeWidget

    qr = QrCodeWidget(link, barLevel="M", barBorder=0).qr
    qr.make()
    count = qr.getModuleCount()
    if count != CORNER_MODULES:
        raise ValueError("The short scanner link doesn't fit the corner QR")
    return tuple(tuple(bool(qr.isDark(row, col)) for col in range(count)) for row in range(count))


def draw_corner_qr(c: rl_canvas.Canvas, left_pt: float, bottom_pt: float, size_mm: float) -> None:
    """The small QR in the corner of a code drawn with its bottom-left corner at (left_pt, bottom_pt).
    Drawn in the code's own frame, so it turns with it."""
    rows = _corner_rows(short_link())
    count = len(rows)
    left, bottom, side = _corner_box(size_mm)
    module = side / (count + 2)
    x0 = left_pt + left * mm
    y0 = bottom_pt + (size_mm * BLOCK_PER_PATTERN - bottom) * mm
    c.setFillColorCMYK(0, 0, 0, 0)
    c.rect(x0, y0, side * mm, side * mm, stroke=0, fill=1)
    c.setFillColorCMYK(0, 0, 0, 1)
    # Dark modules side by side are one rect: no hairline seams between them.
    for row in range(count):
        y = y0 + (count - row) * module * mm
        start = None
        for col in range(count + 1):
            dark = col < count and rows[row][col]
            if dark and start is None:
                start = col
            elif not dark and start is not None:
                c.rect(x0 + (start + 1) * module * mm, y, (col - start) * module * mm, module * mm, stroke=0, fill=1)
                start = None


def resolved_qr(placement: dict) -> Optional[dict]:
    """The QR's position and size as printed: worked out from the code for a joined QR (whatever
    numbers were stored with it), as placed for a free one, None when the label has no QR."""
    qr = placement.get("qr")
    if not qr:
        return None
    if qr.get("joined") == CORNER:
        # It always opens the scanner: the label's own address is too long for a QR this small.
        return {**qr, "link": "common", **corner_qr(placement)}
    if qr.get("joined") in JOIN_SIDES:
        return {**qr, **joined_qr(placement)}
    return qr


def with_resolved_qr(placement: dict) -> dict:
    """The placement as it should be stored: a joined QR carries the position the server worked out."""
    return {**placement, "qr": resolved_qr(placement)} if placement.get("qr") else placement


def _check_qr(placement: dict, page: dict, block: float) -> Optional[str]:
    """Why the QR can't be printed where it is placed, or None when it is fine (or absent)."""
    qr = placement.get("qr")
    if not qr:
        return None
    joined = qr.get("joined")
    if joined is not None and joined != CORNER and joined not in JOIN_SIDES:
        return "A joined QR code sits left, right, above or below the SecureCode, or in its corner"
    if qr.get("link", "label") not in QR_LINKS:
        return "A QR code opens either this label's own page or the scanner"
    qr = resolved_qr(placement)
    x, y, size = qr.get("x_mm"), qr.get("y_mm"), qr.get("size_mm")
    if not all(isinstance(v, (int, float)) for v in (x, y, size)):
        return "The QR code needs a position and a size in mm"
    if size < MIN_QR_MM and joined != CORNER:
        return f"The QR code must be at least {MIN_QR_MM:g} mm: smaller ones don't scan reliably once printed"
    if x < 0 or y < 0 or x + size > page["width_mm"] + 1e-6 or y + size > page["height_mm"] + 1e-6:
        if joined == CORNER:
            return (f"The small QR in the SecureCode's corner reaches just past the code, and would run off the page: "
                    f"move the SecureCode away from the edge (the page is {page['width_mm']} × {page['height_mm']} mm)")
        if joined:
            return (f"The QR code joined on that side would run off the page: move the SecureCode, or join the QR "
                    f"on another side (the page is {page['width_mm']} × {page['height_mm']} mm)")
        return f"The QR code would run off the page: keep it within {page['width_mm']} × {page['height_mm']} mm"
    if joined != CORNER and _overlap(x, y, size, size, placement["x_mm"], placement["y_mm"], block, block):
        return "The QR code would print on top of the SecureCode: move one of them apart"
    band = placement.get("seam")
    if band and _overlap(x, y, size, size, band["x_mm"], band["y_mm"], band["width_mm"], band["height_mm"]):
        return "The QR code would print on top of the seal band: move one of them apart"
    return None


# What a QR may open: the label's own page (a different QR on every label, carrying its token), or
# simply the TrueScan scanner (the same QR on every label: no token, nothing to secure, nothing counted).
QR_LINKS = ("label", "common")
COMMON_PATH = "/shop/scan"


def common_link(base: Optional[str] = None) -> str:
    """The plain link a common QR carries: the shopper app's scanner. Kept in lower case, because the
    web server's paths are case-sensitive (only /q/<token> is matched either way)."""
    return f"{(base or config.VERIFY_BASE_URL).rstrip('/')}{COMMON_PATH}"


def qr_text(token: str, base: Optional[str] = None) -> str:
    """What the QR encodes. Upper-case, so it fits the compact alphanumeric QR mode: smaller
    modules at the same size, which reads better. The verification server must treat the host and
    the /Q/ path case-insensitively (tokens themselves are already upper-case)."""
    return f"{(base or config.VERIFY_BASE_URL).rstrip('/')}/Q/{token}".upper()


def draw_qr(c: rl_canvas.Canvas, token: str, left_pt: float, bottom_pt: float, size_mm: float,
            base: Optional[str] = None) -> None:
    """A QR for `token` in a white square, `size_mm` across including its quiet zone."""
    draw_qr_text(c, qr_text(token, base), left_pt, bottom_pt, size_mm)


@lru_cache(maxsize=4)
def _qr_drawing(text: str, size_pt: float):
    """The QR for `text`, ready to draw. The link to the scanner is the same on every label of a run, so its QR is
    worked out once: that is the slow part, and a run of 100 labels with a QR took over a minute."""
    from reportlab.graphics.barcode.qr import QrCodeWidget
    from reportlab.graphics.shapes import Drawing
    from reportlab.lib.colors import CMYKColor

    widget = QrCodeWidget(text, barLevel="M", barBorder=4, barFillColor=CMYKColor(0, 0, 0, 1))
    x0, y0, x1, y1 = widget.getBounds()
    drawing = Drawing(size_pt, size_pt, transform=[size_pt / (x1 - x0), 0, 0, size_pt / (y1 - y0), 0, 0])
    drawing.add(widget.draw())
    return drawing


def draw_qr_text(c: rl_canvas.Canvas, text: str, left_pt: float, bottom_pt: float, size_mm: float) -> None:
    """A QR carrying `text` in a white square, `size_mm` across including its quiet zone."""
    from reportlab.graphics import renderPDF

    size_pt = size_mm * mm
    c.saveState()
    c.setFillColorCMYK(0, 0, 0, 0)   # paper white under the code, so it reads on any artwork
    c.rect(left_pt, bottom_pt, size_pt, size_pt, stroke=0, fill=1)
    renderPDF.draw(_qr_drawing(text, size_pt), c, left_pt, bottom_pt)
    c.restoreState()


def _draw_label_qr(c: rl_canvas.Canvas, pattern: dict, qr: dict, left_pt: float, top_pt: float) -> None:
    """The QR for one label at a placement whose top-left is (left_pt, top_pt) on the canvas."""
    if qr.get("link") == "common":
        # The same plain link on every label: it opens the scanner, which reads the SecureCode.
        base = PROOF_VERIFY_BASE if pattern.get("proof") else None
        if base is None and not config.VERIFY_BASE_URL:
            raise ValueError("The verification address isn't set up yet (VERIFY_BASE_URL)")
        draw_qr_text(c, common_link(base), left_pt, top_pt - qr["size_mm"] * mm, qr["size_mm"])
        return
    token = pattern.get("token")
    if not token:
        raise ValueError("This label has no QR token (it was made before QR codes existed), so a placement "
                         "with a QR can't be printed for it")
    base = PROOF_VERIFY_BASE if pattern.get("proof") else None
    if base is None and not config.VERIFY_BASE_URL:
        raise ValueError("The verification address isn't set up yet (VERIFY_BASE_URL)")
    draw_qr(c, token, left_pt, top_pt - qr["size_mm"] * mm, qr["size_mm"], base)


def band_clash(placement: dict) -> Optional[str]:
    """Why the band and the SecureCode can't both be printed, or None when they sit clear.

    Printed over each other neither reads: the bars break up the code's quiet zone, and the
    code hides the bars the seal check measures. Checked again at print time, because a
    placement is only validated when it is saved.
    """
    band = placement.get("seam")
    if not band:
        return None
    block = footprint_mm(placement["size_mm"], placement.get("white_backing", True))
    x, y = placement["x_mm"], placement["y_mm"]
    if (x < band["x_mm"] + band["width_mm"] and band["x_mm"] < x + block
            and y < band["y_mm"] + band["height_mm"] and band["y_mm"] < y + block):
        return "The SecureCode would print on top of the seal band: move one of them apart"
    return None


def draw_secure_code(c: rl_canvas.Canvas, seed: int, pattern_png: str, left_pt: float, bottom_pt: float, size_mm: float) -> None:
    """Draw one SecureCode with its bottom-left corner at (left_pt, bottom_pt). Mirrors the Pattern + Matrix PDF."""
    import cv2

    share_a, share_b = split_seed_for_dm(seed)
    top_dm_img, top_dm_mods = generate_cropped_dm(share_a)
    right_dm_img, right_dm_mods = generate_cropped_dm(share_b)
    pat = 512
    layout_px = calculate_auth_block_layout(pat, int(0.5 * pat / 7.5), top_dm_img, right_dm_img,
                                            top_dm_modules=top_dm_mods, right_dm_modules=right_dm_mods)
    pw_px = layout_px["pattern_rect"][2]
    qx_px = layout_px["right_dm_rect"][0] - pw_px
    scale = (size_mm * mm) / pw_px
    layout = calculate_auth_block_layout(pw_px, qx_px, top_dm_img, right_dm_img,
                                         top_dm_modules=top_dm_mods, right_dm_modules=right_dm_mods)
    auth_h = layout["auth_h"]

    px, py, pw, ph = layout["pattern_rect"]
    c.drawImage(ImageReader(pattern_png), left_pt + px * scale, bottom_pt + (auth_h - py - ph) * scale,
                width=pw * scale, height=ph * scale)

    def draw_dm(dm_img, bx, by, bw, bh, num_modules, label):
        """Modules as vector rects. Neighbours sharing a colour are drawn as one rect: same result,
        a fraction of the drawing operations (a code holds a few thousand modules)."""
        rows, cols = dm_img.shape
        mod_w, mod_h = bw / cols, bh / rows
        colored = dm_color_config.DM_COLOR_MODE == "colored"
        m_rows, m_cols = num_modules
        block_h, block_w = max(rows // m_rows, 1), max(cols // m_cols, 1)
        if not colored:
            c.setFillColorRGB(0, 0, 0)
        for r in range(rows):
            y = bottom_pt + (auth_h - (by + r * mod_h) - mod_h) * scale
            run_start, run_colour = None, None
            for col in range(cols + 1):
                dark = col < cols and dm_img[r, col] < 128
                colour = None
                if dark and colored:
                    colour = dm_color_config.dark_color_for_module(r // block_h, col // block_w, seed=label)
                if run_start is not None and (not dark or colour != run_colour):
                    if colored and run_colour is not None:
                        c.setFillColorRGB(*(v / 255.0 for v in run_colour))
                    c.rect(left_pt + (bx + run_start * mod_w) * scale, y,
                           (col - run_start) * mod_w * scale, mod_h * scale, stroke=0, fill=1)
                    run_start, run_colour = None, None
                if dark and run_start is None:
                    run_start, run_colour = col, colour

    tx, ty, tw, th = layout["top_dm_rect"]
    draw_dm(top_dm_img, tx, ty, tw, th, top_dm_mods, "top")
    rot = cv2.rotate(right_dm_img, cv2.ROTATE_90_CLOCKWISE)
    rx, ry, rw, rh = layout["right_dm_rect"]
    draw_dm(rot, rx, ry, rw, rh, (right_dm_mods[1], right_dm_mods[0]), "right")


def draw_matrix_code(c: rl_canvas.Canvas, grids, pattern_png: str, left_pt: float, bottom_pt: float, size_mm: float) -> None:
    """Draw one colour-matrix SecureCode (NH-C1) with its bottom-left corner at (left_pt, bottom_pt):
    the pattern, and both grid blocks as solid-ink vector rects (see matrix_label)."""
    scale = (size_mm * mm) / matrix_label.PATTERN_PX
    auth = matrix_label.AUTH_PX
    px, py, pw, ph = matrix_label.PATTERN_RECT
    c.drawImage(ImageReader(pattern_png), left_pt + px * scale, bottom_pt + (auth - py - ph) * scale,
                width=pw * scale, height=ph * scale)
    size = matrix_label.MODULE_PX
    inks = {(x, y): ink for x, y, ink in matrix_label.modules(*grids)}
    # Neighbours in a row with the same ink are drawn as one rect: no hairline seams between them.
    for y in sorted({y for _, y in inks}):
        row = sorted(x for x, yy in inks if yy == y)
        start = prev = row[0]
        for x in row[1:] + [None]:
            if x is not None and x == prev + size and inks[(x, y)] == inks[(start, y)]:
                prev = x
                continue
            c.setFillColorCMYK(*matrix_label.CMYK[inks[(start, y)]])
            c.rect(left_pt + start * scale, bottom_pt + (auth - y - size) * scale,
                   (prev - start + size) * scale, size * scale, stroke=0, fill=1)
            if x is not None:
                start = prev = x


def draw_code(c: rl_canvas.Canvas, pattern: dict, pattern_png: str, left_pt: float, bottom_pt: float, size_mm: float) -> None:
    """Draw a label's SecureCode in whichever form the label was issued: classic or colour matrix."""
    if matrix_keys.is_matrix(pattern):
        draw_matrix_code(c, matrix_keys.grids(int(pattern["seed"]), pattern["matrix_key_version"]),
                         pattern_png, left_pt, bottom_pt, size_mm)
    else:
        draw_secure_code(c, pattern["seed"], pattern_png, left_pt, bottom_pt, size_mm)


def _overlay_page(page: PageObject, placement: dict, pattern: dict, pattern_png: str) -> PageObject:
    """A transparent page, the same size as `page`, carrying one SecureCode at the placement."""
    media_w, media_h = float(page.mediabox.width), float(page.mediabox.height)
    box_left, box_bottom, _, box_h = _box(page)
    size_mm = placement["size_mm"]
    backing = placement.get("white_backing", True)
    foot_pt = footprint_mm(size_mm, backing) * mm
    code_pt = size_mm * BLOCK_PER_PATTERN * mm
    left = box_left - float(page.mediabox.left) + placement["x_mm"] * mm
    top = box_bottom - float(page.mediabox.bottom) + box_h - placement["y_mm"] * mm
    buffer = io.BytesIO()
    c = rl_canvas.Canvas(buffer, pagesize=(media_w, media_h))
    c.saveState()
    c.translate(left + foot_pt / 2, top - foot_pt / 2)
    c.rotate(-placement["rotation"])  # clockwise, as shown on screen
    if backing:
        c.setFillColorCMYK(0, 0, 0, 0)  # paper white: knocks out the artwork under the code
        c.rect(-foot_pt / 2, -foot_pt / 2, foot_pt, foot_pt, stroke=0, fill=1)
    draw_code(c, pattern, pattern_png, -code_pt / 2, -code_pt / 2, size_mm)
    if has_corner_qr(placement):
        draw_corner_qr(c, -code_pt / 2, -code_pt / 2, size_mm)
    c.restoreState()

    qr = None if has_corner_qr(placement) else resolved_qr(placement)
    if qr:
        _draw_label_qr(c, pattern, qr, box_left - float(page.mediabox.left) + qr["x_mm"] * mm,
                       box_bottom - float(page.mediabox.bottom) + box_h - qr["y_mm"] * mm)

    # The seal band, when the artwork carries one. Same on every label — it asks whether the
    # pack has been opened, which has nothing to do with which label this is.
    band = placement.get("seam")
    if band:
        seam_band.draw_seam_band(
            c,
            box_left - float(page.mediabox.left) + band["x_mm"] * mm,
            box_bottom - float(page.mediabox.bottom) + box_h - (band["y_mm"] + band["height_mm"]) * mm,
            band["width_mm"],
            band["height_mm"],
        )

    c.showPage()
    c.save()
    buffer.seek(0)
    return PdfReader(buffer).pages[0]


def _pattern_png(workdir: str, pattern: dict) -> str:
    """Rebuild a label's pattern image from its seed (the image is deterministic, so it isn't stored).
    A colour-matrix label's pattern comes from its keyed matrix seed, not from the label ID."""
    seed = (matrix_keys.pattern_seed(int(pattern["seed"]), pattern["matrix_key_version"])
            if matrix_keys.is_matrix(pattern) else pattern["seed"])
    result = generate_pattern(output_dir=workdir, seed=seed, serial_number=pattern.get("serial_number", ""),
                              pattern_size=pattern.get("pattern_size", 512), block_size=pattern.get("block_size", 16))
    return result["filepath"]


def _pattern_pngs(workdir: str, patterns: list) -> list:
    """Every unit's pattern image, built in parallel."""
    if len(patterns) == 1:
        return [_pattern_png(workdir, patterns[0])]
    with ThreadPoolExecutor(max_workers=min(4, len(patterns))) as pool:
        return list(pool.map(lambda p: _pattern_png(workdir, p), patterns))


def build_sheet_pdf(artwork_path: str, placement: dict, sheet: dict, patterns: Iterable[dict]) -> str:
    """Sheets of labels: the artwork placed once per slot, each with its own SecureCode.

    Labels may be scaled to fit more per sheet; the codes are drawn at their exact placed size
    on top, so pattern quality and code size never change with the layout.
    """
    reader = PdfReader(artwork_path)
    source = reader.pages[placement["page"]] if placement["page"] < len(reader.pages) else reader.pages[0]
    page_info = describe_pdf(artwork_path)[placement["page"]]
    layout = sheet_layout(sheet, page_info, placement)
    if layout["problem"]:
        raise ValueError(layout["problem"])
    origins = _slot_origins(layout)
    per_sheet = len(origins)
    paper_pt = (layout["paper_width_mm"] * mm, layout["paper_height_mm"] * mm)
    scale = layout["scale"]
    trim_left, trim_bottom, _, trim_h = _box(source)
    size_mm = placement["size_mm"]
    backing = placement.get("white_backing", True)
    foot_pt = footprint_mm(size_mm, backing) * mm
    code_pt = size_mm * BLOCK_PER_PATTERN * mm

    band = placement.get("seam")
    if band:
        shrunk = seam_band.fits(band["width_mm"] * scale, band["height_mm"] * scale)
        if shrunk:
            raise ValueError(f"At {round(scale * 100)}% on this sheet, {shrunk[0].lower()}{shrunk[1:]}")
        clash = band_clash(placement)
        if clash:
            raise ValueError(clash)

    writer = PdfWriter()
    units = list(patterns)
    with tempfile.TemporaryDirectory(dir=config.DATA_DIR) as workdir:
        for start in range(0, len(units), per_sheet):
            batch = units[start:start + per_sheet]
            page = PageObject.create_blank_page(width=paper_pt[0], height=paper_pt[1])
            buffer = io.BytesIO()
            c = rl_canvas.Canvas(buffer, pagesize=paper_pt)
            pngs = _pattern_pngs(workdir, batch)
            for slot, pattern in enumerate(batch):
                left_mm, top_mm = origins[slot]
                # The artwork itself: placed by transform, never re-rendered.
                dx = left_mm * mm - trim_left * scale
                dy = (layout["paper_height_mm"] - top_mm - layout["label_height_mm"]) * mm - trim_bottom * scale
                page.merge_transformed_page(source, Transformation().scale(scale).translate(dx, dy))
                # The code: exact size, wherever the artwork put its spot.
                png = pngs[slot]
                code_left = (left_mm + placement["x_mm"] * scale) * mm
                code_top = (layout["paper_height_mm"] - top_mm - placement["y_mm"] * scale) * mm
                c.saveState()
                c.translate(code_left + foot_pt / 2, code_top - foot_pt / 2)
                c.rotate(-placement["rotation"])
                if backing:
                    c.setFillColorCMYK(0, 0, 0, 0)
                    c.rect(-foot_pt / 2, -foot_pt / 2, foot_pt, foot_pt, stroke=0, fill=1)
                draw_code(c, pattern, png, -code_pt / 2, -code_pt / 2, size_mm)
                if has_corner_qr(placement):
                    draw_corner_qr(c, -code_pt / 2, -code_pt / 2, size_mm)
                c.restoreState()
                qr = None if has_corner_qr(placement) else resolved_qr(placement)
                if qr:
                    _draw_label_qr(c, pattern, qr, (left_mm + qr["x_mm"] * scale) * mm,
                                   (layout["paper_height_mm"] - top_mm - qr["y_mm"] * scale) * mm)
                # The seal band is artwork, not a fixed-size security element, so it scales
                # with the label. The measurement is scale-free — slip is read against the
                # bar pitch — so a scaled band still reads; `fits` guards it getting too small.
                if band:
                    seam_band.draw_seam_band(
                        c,
                        (left_mm + band["x_mm"] * scale) * mm,
                        (layout["paper_height_mm"] - top_mm - (band["y_mm"] + band["height_mm"]) * scale) * mm,
                        band["width_mm"] * scale,
                        band["height_mm"] * scale,
                    )
                os.remove(png)
                if layout["crop_marks"]:
                    _crop_marks(c, left_mm, top_mm, layout)
            c.showPage()
            c.save()
            buffer.seek(0)
            page.merge_page(PdfReader(buffer).pages[0])
            writer.add_page(page)
    out = tempfile.NamedTemporaryFile(suffix=".pdf", delete=False, dir=config.DATA_DIR)
    out.close()
    with open(out.name, "wb") as fh:
        writer.write(fh)
    return out.name


def build_print_pdf(artwork_path: str, placement: dict, patterns: Iterable[dict]) -> str:
    """One PDF: for each label, every artwork page, with its SecureCode on the placement page."""
    clash = band_clash(placement)
    if clash:
        raise ValueError(clash)
    reader = PdfReader(artwork_path)
    writer = PdfWriter()
    with tempfile.TemporaryDirectory(dir=config.DATA_DIR) as workdir:
        units = list(patterns)
        for pattern, png in zip(units, _pattern_pngs(workdir, units)):
            for index, source in enumerate(reader.pages):
                # A fresh page per unit (so one unit's code never leaks into another's), with the
                # artwork's own geometry: same media box origin, trim/bleed/crop/art boxes.
                page = PageObject.create_blank_page(width=source.mediabox.width, height=source.mediabox.height)
                page.mediabox = RectangleObject(source.mediabox)
                page.merge_page(source)
                if index == placement["page"]:
                    page.merge_translated_page(_overlay_page(source, placement, pattern, png),
                                               float(source.mediabox.left), float(source.mediabox.bottom))
                for name in ("/TrimBox", "/BleedBox", "/ArtBox", "/CropBox"):
                    if name in source:
                        page[NameObject(name)] = RectangleObject(getattr(source, name[1:].lower()))
                writer.add_page(page)
            os.remove(png)
    out = tempfile.NamedTemporaryFile(suffix=".pdf", delete=False, dir=config.DATA_DIR)
    out.close()
    with open(out.name, "wb") as fh:
        writer.write(fh)
    return out.name
