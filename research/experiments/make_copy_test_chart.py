"""Copy test chart TC-1: candidate anti-copy features on one A4 sheet.

Print it at 100 % on the production printer, photocopy the print, photograph both. Every raster
patch is drawn dot for dot at 600 dpi, so one image pixel is one printer dot on a 600 dpi printer
(2 x 2 dots at 1200 dpi) and the printer driver has nothing left to halftone.

Tiles (one close-up photo each):
  T1, T2  keyed random black-and-white patterns, 7.5 mm and 10 mm, symbols of 1, 2, 3, 4 and 6 dots
  T7      the 3-dot and 4-dot patterns again with other seeds (seed-to-seed spread, wrong-key score)
  T3      tone ladder: the same ink coverage drawn as single dots (top row) and as clusters (bottom)
  T4      hidden screen: single dots inside the word or the keyed blocks, clusters outside
  T5      colour: black-only grey against RGB grey, solid and half-strength colours
  T6      line gratings of 2, 4, 6 and 8 dot period, to see what each device resolves

Run:  backend/.venv/Scripts/python research/experiments/make_copy_test_chart.py [out_dir]
Writes copy-test-chart-TC1.pdf and copy-test-chart-TC1.json (what each patch is, and where).
"""
import hashlib
import json
import os
import sys

import numpy as np
from PIL import Image, ImageDraw, ImageFont
from reportlab.lib.utils import ImageReader
from reportlab.pdfgen import canvas

DPI = 600
PAGE_W_MM, PAGE_H_MM = 210.0, 297.0
FRAME, GAP = 6, 6          # dots: black frame round a random pattern, white gap inside it
TONE_FRAME, TONE_GAP = 3, 3
BAYER_N, CLUSTER_N = 8, 16  # single-dot screen period and cluster screen period, in dots
TONE_STEPS = (1, 2, 4, 6, 8, 12, 16, 32, 48, 56, 60, 62)   # ink coverage in 64ths


def dots(mm: float) -> int:
    return int(round(mm / 25.4 * DPI))


def mm_of(d: int) -> float:
    return d / DPI * 25.4


def seed_of(name: str) -> int:
    return int.from_bytes(hashlib.sha256(f"TC1:{name}".encode()).digest()[:4], "big")


def random_bits(name: str, n_sym: int) -> np.ndarray:
    """The keyed pattern of a patch: 1 is a black symbol. The analysis rebuilds it from the name."""
    return np.random.default_rng(seed_of(name)).integers(0, 2, (n_sym, n_sym), dtype=np.uint8)


def random_patch(name: str, size_mm: float, n: int) -> np.ndarray:
    """A random pattern of n x n dot symbols inside a black frame. 0 is ink, 255 is paper."""
    n_sym = dots(size_mm) // n
    inner = np.kron(random_bits(name, n_sym), np.ones((n, n), np.uint8))
    side = inner.shape[0] + 2 * (FRAME + GAP)
    img = np.zeros((side, side), np.uint8)
    img[FRAME:-FRAME, FRAME:-FRAME] = 255
    img[FRAME + GAP:FRAME + GAP + inner.shape[0], FRAME + GAP:FRAME + GAP + inner.shape[1]] = np.where(inner == 1, 0, 255)
    return img


def _bayer(n: int) -> np.ndarray:
    m = np.array([[0]])
    while m.shape[0] < n:
        m = np.block([[4 * m, 4 * m + 2], [4 * m + 3, 4 * m + 1]])
    return m


def _cluster(n: int) -> np.ndarray:
    """Rank of each dot of an n x n cell by distance from the cell centre: a growing round cluster."""
    yy, xx = np.mgrid[0:n, 0:n]
    dist = (yy - (n - 1) / 2) ** 2 + (xx - (n - 1) / 2) ** 2
    rank = np.empty(n * n, int)
    rank[np.argsort(dist.ravel(), kind="stable")] = np.arange(n * n)
    return rank.reshape(n, n)


def screen(shape: tuple, k64: int, fine: bool) -> np.ndarray:
    """Ink mask (True is ink) at k64/64 coverage: scattered single dots, or one cluster per 16 x 16 cell."""
    yy, xx = np.mgrid[0:shape[0], 0:shape[1]]
    if fine:
        return _bayer(BAYER_N)[yy % BAYER_N, xx % BAYER_N] < k64
    return _cluster(CLUSTER_N)[yy % CLUSTER_N, xx % CLUSTER_N] < k64 * (CLUSTER_N * CLUSTER_N // 64)


def framed(ink: np.ndarray) -> np.ndarray:
    side_y, side_x = ink.shape[0] + 2 * (TONE_FRAME + TONE_GAP), ink.shape[1] + 2 * (TONE_FRAME + TONE_GAP)
    img = np.zeros((side_y, side_x), np.uint8)
    img[TONE_FRAME:-TONE_FRAME, TONE_FRAME:-TONE_FRAME] = 255
    o = TONE_FRAME + TONE_GAP
    img[o:o + ink.shape[0], o:o + ink.shape[1]] = np.where(ink, 0, 255)
    return img


def tone_patch(size_mm: float, k64: int, fine: bool) -> np.ndarray:
    side = dots(size_mm) - 2 * (TONE_FRAME + TONE_GAP)
    side -= side % CLUSTER_N                      # whole screen cells, so both rows hold the same ink
    return framed(screen((side, side), k64, fine))


def _font(px: int):
    for path in (r"C:\Windows\Fonts\arialbd.ttf", "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf"):
        if os.path.exists(path):
            return ImageFont.truetype(path, px)
    return ImageFont.load_default()


def hidden_patch(w_mm: float, h_mm: float, k64: int, mask: np.ndarray) -> np.ndarray:
    """Same ink coverage everywhere: single dots where the mask is set, clusters elsewhere."""
    h, w = mask.shape
    return framed(np.where(mask, screen((h, w), k64, True), screen((h, w), k64, False)))


def word_mask(w_mm: float, h_mm: float, word: str = "COPY") -> np.ndarray:
    w = dots(w_mm) - 2 * (TONE_FRAME + TONE_GAP)
    h = dots(h_mm) - 2 * (TONE_FRAME + TONE_GAP)
    w, h = w - w % CLUSTER_N, h - h % CLUSTER_N
    img = Image.new("L", (w, h), 0)
    draw = ImageDraw.Draw(img)
    font = _font(int(h * 0.78))
    box = draw.textbbox((0, 0), word, font=font)
    draw.text(((w - (box[2] - box[0])) / 2 - box[0], (h - (box[3] - box[1])) / 2 - box[1]), word, fill=255, font=font)
    return np.array(img) > 127


def block_mask(name: str, size_mm: float, blocks: int = 8) -> np.ndarray:
    side = dots(size_mm) - 2 * (TONE_FRAME + TONE_GAP)
    side -= side % (CLUSTER_N * 2)
    cell = side // blocks - (side // blocks) % CLUSTER_N
    bits = random_bits(name, blocks)
    return np.kron(bits, np.ones((cell, cell), np.uint8)).astype(bool)


def grating_patch(size_mm: float, period: int, vertical: bool) -> np.ndarray:
    side = dots(size_mm) - 2 * (TONE_FRAME + TONE_GAP)
    side -= side % period
    yy, xx = np.mgrid[0:side, 0:side]
    return framed(((xx if vertical else yy) % period) < period // 2)


class Sheet:
    def __init__(self, path: str):
        self.c = canvas.Canvas(path, pagesize=(PAGE_W_MM / 25.4 * 72, PAGE_H_MM / 25.4 * 72))
        self.c.setTitle("Copy test chart TC-1")
        self.patches = []

    def _xy(self, x_mm: float, y_mm: float, h_dots: int) -> tuple:
        """PDF position of a raster whose top-left is at (x, y) mm from the page's top-left, on the dot grid."""
        x = dots(x_mm) / DPI * 72
        y = (dots(PAGE_H_MM) - dots(y_mm) - h_dots) / DPI * 72
        return x, y

    def raster(self, name: str, tile: str, kind: str, img: np.ndarray, x_mm: float, y_mm: float,
               caption_drop: float = 0.0, **info) -> float:
        """`caption_drop` moves the caption further below the patch, to leave clear paper under it."""
        h, w = img.shape
        x, y = self._xy(x_mm, y_mm, h)
        self.c.drawImage(ImageReader(Image.fromarray(img, "L")), x, y, width=w / DPI * 72, height=h / DPI * 72)
        self._caption(name, x_mm, y_mm + mm_of(h) + caption_drop)
        self.patches.append({"id": name, "tile": tile, "kind": kind, "x_mm": round(mm_of(dots(x_mm)), 4),
                             "y_mm": round(mm_of(dots(y_mm)), 4), "w_dots": w, "h_dots": h,
                             "ink_fraction": round(float((img[TONE_FRAME + TONE_GAP:-(TONE_FRAME + TONE_GAP),
                                                             TONE_FRAME + TONE_GAP:-(TONE_FRAME + TONE_GAP)] == 0).mean()), 4),
                             **info})
        return mm_of(w)

    def fill(self, name: str, tile: str, x_mm: float, y_mm: float, size_mm: float, setter, **info) -> float:
        self.c.saveState()
        setter(self.c)
        self.c.rect(x_mm / 25.4 * 72, (PAGE_H_MM - y_mm - size_mm) / 25.4 * 72, size_mm / 25.4 * 72, size_mm / 25.4 * 72,
                    stroke=0, fill=1)
        self.c.restoreState()
        self._caption(name, x_mm, y_mm + size_mm)
        self.patches.append({"id": name, "tile": tile, "kind": "colour", "x_mm": x_mm, "y_mm": y_mm,
                             "size_mm": size_mm, **info})
        return size_mm

    def _caption(self, text: str, x_mm: float, y_mm: float) -> None:
        self.c.setFillGray(0)
        self.c.setFont("Helvetica", 4.2)
        self.c.drawString(x_mm / 25.4 * 72, (PAGE_H_MM - y_mm - 1.7) / 25.4 * 72, text)

    def text(self, text: str, x_mm: float, y_mm: float, size: float = 7, bold: bool = False) -> None:
        self.c.setFillGray(0)
        self.c.setFont("Helvetica-Bold" if bold else "Helvetica", size)
        self.c.drawString(x_mm / 25.4 * 72, (PAGE_H_MM - y_mm) / 25.4 * 72, text)

    def ruler(self, x_mm: float, y_mm: float) -> None:
        mm = 72 / 25.4
        self.c.setLineWidth(0.4)
        self.c.line(x_mm * mm, (PAGE_H_MM - y_mm) * mm, (x_mm + 100) * mm, (PAGE_H_MM - y_mm) * mm)
        for t in range(0, 101, 10):
            self.c.line((x_mm + t) * mm, (PAGE_H_MM - y_mm) * mm, (x_mm + t) * mm, (PAGE_H_MM - y_mm - 2) * mm)


def tone_tile(s: "Sheet", x0: float, y: float) -> None:
    s.text("T3  tone ladder: single dots (top) and clusters (bottom), same ink", x0, y, 7, bold=True)
    x = x0
    for k in TONE_STEPS:
        w = s.raster(f"B-f{k}", "T3", "tone", tone_patch(5.5, k, True), x, y + 2, k64=k, fine=True)
        s.raster(f"B-c{k}", "T3", "tone", tone_patch(5.5, k, False), x, y + 10.5, k64=k, fine=False)
        x += w + 1.7


def grating_tile(s: "Sheet", x0: float, y: float) -> None:
    s.text("T6  line gratings: period 2 / 4 / 6 / 8 dots, upright then flat", x0, y, 7, bold=True)
    x = x0
    for vertical in (True, False):
        for p in (2, 4, 6, 8):
            name = f"F-{'v' if vertical else 'h'}{p}"
            x += s.raster(name, "T6", "grating", grating_patch(5.5, p, vertical), x, y + 2, period_dots=p,
                          vertical=vertical) + 2.5


def hidden_tile(s: "Sheet", x0: float, y: float) -> None:
    s.text("T4  hidden screen: single dots inside, clusters outside, same ink", x0, y, 7, bold=True)
    yy = y + 2
    for k in (8, 12, 16):
        s.raster(f"C-word-k{k}", "T4", "hidden", hidden_patch(24, 10, k, word_mask(24, 10)), x0, yy, k64=k, mask="COPY")
        name = f"C-key-k{k}"
        s.raster(name, "T4", "hidden", hidden_patch(10, 10, k, block_mask(name, 10)), x0 + 28, yy, k64=k,
                 mask="blocks", blocks=8, seed=seed_of(name))
        yy += 13.5


def build_b(out_dir: str) -> str:
    """The tiles that fell off the first print (T3, T4, T6), moved into the top 80 mm of the page."""
    pdf = os.path.join(out_dir, "copy-test-chart-TC1b.pdf")
    s = Sheet(pdf)
    s.c.setTitle("Copy test chart TC-1b")
    left, right = 12.0, 110.0
    s.text("Copy test chart TC-1b", left, 12, 12, bold=True)
    s.text("Print at 100 % (Actual size), best quality, plain white paper. Do not use Fit to page.", left, 17)
    s.text("Check: the line below must measure exactly 100 mm. Photograph each tile close up, in focus.", left, 21)
    s.ruler(left, 25)
    tone_tile(s, left, 34)
    grating_tile(s, left, 60)
    hidden_tile(s, right, 34)
    s.c.showPage()
    s.c.save()
    with open(os.path.join(out_dir, "copy-test-chart-TC1b.json"), "w", encoding="utf-8") as f:
        json.dump({"chart": "TC-1b", "dpi": DPI, "page_mm": [PAGE_W_MM, PAGE_H_MM], "patches": s.patches}, f, indent=1)
    return pdf


def build(out_dir: str) -> str:
    pdf = os.path.join(out_dir, "copy-test-chart-TC1.pdf")
    s = Sheet(pdf)
    left, right = 12.0, 110.0
    s.text("Copy test chart TC-1", left, 12, 12, bold=True)
    s.text("Print at 100 % (Actual size), best quality, plain white paper. Do not use Fit to page.", left, 17)
    s.text("Check: the line below must measure exactly 100 mm. Photograph each tile (T1 to T7) close up, in focus.", left, 21)
    s.ruler(left, 25)

    def random_row(tile: str, title: str, x0: float, y0: float, size_mm: float, specs: list) -> None:
        s.text(f"{tile}  {title}", x0, y0, 7, bold=True)
        x = x0
        for name, n in specs:
            w = s.raster(name, tile, "random", random_patch(name, size_mm, n), x, y0 + 2, symbol_dots=n,
                         n_sym=dots(size_mm) // n, seed=seed_of(name), frame_dots=FRAME, gap_dots=GAP)
            x += w + 4.0

    random_row("T1", "random pattern 7.5 mm, symbol 1 / 2 / 3 / 4 / 6 dots", left, 34, 7.5,
               [(f"A7-n{n}-s1", n) for n in (1, 2, 3, 4, 6)])
    random_row("T2", "random pattern 10 mm, symbol 1 / 2 / 3 / 4 / 6 dots", left, 54, 10.0,
               [(f"A10-n{n}-s1", n) for n in (1, 2, 3, 4, 6)])
    random_row("T7", "random pattern 7.5 mm, other seeds", right, 34, 7.5,
               [(f"A7-n{n}-s{k}", n) for n in (3, 4) for k in (2, 3, 4)])

    tone_tile(s, left, 78)
    grating_tile(s, left, 108)

    y = 54
    s.text("T5  colour", right, y, 7, bold=True)
    greys = [(f"D-K{p}", lambda c, p=p: c.setFillGray(1 - p / 100), {"space": "gray", "level": p}) for p in (10, 20, 40)]
    greys += [(f"D-RGB{p}", lambda c, p=p: c.setFillColorRGB(1 - p / 100, 1 - p / 100, 1 - p / 100),
               {"space": "rgb", "level": p}) for p in (10, 20, 40)]
    x = right
    for name, setter, info in greys:
        x += s.fill(name, "T5", x, y + 2, 5.5, setter, **info) + 1.7
    colours = {"R": (1, 0, 0), "G": (0, 1, 0), "B": (0, 0, 1), "R50": (1, .5, .5), "G50": (.5, 1, .5), "B50": (.5, .5, 1),
               "C": (0, 1, 1), "M": (1, 0, 1), "Y": (1, 1, 0)}
    x = right
    for name, rgb in colours.items():
        x += s.fill(f"D-{name}", "T5", x, y + 10.5, 5.5, lambda c, rgb=rgb: c.setFillColorRGB(*rgb), rgb=list(rgb)) + 1.7

    hidden_tile(s, right, 78)

    s.text("Original sheet: write ORIGINAL here ______      Copy: write COPY and the copier setting here ______", left, 128, 7)
    s.c.showPage()
    s.c.save()
    with open(os.path.join(out_dir, "copy-test-chart-TC1.json"), "w", encoding="utf-8") as f:
        json.dump({"chart": "TC-1", "dpi": DPI, "page_mm": [PAGE_W_MM, PAGE_H_MM], "patches": s.patches}, f, indent=1)
    return pdf


if __name__ == "__main__":
    target = sys.argv[1] if len(sys.argv) > 1 else os.path.join(os.path.dirname(__file__), "..", "..", "reports")
    os.makedirs(target, exist_ok=True)
    print(build(os.path.abspath(target)))
    print(build_b(os.path.abspath(target)))
