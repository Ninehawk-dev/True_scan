# Production Engine — read-only map

Source: 11 files supplied as chat uploads on 2026-09-02 (not present on disk in
this workspace). Nothing was modified. This file is notes only.

Internal name of the system: **PhoneCDP**. Branding on generated labels:
**NINEHAWK**. It is a *copy-detection-pattern (CDP)* anti-counterfeit system:
generate a unique printed pattern → print it on a label → photograph the label
with a phone → decide whether that print is the genuine original or a
photocopy/reprint.

---

## 1. Files, one line each

| File | What it is |
|---|---|
| `app.py` | FastAPI web app. All HTTP endpoints, label PNG/PDF composition. ~1100 lines, the biggest surface. |
| `cdp_engine.py` | The actual engine: pattern generation, DataMatrix seed encoding, capture detection/alignment, the 4 authenticity tests, verdict. Largest and most important file. |
| `cdp_analytics.py` | Per-block scoring + matplotlib plots + multi-page PDF report. Reporting only, not part of the verdict. |
| `database.py` | MongoDB Atlas + Cloudinary layer, with automatic offline fallback. |
| `local_db.py` | Offline fallback store: reimplements the slice of the pymongo API the app uses, backed by JSON files. |
| `config.py` | Paths, port, MongoDB + Cloudinary credentials (hardcoded defaults). |
| `dm_color_config.py` | Single source of truth for DataMatrix module colours (shared by the OpenCV and ReportLab render paths). |
| `_playwright_render.py` | Tiny subprocess script: HTML → PNG via headless Chromium. |
| `Dockerfile` | python:3.11-slim + OpenCV/Chromium/libdmtx system libs, gunicorn + uvicorn workers on :8000. |
| `render.yaml` | Render.com deploy config (docker, free plan, health check `/api/health`), env vars inline. |
| `requirements.txt` | Unpinned for the CV/ML stack, pinned for the web stack. |

**Not uploaded but referenced by the code** (they must exist in the real folder):
- `templates/index.html` — the entire front end
- `static/` — mounted at `/static`; needs `static/img/logo.svg`,
  `static/img/ninehawk_banner.png`, and a generated `ninehawk_banner_b64.txt`
- runtime dirs `patterns/`, `uploads/`, `data/` (auto-created by `config.py`)

---

## 2. What the thing actually does

### 2a. Generation (`POST /api/patterns/generate`)
1. Pick a 32-bit `seed` (random if not supplied).
2. From the seed, build a 512×512 pattern by combining three seeded layers:
   - a **frequency-modulated sine grating** (`generate_frequency_modulated_grating`)
   - a **PRNG macro-block pattern** (16×16 blocks of random grey)
   - **per-block RGB perturbations** (±25 per channel)
3. Draw **4 corner fiducials** (black ring + white disc) — used later to
   fine-align the phone photo.
4. Save PNG → upload to Cloudinary → store a row in Mongo `patterns` → delete
   the local file. The seed is the primary key of the whole system.

The pattern is *never* stored as the source of truth for verification — only
the seed is. The reference image is regenerated deterministically on demand
(`regenerate_reference`). That is the core design idea.

### 2b. The seed → two DataMatrix codes
`cdp_engine.py`, section "DATAMATRIX ENCODING":
```
seed (32-bit)
  → 4-round Feistel encrypt (fixed 8-byte key _FEISTEL_KEY)
  → 7 Base32 chars + 1 weighted check char = 8 chars
  → split → share_a (first 4) + share_b (last 4)
```
Each 4-char share becomes an **8×18 rectangular DataMatrix**. The comments say
why: 8×18 has 18 columns → ~4.9 printer dots per module at 300 DPI, whereas the
old 16×48 gave 1.8 dots and failed on thermal printers.
`recombine_seed_from_dm(a, b)` returns the seed only when the check char passes
— which doubles as the *classifier* for "which DM is Top vs Right".

### 2c. Label layout ("Auth Block")
`calculate_auth_block_layout` places, in integer module units so printed modules
are all identical width:
```
+---------------------+
|      TOP DM         |   ← share_a, landscape
+---------------------+
| PATTERN  | RIGHT DM |   ← share_b, rotated 90° CW
+---------------------+
```
`draw_auth_block_opencv` rasterises it; DMs are scaled INTER_NEAREST then hard
thresholded to pure 0/255 so no grey anti-aliased edges reach the printer.
`dm_color_config.py` optionally colours each *dark* module a distinct hue
(mode is currently `"colored"`), with an asserted luminance ceiling so the
downstream 128 threshold and the decoders are unaffected.

### 2d. The branded label (`/api/patterns/{id}/label-png` and `/label-pdf`)
`_render_label_png_file()` is the odd but deliberate bit:
1. Builds an HTML card (white card, black NINEHAWK banner, repeating watermark
   strip, "SCAN TO AUTHENTICATE", framed QR box) as a big f-string.
2. Puts a **magenta placeholder rectangle** where the Auth Block goes.
3. Renders that HTML to PNG by shelling out to `_playwright_render.py` — a
   separate process specifically to dodge the Windows asyncio SelectorEventLoop
   limitation when Playwright is called from FastAPI's thread pool.
4. Finds the magenta pixels in the PNG, and either fills the hole with the real
   OpenCV-drawn Auth Block (PNG mode) or leaves it white (PDF mode) so
   ReportLab can draw the pattern and every DM module as **vector rects** —
   which is what keeps the print sharp.
5. Saves at 300 DPI metadata so printer drivers don't resample.

The docstring records a real production bug: the label endpoints used to HTTP
call back into their own server; on Render that broke because `config.PORT`
reads Render's injected `PORT` (10000) while gunicorn is hardcoded to 8000.
Hence the in-process refactor.

### 2e. Verification (`POST /api/verify`) — the main pipeline
`cdp_engine.verify_pattern(captured_path)`. Note it takes **only the photo** —
no original file needed.

- **Step 1 — seed recovery** (`extract_seed_from_image`). Two decode paths:
  1. `decode_dm_zxing`: exhaustive 4 preprocessings (raw / gray / CLAHE / Otsu)
     × 4 zxing binarizers = 16 combos, stopping at the first that yields a
     *validated* share pair.
  2. `_pylibdmtx_sweep`: fallback using libdmtx `fit2raw` at shrink 1–4, which
     gives exact perspective corners; validates on the union across levels.
  Both return the same `_ZxingDecoded` namedtuple shim so downstream code is
  path-agnostic. Failure here → verdict `UNABLE_TO_VERIFY` (HTTP 422).
- **Step 1b** — look up `block_size` / `pattern_size` for that seed in Mongo.
  Critical: the DM only carries the seed, and regenerating at the wrong
  block_size yields a completely different random field.
- **Step 2** — rough crop from DM geometry (`detect_and_crop_pattern`).
- **Step 2b** — `align_crop_by_dm_corners`: 8 exact DM corners → one homography
  that warps the full photo straight to canonical 512×512 (align + crop in a
  single resampling).
- **Step 2b+** — `_refine_homography_with_fiducials`: detects the 4 fiducials in
  the rough crop and solves a *crop-space* correction (4 pts → perspective,
  3 pts → affine), with sanity checks (`_MAX_FID_OFFSET`, `_MAX_CORR_DEV`).
  The docstring explains why it isn't mixed into one RANSAC solve with the DM
  corners: extrapolated DM points get rejected as outliers.
- **Step 2c** — `fine_align_via_fiducials`: template-match the ring+disc,
  median translation, applied only if ≥3 of 4 fiducials clear score 0.40.
  Skipped when 2b+ already corrected.
- **Step 3** — `regenerate_reference(seed, block_size, pattern_size)`, in memory.
- **Step 4/4b** — resize ROI to 512×512, quality assessment, NCC sanity check.
- **Step 5** — the four tests, with fiducial regions blanked to the median in
  *both* images so the markers contribute no signal:

  | Test | Weight | Method |
  |---|---|---|
  | `moire` | 0.65 | difference-of-Gaussians bandpass at 3 bands, NCC, weighted, /0.49 |
  | `gradient` | 0.15 | Sobel magnitude histograms, Bhattacharyya, (x−0.60)/0.35 |
  | `correlation` | 0.10 | block-mean Pearson r at finest scale with usable variance, /0.86 |
  | `color` | 0.10 | channel-difference ratios + variance ratio + pixel diff |

- **Step 6** — weighted sum → `AUTHENTIC ≥ 0.65`, `SUSPICIOUS ≥ 0.45`, else
  `COUNTERFEIT`.
- **Step 7** — writes debug PNGs into `uploads/`: `roi_`, `reference_`,
  `aligned_`, `detection_` (annotated full photo), `fiducial_` (marker overlay).

`assess_capture_quality` returns brightness / Laplacian-variance blur /
overexposure / too-far (DM width < 200px) and produces user-facing retake hints.

---

## 3. Honest state of the code — read this before changing anything

- **Calibration is documented as fragile.** The `verify_pattern` docstring says
  so explicitly: after the 2026-07-03 recalibration (moire denominator
  0.25→0.49, corr 0.60→0.86), the moire margin against properly-caught
  counterfeits is **−0.013**, i.e. genuine and counterfeit overlap. "Do not
  treat moire as reliably solved." Also a known gap: fine-alignment fixes false
  COUNTERFEITs on genuine labels but pushes some counterfeits over the
  AUTHENTIC threshold.
- **Four A/B flags at the top of `cdp_engine.py`** (`CDP_FLAG_MOIRE_FINE_BANDS`,
  `CDP_FLAG_MOIRE_NORM_DIVISOR`, `CDP_FLAG_CORR_FINE_BLOCKS`,
  `CDP_FLAG_CORR_COARSE_CAP`) are all `False` — an experiment harness left in.
  `CDP_FLAG_MOIRE_*` are declared but never actually read anywhere.
- **`detect_and_crop_pattern` is Layer 3 only.** It logs "Layer 3 — DM geometry
  fallback (last resort)", but Layers 1 and 2 were removed; it's now the sole
  path. The docstring still describes the deleted 400×600 canvas stage.
- **The legacy path looks broken.** `verify_pattern_legacy` (used by
  `POST /api/verify/batch`) calls `detect_and_crop_pattern(captured_bgr)` with
  no `dm_results_raw`; that returns `(None, …)` and the next line does
  `cropped_bgr.shape` → AttributeError. Batch verify almost certainly 500s.
- **Dead / legacy code** still present: `_marker_crop` (returns None),
  `draw_dm_border`, `detect_dm_border`, `detect_center_marker`,
  `extract_pattern_roi`, `align_captured_image`, `rectify_by_markers`,
  `detect_fiducials`, `align_crop_from_quad`, `_dm_rect_to_corners_cv`,
  the `M1` fiducial constants (`FIDUCIAL_MARKER_SIZE`, `_RING_*`,
  `CENTER_MARKER`), `LABEL_ASPECT_RANGE`, `_extract_pattern_from_label`,
  `config.BORDER_CELL_SIZE`. Most belong to the pre-DataMatrix design.
- **Two `/health` routes**, both defined by a function literally named `health`
  (`/api/health` for Render, `/health` with DB status). Works, but the second
  shadows the first's name.
- **Temp files leak.** The PDF and download endpoints create
  `NamedTemporaryFile(delete=False, dir=DATA_DIR)` and hand them to
  `FileResponse` without ever unlinking. `uploads/` has a 1-day sweeper
  (`cleanup_old_uploads`); `data/` has none.
- **`pdf_extra` / `qr_*` can be unbound** in `_render_label_png_file` if no
  magenta is found in the rendered PNG → `UnboundLocalError` rather than a
  clean error.
- **Verification records are written before the pattern is known.** `/api/verify`
  looks the pattern up by recovered seed; if no registered pattern matches,
  `pattern_id` is stored as `None`, and several downstream endpoints
  (`/api/results`, `_load_aligned_and_reference`) index `v["pattern_id"]`
  assuming it exists.
- **Analytics weights are duplicated.** `cdp_analytics.TEST_DESCRIPTIONS`
  hardcodes 0.65/0.10/0.15/0.10 separately from `cdp_engine`'s constants; they
  agree today but can drift.
- **Windows-era workarounds in a Linux Docker deploy.** The Playwright
  subprocess exists for a Windows asyncio limitation; harmless but worth knowing.

## 4. Security note (factual, not a task)

`config.py` and `render.yaml` both carry **live-looking credentials in
plaintext**: MongoDB Atlas URI with `<redacted>`, and a Cloudinary
cloud name / API key / API secret. `render.yaml` puts the same secrets in the
repo. If this folder ever gets a git remote, those should be rotated and moved
to env-only. Flagging only — nothing was changed.

## 5. Deploy shape

`Dockerfile` → gunicorn, 2 uvicorn workers, `--timeout 120`, bound to **:8000**,
while `config.PORT` honours `$PORT`. On Render those disagree (Render injects
10000); it works because Render's health check goes through the proxy, but any
code that self-calls via `config.PORT` will fail — which is exactly the bug the
label refactor fixed.

Runtime dependencies beyond pip: `libdmtx0t64`, OpenCV's `libgl1`/`libglib2.0-0`,
and the full Chromium library set for Playwright.
