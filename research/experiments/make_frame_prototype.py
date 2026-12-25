"""Prototype F1: a black-and-white frame round the colour-matrix label (NH-C1). Test sheet only.

The colour grids carry the label's number in colour. A black-and-white copy, or a colour copy whose
colours wash out, loses that number, so the scan can't say which label was copied. F1 adds a frame
of black and white modules round the whole mark, one, two or three modules thick, carrying the same
number again in black ink only:

  payload   7 bytes: header (profile 2, key version), the 4-byte label number, a 2-byte tag keyed
            like the grids' tag (so nobody without the key can make a frame that passes)
  repair    Reed-Solomon (the grids' own code) fills the rest: 8 bytes at thickness 1, 23 at 2, 38 at 3
  corners   the corner blocks are solid black, so the frame's corners are easy to see

The frame's modules are the grid cells' size (0.42 mm at a 7.5 mm pattern). A paper gap of 39 label
pixels (0.58 mm) separates it from the code, wider than the half-module ring the grid reader samples
for paper white. Nothing about the grids or the pattern changes. A phone's own camera can't open
anything from the frame: it is read by the TrueScan scanner only.

Run:  backend/.venv/Scripts/python research/experiments/make_frame_prototype.py [out_dir]
Writes frame-prototype-F1.pdf and .json (demo key, made-up label numbers). Read photos of the print
with read_frame_prototype.py.
"""
import hashlib
import hmac
import json
import os
import sys
import tempfile

import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.dirname(os.path.dirname(HERE))
for path in (os.path.join(REPO, "backend"), os.path.join(REPO, "algorithm"), HERE):
    if path not in sys.path:
        sys.path.insert(0, path)

import matrix_code  # noqa: E402
import matrix_label  # noqa: E402

# Made up for this test sheet: never a real label key. The sheet's labels verify only with it.
DEMO_KEY = b"demo key for the frame prototype"
KEY_VERSION = 1
FRAME_PROFILE = 2
MODULE = matrix_label.MODULE_PX               # 28 label px: one grid cell
AUTH = matrix_label.AUTH_PX                   # 762 label px: the whole code
INNER = 30                                    # modules across the square the frame encloses
GAP = (INNER * MODULE - AUTH) // 2            # 39 label px of paper between the code and the frame
THICKNESSES = (1, 2, 3)
PAYLOAD_BYTES = 7
_MASK = hashlib.shake_256(b"NH-F1 frame whitening v1").digest(64)

assert INNER * MODULE - AUTH == 2 * GAP


def geometry(t: int) -> dict:
    """The frame `t` modules thick: its side in modules, its top-left corner in label px (the code's
    top-left is 0, 0), the corner cells, and the data cells in reading order (outer ring first,
    clockwise from the top-left)."""
    n = INNER + 2 * t
    corners, data = [], []
    for layer in range(t):
        lo, hi = layer, n - 1 - layer
        ring = ([(lo, j) for j in range(lo, hi)] + [(i, hi) for i in range(lo, hi)]
                + [(hi, j) for j in range(hi, lo, -1)] + [(i, lo) for i in range(hi, lo, -1)])
        for i, j in ring:
            corner = (i < t or i >= n - t) and (j < t or j >= n - t)
            (corners if corner else data).append((i, j))
    return {"t": t, "n": n, "origin": -GAP - t * MODULE, "corners": corners, "data": data,
            "bytes": len(data) // 8}


def payload(label_id: int, key: bytes = DEMO_KEY, version: int = KEY_VERSION) -> bytes:
    head = bytes([(FRAME_PROFILE << 4) | version]) + label_id.to_bytes(4, "big")
    return head + _tag(key, head)


def _tag(key: bytes, head: bytes) -> bytes:
    return hmac.new(matrix_code.subkey(key, "frame tag"), head, hashlib.sha256).digest()[:2]


def frame_cells(label_id: int, t: int, key: bytes = DEMO_KEY) -> dict:
    """{(row, col): True for ink} for every cell of the frame."""
    g = geometry(t)
    words = matrix_code.rs_encode(list(payload(label_id, key)), g["bytes"] - PAYLOAD_BYTES)
    bits = [((b ^ _MASK[i]) >> (7 - k)) & 1 for i, b in enumerate(words) for k in range(8)]
    bits += [0] * (len(g["data"]) - len(bits))
    cells = {c: True for c in g["corners"]}
    cells.update({c: bool(b) for c, b in zip(g["data"], bits)})
    return cells


def decode(hard: list, unsure: list, t: int, key_lookup) -> dict:
    """The label number from the frame's data cells as read: `hard` 1 for ink, 0 for paper; `unsure`
    True where a cell read with little margin (its byte is first treated as missing). Raises
    matrix_code.MatrixReadError like the grids' decoder."""
    g = geometry(t)
    nbytes, nsym = g["bytes"], g["bytes"] - PAYLOAD_BYTES
    received, shaky = [], []
    for i in range(nbytes):
        value = 0
        for b in hard[8 * i:8 * i + 8]:
            value = (value << 1) | int(b)
        received.append(value ^ _MASK[i])
        if any(unsure[8 * i:8 * i + 8]):
            shaky.append(i)
    last = None
    for erase in (shaky, []):
        if len(erase) > nsym:
            continue
        try:
            fixed, changed = matrix_code.rs_decode(received, nsym, erase)
        except matrix_code.MatrixReadError as exc:
            last = exc
            continue
        break
    else:
        raise last or matrix_code.MatrixReadError("uncorrectable")
    head, tag = bytes(fixed[:5]), bytes(fixed[5:PAYLOAD_BYTES])
    if head[0] >> 4 != FRAME_PROFILE:
        raise matrix_code.MatrixReadError("unknown_profile")
    key = key_lookup(head[0] & 0x0F)
    if not key:
        raise matrix_code.MatrixReadError("unknown_key")
    if not hmac.compare_digest(_tag(key, head), tag):
        raise matrix_code.MatrixReadError("bad_tag")
    return {"label_id": int.from_bytes(head[1:5], "big"), "corrected": changed, "erased": len(erase)}


def grids_and_pattern(label_id: int, key: bytes = DEMO_KEY):
    import cdp_engine
    m1, m2 = matrix_code.encode_grids(label_id, KEY_VERSION, key)
    words = matrix_code.pattern_words(matrix_code.matrix_seed(m1, m2, key))
    return m1, m2, words, cdp_engine


def render(label_id: int, t: int, key: bytes = DEMO_KEY, quiet_modules: int = 3):
    """The label with its frame as an RGB image at 28 px per module (label px), with paper round it.
    Returns (image, offset): offset is where the code's top-left sits in the image."""
    m1, m2, words, cdp_engine = grids_and_pattern(label_id, key)
    pattern_rgb, _ = cdp_engine.regenerate_reference(words, block_size=16, pattern_size=512)
    offset = (GAP + t * MODULE if t else 0) + quiet_modules * MODULE
    img = matrix_label.render_auth_block(m1, m2, pattern_rgb, margin_px=offset)
    if t:
        o = offset + geometry(t)["origin"]
        for (i, j), ink in frame_cells(label_id, t, key).items():
            if ink:
                img[o + i * MODULE:o + (i + 1) * MODULE, o + j * MODULE:o + (j + 1) * MODULE] = 0
    return img, offset


# ── The sheet ────────────────────────────────────────────────────────────────

SIZE_MM = 7.5
COLUMNS = (0, 1, 2, 3, 0, 1, 2, 3)          # frame thickness per column; 0 is a label with no frame
ROWS = 3
FIRST_ID = 71001


def labels() -> list:
    return [{"name": f"F{t}-{r * len(COLUMNS) + c + 1:02d}", "t": t, "label_id": FIRST_ID + r * len(COLUMNS) + c,
             "row": r, "col": c} for r in range(ROWS) for c, t in enumerate(COLUMNS)]


def build(out_dir: str) -> str:
    import cv2
    from reportlab.lib.units import mm

    import artwork
    import make_copy_test_chart as chart

    pdf = os.path.join(out_dir, "frame-prototype-F1.pdf")
    s = chart.Sheet(pdf)
    s.c.setTitle("Frame prototype F1")
    left = 14.0
    s.text("Frame prototype F1 - black-and-white frame round the colour code", left, 12, 11, bold=True)
    s.text("Print at 100 % (Actual size), best quality, plain white paper. Check the line below is 100 mm.", left, 17)
    s.text("Columns: no frame, frame 1, 2, 3 modules thick (twice). Test labels with a demo key: they never verify.", left, 21)
    s.ruler(left, 25)

    per_px = SIZE_MM / matrix_label.PATTERN_PX            # mm per label px
    auth_mm, cell_mm = AUTH * per_px, MODULE * per_px
    pitch_x, pitch_y, top = 22.5, 18.5, 33.0
    out = []
    with tempfile.TemporaryDirectory() as tmp:
        for lab in labels():
            m1, m2, words, cdp_engine = grids_and_pattern(lab["label_id"])
            png = cdp_engine.generate_pattern(output_dir=tmp, seed=words, serial_number=lab["name"],
                                              pattern_size=512, block_size=16)["filepath"]
            x, y = left + 2 + lab["col"] * pitch_x, top + lab["row"] * pitch_y      # the code's top-left, mm
            artwork.draw_matrix_code(s.c, (m1, m2), png, x * mm, (chart.PAGE_H_MM - y - auth_mm) * mm, SIZE_MM)
            os.remove(png)
            frame_mm = 0.0
            if lab["t"]:
                g = geometry(lab["t"])
                o = g["origin"] * per_px
                cells = frame_cells(lab["label_id"], lab["t"])
                s.c.setFillColorCMYK(0, 0, 0, 1)
                for i in range(g["n"]):                    # runs of ink along a row: no hairline seams
                    j = 0
                    while j < g["n"]:
                        if not cells.get((i, j)):
                            j += 1
                            continue
                        k = j
                        while cells.get((i, k + 1)):
                            k += 1
                        rx, ry = x + o + j * cell_mm, y + o + i * cell_mm
                        s.c.rect(rx * mm, (chart.PAGE_H_MM - ry - cell_mm) * mm, (k - j + 1) * cell_mm * mm,
                                 cell_mm * mm, stroke=0, fill=1)
                        j = k + 1
                frame_mm = g["n"] * cell_mm
            bottom = y + auth_mm + (-geometry(lab["t"])["origin"] * per_px if lab["t"] else 0)
            s.text(lab["name"], x, bottom + 2.6, 6)
            out.append({**lab, "x_mm": round(x, 3), "y_mm": round(y, 3), "code_mm": round(auth_mm, 3),
                        "frame_mm": round(frame_mm, 3), "module_mm": round(cell_mm, 4)})
    s.c.showPage()
    s.c.save()
    with open(os.path.join(out_dir, "frame-prototype-F1.json"), "w", encoding="utf-8") as f:
        json.dump({"sheet": "F1", "key": "demo", "size_mm": SIZE_MM, "gap_px": GAP, "inner_modules": INNER,
                   "labels": out}, f, indent=1)
    return pdf


if __name__ == "__main__":
    target = sys.argv[1] if len(sys.argv) > 1 else os.path.join(REPO, "reports")
    os.makedirs(target, exist_ok=True)
    print(build(os.path.abspath(target)))
