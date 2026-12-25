"""Prototype anti-copy pattern P2, as a test sheet. Nothing here is used by the live engine.

Chart TC-1b showed that an office copier wipes isolated printer dots and keeps clusters: at 6-19 % ink
the single-dot patch was darker than the cluster patch on every original photo and lighter on every
copy photo, on both phones. P2 puts that pair inside the pattern area, next to a keyed random pattern:

  tone field    32 x 32 dot blocks at 6.25 % and 12.5 % ink, each drawn either as single dots or as
                clusters. Which block is which comes from the label's key.
  random field  keyed black-and-white symbols of 3 x 3 dots, under the tone field.
  frame         4 dots of black round the pattern, 4 dots of paper inside it.

Two sizes are printed so the bench can say whether 7.5 mm is enough: P7 (176 dots, 7.45 mm) and
P10 (240 dots, 10.16 mm). Every raster is drawn dot for dot at 600 dpi.

Run:  backend/.venv/Scripts/python research/experiments/make_label_prototype.py [out_dir]
Writes label-prototype-P2.pdf and label-prototype-P2.json. Read photos of the print with
read_label_prototype.py.
"""
import json
import os
import sys

import numpy as np

import make_copy_test_chart as chart

BLOCK = 32                     # dots: two cluster cells each way
SYMBOL = 3                     # dots per random symbol
FRAME, GAP = 4, 4              # dots
# (ink in 64ths, single dots?) for each kind of tone block
# 4/64 and 8/64 separated on both phones in TC-1b; 12/64 did not separate cleanly on the iPhone.
TONE_TYPES = ((4, True), (4, False), (8, True), (8, False))
SIZES = {"P7": {"blocks": 5, "tone_rows": 3}, "P10": {"blocks": 7, "tone_rows": 4}}
LABELS = [f"P7-{i:02d}" for i in range(1, 11)] + [f"P10-{i:02d}" for i in range(1, 9)]


def design(name: str) -> dict:
    """Everything the print and the reader need to know about one label, from its name alone."""
    size = SIZES[name.split("-")[0]]
    blocks, tone_rows = size["blocks"], size["tone_rows"]
    rng = np.random.default_rng(chart.seed_of(f"P2:{name}"))
    count = tone_rows * blocks
    kinds = np.resize(np.arange(len(TONE_TYPES)), count)        # as even a share of each kind as fits
    plan = rng.permutation(kinds).reshape(tone_rows, blocks)
    inner = blocks * BLOCK
    rand_top = tone_rows * BLOCK
    rows, cols = (inner - rand_top) // SYMBOL, inner // SYMBOL
    bits = rng.integers(0, 2, (rows, cols), dtype=np.uint8)      # 1 is a black symbol
    return {"name": name, "blocks": blocks, "tone_rows": tone_rows, "plan": plan, "inner": inner,
            "rand_top": rand_top, "bits": bits, "side": inner + 2 * (FRAME + GAP)}


def ink_mask(d: dict) -> np.ndarray:
    """The pattern inside the frame: True is ink."""
    inner = d["inner"]
    ink = np.zeros((inner, inner), bool)
    screens = [chart.screen((inner, inner), k, fine) for k, fine in TONE_TYPES]
    for r in range(d["tone_rows"]):
        for c in range(d["blocks"]):
            win = (slice(r * BLOCK, (r + 1) * BLOCK), slice(c * BLOCK, (c + 1) * BLOCK))
            ink[win] = screens[d["plan"][r, c]][win]
    rows, cols = d["bits"].shape
    field = np.kron(d["bits"], np.ones((SYMBOL, SYMBOL), np.uint8)).astype(bool)
    ink[d["rand_top"]:d["rand_top"] + rows * SYMBOL, :cols * SYMBOL] = field
    return ink


def raster(d: dict) -> np.ndarray:
    """The printed pattern with its frame: 0 is ink, 255 is paper."""
    img = np.zeros((d["side"], d["side"]), np.uint8)
    img[FRAME:-FRAME, FRAME:-FRAME] = 255
    o = FRAME + GAP
    img[o:o + d["inner"], o:o + d["inner"]] = np.where(ink_mask(d), 0, 255)
    return img


def build(out_dir: str) -> str:
    pdf = os.path.join(out_dir, "label-prototype-P2.pdf")
    s = chart.Sheet(pdf)
    s.c.setTitle("Label prototype P2")
    left = 12.0
    s.text("Label prototype P2", left, 12, 12, bold=True)
    s.text("Print at 100 % (Actual size), best quality, plain white paper. Do not use Fit to page.", left, 17)
    s.text("Check: the line below must measure exactly 100 mm. Photograph the patterns close up, in focus.", left, 21)
    s.ruler(left, 25)

    def row(title: str, names: list, y: float, pitch: float) -> None:
        s.text(title, left, y, 7, bold=True)
        for i, name in enumerate(names):
            d = design(name)
            s.raster(name, title.split()[0], "prototype", raster(d), left + i * pitch, y + 2.5, caption_drop=1.6,
                     seed=chart.seed_of(f"P2:{name}"), blocks=d["blocks"], tone_rows=d["tone_rows"],
                     plan=d["plan"].tolist(), frame_dots=FRAME, gap_dots=GAP)

    row("P7  pattern 7.5 mm", [n for n in LABELS if n.startswith("P7")], 32, 13.0)
    row("P10  pattern 10 mm", [n for n in LABELS if n.startswith("P10")], 50, 16.0)
    s.c.showPage()
    s.c.save()
    with open(os.path.join(out_dir, "label-prototype-P2.json"), "w", encoding="utf-8") as f:
        json.dump({"sheet": "P2", "dpi": chart.DPI, "page_mm": [chart.PAGE_W_MM, chart.PAGE_H_MM],
                   "tone_types": [list(t) for t in TONE_TYPES], "block_dots": BLOCK, "symbol_dots": SYMBOL,
                   "patches": s.patches}, f, indent=1)
    return pdf


if __name__ == "__main__":
    target = sys.argv[1] if len(sys.argv) > 1 else os.path.join(os.path.dirname(__file__), "..", "..", "reports")
    os.makedirs(target, exist_ok=True)
    print(build(os.path.abspath(target)))
