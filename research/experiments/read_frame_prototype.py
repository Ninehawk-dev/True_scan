"""Reads prototype F1 (make_frame_prototype.py) out of photos: for every label found, what the colour
grids said and what the black-and-white frame said.

Each label is found by its two grid blocks (their solid black borders show on a black-and-white copy
too), with the grid reader's own locating code. Their eight corners place the frame exactly, and the
frame is read whether or not the grids' colours are there:

  grids   the label number from the colour cells, or why not (no colour, unreadable)
  frame   the label number from the black-and-white frame, its thickness, how many bytes the repair
          data fixed, or why not

Run:  backend/.venv/Scripts/python research/experiments/read_frame_prototype.py <photo or folder> ... [--json out.json]
      backend/.venv/Scripts/python research/experiments/read_frame_prototype.py --selftest
A folder name containing "copy" or "orig" is used as the truth in the summary.

The self-test draws labels, makes photos of them (and of made-up black-and-white and colour copies)
at several sizes, and reads them back. Its copies are models: it shows the reader works and roughly
how small the frame can be, not how a real copier behaves.
"""
import json
import os
import sys
import tempfile

import cv2
import numpy as np
from PIL import Image, ImageOps

import make_frame_prototype as fp  # noqa: E402  (puts algorithm/ and backend/ on the path)
import matrix_code  # noqa: E402
import matrix_reader  # noqa: E402

PX = 8                     # rectified pixels per frame module
MARGIN = 0.12              # unsure when a cell sits this close to the ink/paper midpoint (share of the span)
PHOTO_TYPES = (".jpg", ".jpeg", ".png", ".heic", ".webp")


def _key(version: int):
    return fp.DEMO_KEY if version == fp.KEY_VERSION else None


def pairs(bgr: np.ndarray) -> list:
    """(top, right, xhat, yhat) for every label: each top block with the nearest right block that sits
    where a label's right block must. Uses the grid reader's own locating code."""
    found = matrix_reader._candidates(bgr)
    out = []
    for top in found:
        best = None
        for right in found:
            if right is top:
                continue
            frame = matrix_reader._frame(top, right)
            if frame is None:
                continue
            gap = float(np.hypot(*(right.centre - top.centre)))
            if best is None or gap < best[0]:
                best = (gap, right, frame)
        if best:
            out.append((top, best[1], *best[2]))
    return out


def homography(top, right, xhat, yhat) -> np.ndarray:
    """Label px -> photo px, from the two blocks' eight corners."""
    image = np.concatenate([matrix_reader._ordered(top.quad, top.centre, xhat, yhat),
                            matrix_reader._ordered(right.quad, right.centre, xhat, yhat)]).astype(np.float32)
    label = np.concatenate([matrix_reader._TOP_CORNERS, matrix_reader._RIGHT_CORNERS])
    hom, _ = cv2.findHomography(label, image, 0)
    return hom


def read_grids(bgr, top, right, xhat, yhat) -> dict:
    try:
        read, coloured = matrix_reader._read_pair(bgr, top, right, xhat, yhat)
    except matrix_code.MatrixReadError as exc:
        return {"status": exc.reason}
    if read is None:
        return {"status": "grids_unreadable" if coloured else "no_colour"}
    if read.pilot_mismatch > 3:
        return {"status": "colour_missing" if read.chroma_separation < matrix_reader.MIN_CHROMA_SEPARATION
                else "grids_unreadable", "chroma": round(read.chroma_separation, 3)}
    try:
        dec = matrix_code.decode_grids(read.m1, read.m2, _key, read.weak)
    except matrix_code.MatrixReadError as exc:
        return {"status": exc.reason, "chroma": round(read.chroma_separation, 3)}
    return {"status": "ok", "label_id": dec.label_id, "chroma": round(read.chroma_separation, 3),
            "cells_wrong": dec.cells_wrong}


def read_frame(grey: np.ndarray, hom: np.ndarray) -> dict:
    """The frame round one label, trying the thickest first (a thinner frame's cells fall inside a
    thicker one, never the other way round)."""
    tried = []
    for t in sorted(fp.THICKNESSES, reverse=True):
        g = fp.geometry(t)
        side = g["n"] * PX
        # rectified frame square -> label px -> photo px
        to_label = np.array([[fp.MODULE / PX, 0, g["origin"]], [0, fp.MODULE / PX, g["origin"]], [0, 0, 1]])
        flat = cv2.warpPerspective(grey, hom @ to_label, (side, side),
                                   flags=cv2.INTER_LINEAR | cv2.WARP_INVERSE_MAP, borderMode=cv2.BORDER_REPLICATE)
        q = PX // 4

        def cell(i, j):
            return float(flat[i * PX + q:(i + 1) * PX - q, j * PX + q:(j + 1) * PX - q].mean())

        black = float(np.median([cell(i, j) for i, j in g["corners"]]))
        # paper: the middle of the gap between the frame and the code, on all four sides
        mid = int(round((t * fp.MODULE + fp.GAP / 2) / fp.MODULE * PX))
        band = np.concatenate([flat[mid, side // 5:-side // 5], flat[-mid - 1, side // 5:-side // 5],
                               flat[side // 5:-side // 5, mid], flat[side // 5:-side // 5, -mid - 1]])
        paper = float(np.median(band))
        span = paper - black
        if span < 25:
            tried.append(f"t{t}: corners not dark")
            continue
        values = np.array([cell(i, j) for i, j in g["data"]])
        hard = list((values < (paper + black) / 2).astype(int))
        unsure = list(np.abs(values - (paper + black) / 2) < MARGIN * span)
        try:
            got = fp.decode(hard, unsure, t, _key)
        except matrix_code.MatrixReadError as exc:
            tried.append(f"t{t}: {exc.reason}")
            continue
        cells = fp.frame_cells(got["label_id"], t)
        wrong = sum(int(cells[c]) != h for c, h in zip(g["data"], hard))
        return {"status": "ok", "t": t, **got, "bits_wrong": wrong, "unsure": int(sum(unsure)),
                "contrast": round(span / max(paper, 1), 2)}
    return {"status": "none", "tried": "; ".join(tried)}


def read_image(bgr: np.ndarray) -> list:
    grey = cv2.cvtColor(bgr, cv2.COLOR_BGR2GRAY)
    rows = []
    for top, right, xhat, yhat in pairs(bgr):
        hom = homography(top, right, xhat, yhat)
        rows.append({"x": round(float((top.centre[0] + right.centre[0]) / 2)), "y": round(float(top.centre[1])),
                     "px_per_cell": round(min(top.module_px, right.module_px), 1),
                     "grids": read_grids(bgr, top, right, xhat, yhat), "frame": read_frame(grey, hom)})
    return sorted(rows, key=lambda r: (round(r["y"] / 50), r["x"]))


def describe(row: dict) -> str:
    g, f = row["grids"], row["frame"]
    grid = f"grids {g['label_id']}" if g["status"] == "ok" else f"grids {g['status']}"
    frame = (f"frame t{f['t']} {f['label_id']} (fixed {f['corrected']} bytes, {f['bits_wrong']} bits wrong)"
             if f["status"] == "ok" else "frame none")
    return f"{row['px_per_cell']:5.1f} px/cell | {grid:<26} | {frame}"


def photos_in(target: str) -> list:
    if os.path.isfile(target):
        return [target]
    return sorted(os.path.join(root, f) for root, _, files in os.walk(target) for f in files
                  if f.lower().endswith(PHOTO_TYPES))


def run(targets: list, json_out=None) -> list:
    out = []
    for target in targets:
        for path in photos_in(target):
            rgb = np.array(ImageOps.exif_transpose(Image.open(path)).convert("RGB"))
            rows = read_image(cv2.cvtColor(rgb, cv2.COLOR_RGB2BGR))
            print(f"\n{path}: {len(rows)} labels")
            for row in rows:
                print("  " + describe(row))
                out.append({"photo": os.path.basename(path), "group": os.path.basename(os.path.dirname(path)), **row})
    if json_out:
        with open(json_out, "w", encoding="utf-8") as f:
            json.dump(out, f, indent=1)
    return out


# ── self-test ────────────────────────────────────────────────────────────────

def _scene(items: list) -> tuple:
    """Labels on paper in a row, at 28 px per module. items: (label_id, t)."""
    tiles = [fp.render(lid, t)[0] for lid, t in items]
    h = max(t.shape[0] for t in tiles)
    canvas = np.full((h + 120, sum(t.shape[1] for t in tiles) + 120 * (len(tiles) + 1), 3), 255, np.uint8)
    x = 120
    for tile in tiles:
        canvas[60:60 + tile.shape[0], x:x + tile.shape[1]] = tile
        x += tile.shape[1] + 120
    return canvas


def _bw_copy(rgb: np.ndarray) -> np.ndarray:
    """A black-and-white copy: grey, pale tones dropped, a little soft."""
    grey = cv2.cvtColor(rgb, cv2.COLOR_RGB2GRAY).astype(np.float32) / 255
    grey = np.clip((grey - 0.08) / 0.75, 0, 1) ** 0.9
    grey = cv2.GaussianBlur(grey, (0, 0), 1.2)
    return np.repeat((grey * 255).astype(np.uint8)[..., None], 3, axis=2)


def _colour_copy(rgb: np.ndarray) -> np.ndarray:
    """A washed colour copy: colour pulled towards grey and pale tones lifted."""
    f = rgb.astype(np.float32) / 255
    grey = f.mean(axis=2, keepdims=True)
    f = grey + 0.45 * (f - grey)
    f = np.clip((f - 0.05) / 0.85, 0, 1)
    return (cv2.GaussianBlur(f, (0, 0), 1.0) * 255).astype(np.uint8)


def _photo(rgb: np.ndarray, px_per_cell: float, rng) -> np.ndarray:
    """A phone photo: smaller, tilted, a little soft, unevenly lit, noisy, JPEG. BGR."""
    k = px_per_cell / fp.MODULE
    small = cv2.resize(rgb, None, fx=k, fy=k, interpolation=cv2.INTER_AREA)
    h, w = small.shape[:2]
    pad = 60
    src = np.float32([[0, 0], [w, 0], [w, h], [0, h]])
    dst = np.float32([[pad + 0.02 * w, pad + 0.03 * h], [pad + 0.99 * w, pad], [pad + w, pad + h], [pad, pad + 0.97 * h]])
    img = cv2.warpPerspective(small, cv2.getPerspectiveTransform(src, dst), (w + 2 * pad, h + 2 * pad),
                              borderValue=(214, 208, 198)).astype(np.float32)
    img = cv2.GaussianBlur(img, (0, 0), 0.8)
    yy, xx = np.mgrid[0:img.shape[0], 0:img.shape[1]].astype(np.float32)
    img *= (0.8 + 0.2 * xx / img.shape[1])[..., None]
    img += rng.normal(0, 3.0, img.shape)
    ok, jpg = cv2.imencode(".jpg", cv2.cvtColor(np.clip(img, 0, 255).astype(np.uint8), cv2.COLOR_RGB2BGR),
                           [cv2.IMWRITE_JPEG_QUALITY, 90])
    return cv2.imdecode(jpg, cv2.IMREAD_COLOR)


def _engine_check(rng) -> list:
    """The live engine on a framed label: does the frame beside the code change what it reads?"""
    import cdp_engine
    problems = []
    cdp_engine.MATRIX_KEY_LOOKUP = _key
    cdp_engine.MATRIX_SEED_CHECK = None
    cdp_engine.PATTERN_LOOKUP = lambda lid: {"label_format": "NH-C1", "matrix_key_version": fp.KEY_VERSION,
                                             "block_size": 16, "pattern_size": 512}
    with tempfile.TemporaryDirectory() as tmp:
        for t in (0, 1, 3):
            path = os.path.join(tmp, f"engine_t{t}.png")
            cv2.imwrite(path, _photo(_scene([(fp.FIRST_ID + t, t)]), 13.0, rng))
            res = cdp_engine.verify_pattern(path, uploads_dir=tmp)
            m = res.get("matrix") or {}
            print(f"  engine, frame t{t}: grids {m.get('status')}, label {res.get('seed_recovered')}, "
                  f"verdict {res.get('verdict')}, score {res.get('confidence', 0):.3f}, "
                  f"blur {m.get('pattern_blur_blocks')} blocks")
            if m.get("status") != "ok" or res.get("seed_recovered") != fp.FIRST_ID + t:
                problems.append(f"engine could not read the label with a frame of {t}")
    return problems


def selftest() -> None:
    import io
    import contextlib
    rng = np.random.default_rng(5)
    items = [(fp.FIRST_ID + t, t) for t in (0, 1, 2, 3)]
    scene = _scene(items)
    versions = {"original": scene, "bw_copy": _bw_copy(scene), "colour_copy": _colour_copy(scene)}
    problems, table = [], []
    for name, rgb in versions.items():
        for ppc in (13.0, 9.0, 7.0, 5.0):
            with contextlib.redirect_stdout(io.StringIO()):
                rows = read_image(_photo(rgb, ppc, rng))
            found = {}
            for row in rows:
                lid = row["frame"].get("label_id") or row["grids"].get("label_id")
                found[lid] = row
            line = []
            for lid, t in items:
                row = found.get(lid)
                if row is None:
                    line.append(f"t{t}: label not found")
                    if name == "original" and ppc >= 9:
                        problems.append(f"{name} at {ppc} px/cell: label with frame {t} not found")
                    continue
                g, f = row["grids"], row["frame"]
                frame_ok = f["status"] == "ok" and f["label_id"] == lid and f["t"] == t
                line.append(f"t{t}: grids {'ok' if g['status'] == 'ok' else g['status']}, "
                            f"frame {'ok' if frame_ok else ('none' if t == 0 and f['status'] == 'none' else 'FAIL')}")
                if t and not frame_ok and ppc >= 9:
                    problems.append(f"{name} at {ppc} px/cell: frame {t} not read ({f})")
                if not t and f["status"] == "ok":
                    problems.append(f"{name} at {ppc} px/cell: a frame read where there is none")
                if name == "original" and ppc >= 9 and g["status"] != "ok":
                    problems.append(f"original at {ppc} px/cell: grids beside frame {t} not read ({g})")
                if name == "bw_copy" and g["status"] == "ok":
                    problems.append("a black-and-white copy's grids decoded: the copy model is wrong")
            table.append(f"{name:<12} {ppc:4.0f} px/cell | " + " | ".join(line))
    print("\n".join(table))
    print()
    with contextlib.redirect_stdout(io.StringIO()) as noise:
        problems += _engine_check(rng)
    print("\n".join(l for l in noise.getvalue().splitlines() if l.startswith("  engine")))
    print("\nSELF-TEST", "FAILED:\n  " + "\n  ".join(problems) if problems else "passed")
    sys.exit(1 if problems else 0)


if __name__ == "__main__":
    args = sys.argv[1:]
    if args == ["--selftest"]:
        selftest()
    out = None
    if "--json" in args:
        i = args.index("--json")
        out = args[i + 1]
        del args[i:i + 2]
    if not args:
        print(__doc__)
        sys.exit(2)
    run(args, out)
