"""Reads label prototype P2 (make_label_prototype.py) out of photos and prints its copy measures.

For every label found in a photo:
  tone       how much darker the single-dot blocks are than the cluster blocks of the same ink,
             (dots - clusters) / (dots + clusters). Chart TC-1b: above zero on an original print,
             below zero on a photocopy.
  key        the same comparison block by block against the label's keyed plan (-1 to +1).
  random     how well the 3-dot random field matches the label's keyed bits (0 to 1), and the
             share of symbols read wrong.
  frame      how deep the thin black frame reads. It depends on the photo's sharpness, not on the
             print, so a low value means "retake", not "copy".

Run:  backend/.venv/Scripts/python research/experiments/read_label_prototype.py <photo or folder> ... [--json out.json]
      backend/.venv/Scripts/python research/experiments/read_label_prototype.py --selftest
A folder name containing "copy" or "orig" is used as the truth in the summary.

The self-test draws a made-up original and a made-up photocopy and reads them back. Its copier is a
model set to the TC-1b figures: it checks that this reader works, and proves nothing about real copiers.
"""
import json
import os
import sys
import tempfile

import cv2
import numpy as np
from PIL import Image, ImageOps

import make_copy_test_chart as chart
import make_label_prototype as proto

S = 3                 # canonical pixels per printer dot
MARGIN = 24           # dots of paper kept round the frame
RING = (8, 20)        # dots outside the frame used as the paper reference
GUARD = 8             # dots left unused round each tone block: the window is one whole 16-dot screen cell
MIN_NCC, MIN_LEAD = 0.30, 0.10
PHOTO_TYPES = (".jpg", ".jpeg", ".png", ".heic", ".webp")


def linear(rgb: np.ndarray) -> np.ndarray:
    v = rgb.astype(np.float32) / 255
    lin = np.where(v <= 0.04045, v / 12.92, ((v + 0.055) / 1.055) ** 2.4)
    return (lin @ np.array([0.2126, 0.7152, 0.0722], np.float32)).astype(np.float32)


def references() -> dict:
    """What each label should look like in the canonical frame, and where its parts are."""
    out = {}
    for name in proto.LABELS:
        d = proto.design(name)
        n = d["side"] + 2 * MARGIN
        ink = np.zeros((n, n), np.float32)
        ink[MARGIN:MARGIN + d["side"], MARGIN:MARGIN + d["side"]] = proto.raster(d) == 0
        img = cv2.GaussianBlur(np.kron(1 - 0.9 * ink, np.ones((S, S), np.float32)), (0, 0), S * 0.7)
        out[name] = {**d, "img": img, "origin": MARGIN + proto.FRAME + proto.GAP}
    return out


REFS = references()


def quads(gray: np.ndarray) -> list:
    """Corners (top-left, top-right, bottom-right, bottom-left) of every square outline in the photo."""
    h, w = gray.shape
    th = cv2.adaptiveThreshold(cv2.GaussianBlur(gray, (3, 3), 0), 255, cv2.ADAPTIVE_THRESH_MEAN_C,
                               cv2.THRESH_BINARY_INV, 51, 10)
    found = []
    for c in cv2.findContours(th, cv2.RETR_LIST, cv2.CHAIN_APPROX_SIMPLE)[0]:
        area = cv2.contourArea(c)
        if not 70 ** 2 < area < (0.9 * min(h, w)) ** 2:
            continue
        a = cv2.approxPolyDP(c, 0.03 * cv2.arcLength(c, True), True)
        if len(a) != 4 or not cv2.isContourConvex(a):
            continue
        p = a.reshape(4, 2).astype(np.float32)
        s, d = p.sum(1), p[:, 0] - p[:, 1]
        q = np.array([p[s.argmin()], p[d.argmax()], p[s.argmax()], p[d.argmin()]], np.float32)
        sides = [np.linalg.norm(q[i] - q[(i + 1) % 4]) for i in range(4)]
        if len({tuple(x) for x in q}) < 4 or max(sides) > 1.35 * min(sides):
            continue
        found.append((area, q))
    found.sort(key=lambda t: -t[0])
    kept = []
    for area, q in found:                                   # one quad per frame: the outer contour wins
        if all(np.linalg.norm(q.mean(0) - k.mean(0)) > 0.25 * np.sqrt(area) for k in kept):
            kept.append(q)
    return kept


def canon_map(quad: np.ndarray, side: int, rot: int) -> np.ndarray:
    """Canonical pixels -> photo pixels, with the label's top-left at corner `rot` of the quad."""
    a, b = MARGIN * S, (MARGIN + side) * S
    return cv2.getPerspectiveTransform(np.array([[a, a], [b, a], [b, b], [a, b]], np.float32), np.roll(quad, -rot, axis=0))


def warp(lin: np.ndarray, m: np.ndarray, side: int) -> np.ndarray:
    n = (side + 2 * MARGIN) * S
    return cv2.warpPerspective(lin, m.astype(np.float64), (n, n), flags=cv2.INTER_LINEAR | cv2.WARP_INVERSE_MAP,
                               borderMode=cv2.BORDER_REPLICATE)


def ncc(a: np.ndarray, b: np.ndarray) -> float:
    a, b = a - a.mean(), b - b.mean()
    return float((a * b).sum() / (np.sqrt((a * a).sum() * (b * b).sum()) + 1e-9))


def identify(lin: np.ndarray, quad: np.ndarray):
    """Which label this square is, and at which rotation. None if it matches no label clearly."""
    scores = []
    for side in sorted({r["side"] for r in REFS.values()}):
        for rot in range(4):
            m = canon_map(quad, side, rot)
            img = warp(lin, m, side)
            for name, r in REFS.items():
                if r["side"] != side:
                    continue
                a, b = r["origin"] * S, (r["origin"] + r["inner"]) * S
                scores.append((ncc(img[a:b, a:b], r["img"][a:b, a:b]), name, m))
    scores.sort(key=lambda t: -t[0])
    best = scores[0]
    rival = next(s for s in scores if s[1] != best[1])
    if best[0] < MIN_NCC or best[0] - rival[0] < MIN_LEAD:
        return None
    return best


def refine(lin: np.ndarray, m: np.ndarray, r: dict) -> np.ndarray:
    """Slides the canonical frame onto the reference: corner detection alone is a pixel or two off."""
    img = warp(lin, m, r["side"])
    w = np.eye(3, dtype=np.float32)
    try:
        _, w = cv2.findTransformECC(r["img"], img, w, cv2.MOTION_HOMOGRAPHY,
                                    (cv2.TERM_CRITERIA_EPS | cv2.TERM_CRITERIA_COUNT, 80, 1e-5), None, 5)
    except cv2.error:
        return m
    n = (r["side"] + 2 * MARGIN) * S
    corners = np.array([[[0, 0]], [[n, 0]], [[n, n]], [[0, n]]], np.float32)
    if np.abs(cv2.perspectiveTransform(corners, w.astype(np.float64)) - corners).max() > 6 * S:
        return m                                             # a jump this large is a wrong lock, not a correction
    return m @ w.astype(np.float64)


def paper_plane(img: np.ndarray, side: int) -> np.ndarray:
    """Paper brightness across the label, fitted to a ring of bare paper outside the frame."""
    n = img.shape[0]
    yy, xx = np.mgrid[0:n, 0:n].astype(np.float32)
    lo, hi = MARGIN * S, (MARGIN + side) * S
    out = np.maximum.reduce([lo - xx, xx - hi, lo - yy, yy - hi])      # distance outside the frame box
    ring = (out >= RING[0] * S) & (out <= RING[1] * S)
    x, y, v = xx[ring], yy[ring], img[ring]
    keep = np.ones(v.size, bool)
    coef = np.array([float(np.median(v)), 0.0, 0.0])
    for _ in range(3):                                       # drop stray print (captions, a neighbour) and refit
        a = np.stack([np.ones(keep.sum(), np.float32), x[keep], y[keep]], axis=1)
        coef = np.linalg.lstsq(a, v[keep], rcond=None)[0]
        res = v - (coef[0] + coef[1] * x + coef[2] * y)
        keep = np.abs(res) < 2.5 * max(float(np.std(res[keep])), 1e-4)
    return np.maximum(coef[0] + coef[1] * xx + coef[2] * yy, 1e-4)


def measure(img: np.ndarray, r: dict) -> dict:
    norm = img / paper_plane(img, r["side"])
    o = r["origin"]

    # frame: a line through the middle of the 4-dot black border, on all four sides
    a, b, mid = MARGIN + 12, MARGIN + r["side"] - 12, proto.FRAME / 2
    px = lambda v: int(round(v * S))                          # noqa: E731
    lines = [norm[px(MARGIN + mid), px(a):px(b)], norm[px(MARGIN + r["side"] - mid), px(a):px(b)],
             norm[px(a):px(b), px(MARGIN + mid)], norm[px(a):px(b), px(MARGIN + r["side"] - mid)]]
    frame = 1 - float(np.median(np.concatenate(lines)))

    # tone blocks: darkness of one whole screen cell in the middle of each block
    dark = np.zeros(r["plan"].shape, np.float32)
    for (row, col), _ in np.ndenumerate(r["plan"]):
        y0, x0 = o + row * proto.BLOCK + GUARD, o + col * proto.BLOCK + GUARD
        size = proto.BLOCK - 2 * GUARD
        dark[row, col] = 1 - float(norm[y0 * S:(y0 + size) * S, x0 * S:(x0 + size) * S].mean())
    out, gains, signs = {}, [], []
    for level in sorted({k for k, _ in proto.TONE_TYPES}):
        kinds = {fine: proto.TONE_TYPES.index((level, fine)) for fine in (True, False)}
        d, c = dark[r["plan"] == kinds[True]], dark[r["plan"] == kinds[False]]
        md, mc = float(np.median(d)), float(np.median(c))
        out[f"dots{level}"], out[f"clusters{level}"] = round(md, 4), round(mc, 4)
        out[f"tone{level}"] = round((md - mc) / max(md + mc, 1e-4), 4)
        both = np.concatenate([d, c])
        gains.append(both - both.mean())
        signs.append(np.concatenate([np.ones(d.size), -np.ones(c.size)]))
    out["tone"] = round(float(np.mean([out[f"tone{k}"] for k, fine in proto.TONE_TYPES if fine])), 4)
    out["key"] = round(ncc(np.concatenate(gains), np.concatenate(signs)), 4)

    # random field: the middle dot of every 3-dot symbol against the keyed bits
    rows, cols = r["bits"].shape
    ys = ((o + r["rand_top"] + np.arange(rows) * proto.SYMBOL + proto.SYMBOL / 2) * S).astype(int)
    xs = ((o + np.arange(cols) * proto.SYMBOL + proto.SYMBOL / 2) * S).astype(int)
    soft = cv2.blur(norm, (S, S))
    v = soft[np.ix_(ys, xs)]
    black = r["bits"].astype(bool)
    out["random"] = round(ncc(-v, black.astype(np.float32)), 4)
    out["wrong"] = round(float(((v < np.median(v)) != black).mean()), 4)
    out["frame"] = round(frame, 4)
    return out


def read_photo(path: str) -> list:
    rgb = np.array(ImageOps.exif_transpose(Image.open(path)).convert("RGB"))
    lin = linear(rgb)
    rows = {}
    for quad in quads(cv2.cvtColor(rgb, cv2.COLOR_RGB2GRAY)):
        hit = identify(lin, quad)
        if hit is None:
            continue
        score, name, m = hit
        r = REFS[name]
        row = {"label": name, "match": round(score, 3), "x": round(float(quad[:, 0].mean()), 1),
               "px_per_dot": round(float(np.sqrt(cv2.contourArea(quad))) / r["side"], 2),
               **measure(warp(lin, refine(lin, m, r), r["side"]), r)}
        if name not in rows or score > rows[name]["match"]:
            rows[name] = row
    return [rows[k] for k in sorted(rows)]


def truth_of(path: str) -> str:
    parts = os.path.normpath(os.path.abspath(path)).lower().split(os.sep)[:-1]
    for part in reversed(parts):
        if "copy" in part:
            return "copy"
        if "orig" in part:
            return "original"
    return "?"


def photos_in(target: str) -> list:
    if os.path.isfile(target):
        return [target]
    return sorted(os.path.join(root, f) for root, _, files in os.walk(target) for f in files
                  if f.lower().endswith(PHOTO_TYPES))


def run(targets: list, json_out: str = None) -> list:
    rows = []
    for target in targets:
        for path in photos_in(target):
            try:
                found = read_photo(path)
            except (OSError, ValueError) as err:
                print(f"{path}: could not be read ({err})")
                continue
            group = os.path.basename(os.path.dirname(os.path.abspath(path)))
            print(f"\n{path}: {len(found)} labels")
            if found:
                print("  label   px/dot frame |  tone   key | dots4 clus4 dots8 clus8 | random wrong")
            for row in found:
                rows.append({"photo": os.path.basename(path), "group": group, "truth": truth_of(path), **row})
                print(f"  {row['label']:<7} {row['px_per_dot']:5.2f} {row['frame']:5.2f} | {row['tone']:+.2f} {row['key']:+.2f} | "
                      f"{row['dots4']:.3f} {row['clusters4']:.3f} {row['dots8']:.3f} {row['clusters8']:.3f} | "
                      f"{row['random']:5.2f} {row['wrong']:5.2f}")
    print("\nSummary (median, lowest to highest)")
    keys = sorted({(r["group"], r["truth"], r["label"].split("-")[0]) for r in rows})
    for group, truth, size in keys:
        part = [r for r in rows if (r["group"], r["truth"], r["label"].split("-")[0]) == (group, truth, size)]
        line = f"  {group:<18} {truth:<8} {size:<3} n={len(part):<3}"
        for k in ("tone", "key", "random"):
            v = np.array([r[k] for r in part])
            line += f" | {k} {np.median(v):+.2f} ({v.min():+.2f} to {v.max():+.2f})"
        print(line)
    if json_out:
        with open(json_out, "w", encoding="utf-8") as f:
            json.dump(rows, f, indent=1)
    return rows


# ---------------------------------------------------------------- self-test

PAPER = 0.85


def _printed(ink: np.ndarray, spread: float) -> np.ndarray:
    """Toner laid down for an ink mask at 2 px per dot: every edge grows, so lone dots gain the most."""
    return (cv2.GaussianBlur(ink.astype(np.float32), (0, 0), 1.3) > spread).astype(np.float32)


def _sheet_ink() -> np.ndarray:
    """The label rows of the sheet at 600 dpi, cropped to the printed area: True is ink."""
    out_dir = tempfile.mkdtemp()
    proto.build(out_dir)
    with open(os.path.join(out_dir, "label-prototype-P2.json"), encoding="utf-8") as f:
        patches = json.load(f)["patches"]
    x0 = min(chart.dots(p["x_mm"]) for p in patches) - 90
    y0 = min(chart.dots(p["y_mm"]) for p in patches) - 90
    w = max(chart.dots(p["x_mm"]) + p["w_dots"] for p in patches) + 90 - x0
    h = max(chart.dots(p["y_mm"]) + p["h_dots"] for p in patches) + 90 - y0
    ink = np.zeros((h, w), bool)
    for p in patches:
        x, y = chart.dots(p["x_mm"]) - x0, chart.dots(p["y_mm"]) - y0
        ink[y:y + p["h_dots"], x:x + p["w_dots"]] = proto.raster(proto.design(p["id"])) == 0
    return ink


def _original(ink: np.ndarray) -> np.ndarray:
    """Reflectance of a made-up original print, at 2 px per dot."""
    return PAPER * (1 - 0.92 * _printed(np.kron(ink, np.ones((2, 2), bool)), 0.12))


def _copy(original: np.ndarray) -> np.ndarray:
    """Reflectance of a made-up photocopy: scanned at 600 dpi, light tones dropped, re-screened in clusters."""
    dark = 1 - cv2.GaussianBlur(original, (0, 0), 2.4) / PAPER
    dark = cv2.resize(dark, (original.shape[1] // 2, original.shape[0] // 2), interpolation=cv2.INTER_AREA)
    dark = np.clip((dark - 0.31) / 0.40, 0, 1)
    yy, xx = np.mgrid[0:dark.shape[0], 0:dark.shape[1]]
    ink = dark > (chart._cluster(6)[yy % 6, xx % 6] + 0.5) / 36
    return PAPER * (1 - 0.92 * _printed(np.kron(ink, np.ones((2, 2), bool)), 0.2))


def _photo(refl: np.ndarray, px_per_dot: float, turns: int, rng: np.random.Generator) -> np.ndarray:
    """A phone photo of the sheet: tilted, slightly soft, unevenly lit, noisy. 8-bit sRGB."""
    h, w = refl.shape
    k = px_per_dot / 2
    pw, ph = int(w * k) + 200, int(h * k) + 200
    dst = np.array([[90, 110], [pw - 80, 85], [pw - 110, ph - 90], [100, ph - 115]], np.float32)
    m = cv2.getPerspectiveTransform(np.array([[0, 0], [w, 0], [w, h], [0, h]], np.float32), dst)
    img = cv2.warpPerspective(cv2.GaussianBlur(refl, (0, 0), 0.5 / k), m, (pw, ph), flags=cv2.INTER_LINEAR,
                              borderMode=cv2.BORDER_CONSTANT, borderValue=PAPER)
    img = cv2.GaussianBlur(img, (0, 0), 0.9)
    yy, xx = np.mgrid[0:ph, 0:pw].astype(np.float32)
    img = img * (0.72 + 0.22 * xx / pw + 0.06 * yy / ph) + rng.normal(0, 0.006, img.shape).astype(np.float32)
    img = np.clip(img, 0, 1)
    srgb = np.where(img <= 0.0031308, img * 12.92, 1.055 * img ** (1 / 2.4) - 0.055)
    return np.rot90(np.repeat((srgb * 255 + 0.5).astype(np.uint8)[:, :, None], 3, axis=2), turns)


def selftest() -> None:
    rng = np.random.default_rng(7)
    original = _original(_sheet_ink())
    copy = _copy(original)
    root = tempfile.mkdtemp()
    shots = [("sim_original", original, 1.4, 0), ("sim_original", original, 1.1, 2), ("sim_original", original, 2.6, 1),
             ("sim_copy", copy, 1.4, 0), ("sim_copy", copy, 1.1, 3), ("sim_copy", copy, 2.6, 0)]
    for i, (folder, refl, ppd, turns) in enumerate(shots):
        os.makedirs(os.path.join(root, folder), exist_ok=True)
        Image.fromarray(_photo(refl, ppd, turns, rng)).save(os.path.join(root, folder, f"shot{i}_{ppd}.jpg"), quality=92)
    rows = run([root])
    problems = []
    for folder, _, ppd, turns in shots:
        part = [r for r in rows if r["group"] == folder and r["photo"].endswith(f"_{ppd}.jpg")]
        if len(part) != len(proto.LABELS):
            problems.append(f"{folder} at {ppd} px/dot: {len(part)} of {len(proto.LABELS)} labels read")
        want_positive = folder == "sim_original"
        bad = [r["label"] for r in part if (r["tone"] > 0) != want_positive or (r["key"] > 0) != want_positive]
        if bad:
            problems.append(f"{folder} at {ppd} px/dot: tone on the wrong side for {bad}")
        if turns == 0:                                       # labels were found in their printed order
            for size in ("P7", "P10"):
                seq = [r["label"] for r in sorted((r for r in part if r["label"].startswith(size)), key=lambda r: r["x"])]
                if seq != sorted(seq):
                    problems.append(f"{folder} at {ppd} px/dot: {size} labels named out of order")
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
