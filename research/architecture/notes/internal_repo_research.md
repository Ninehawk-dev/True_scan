# What the TrueScan repo's own research and docs say about the CDP engine's limits

Scope: only files inside `D:\TrueScan_EngineProd-main\TrueScan_EngineProd-main` (read-only). All citations are repo-relative paths with line numbers. "Measured" means a number the repo reports from a test run. "Hypothesis" means the authors' explanation or expectation, not something they measured. Inferences in each section are mine and are labelled as inferences.

Dates in the repo, to place the evidence in order: label branch changes 2026-03-26 ([ALGORITHM_CHANGES.md L5](research/notes/ALGORITHM_CHANGES.md)); photocopy discrimination study 2026-06-25 ([counterfeit_discrimination_research.md L5](research/notes/counterfeit_discrimination_research.md)); fine-alignment gap 2026-07-02 and recalibration 2026-07-03 ([cdp_engine.py L3270-3284](algorithm/cdp_engine.py)); grating mod_depth change 2026-07-08 ([cdp_engine.py L52-58](algorithm/cdp_engine.py)); ARCHITECTURE.md written 2026-12-15 ([ARCHITECTURE.md L3](docs/ARCHITECTURE.md)). The Phase 1 report and TEST_CASES.md carry no date.

---

## Q1. What test data exists, and what accuracy or margins were measured?

### Takeaway
The evidence comes from small sets on a single label design at 7.5 mm: 12 Phase 1 cases (8 genuine, 2 photo-reprint fakes, 1 wrong ID, 1 screen photo), a 10-image photocopy study (8 genuine, 2 photocopies), and one recalibration set of 38 genuine and 9 counterfeit captures from 5 phones. After recalibration the moiré margin between genuine and counterfeit is negative (−0.013), so the two classes overlap on the main test. No false-accept or false-reject rate exists for any population larger than these sets.

### Cited findings

**Dataset A: Phase 1 test report (12 cases, 7.5 mm, label-embedded, 16×16 blocks). Measured.**
- Header reads "Print Size: 7.5mm | Pattern Type: Label-embedded | Block Size: 16×16", and the result is "12/12 passed". — [Phase1_Test_Report_v2 (converted) L3-8](graphify-out/converted/Phase1_Test_Report_v2_d9146001.md)
- Genuine TC-01 to TC-08 (straight-on, ~30° angle, 90° and 180° rotation, low light, glare/flash, far away, motion blur) all came back AUTHENTIC, with confidence between 78.5% (low light) and 86.1% (30° angle). — [Phase1 report L11-33](graphify-out/converted/Phase1_Test_Report_v2_d9146001.md)
- Counterfeits: TC-09 "print → photo → reprint → photo" scored COUNTERFEIT at 44.1%, and TC-10 (same, at an angle) scored COUNTERFEIT at 43.9%. — [Phase1 report L35-39](graphify-out/converted/Phase1_Test_Report_v2_d9146001.md)
- TC-11, a wrong pattern ID against a genuine print, scored 3.3%. TC-12, a screenshot of the label photographed on a screen, scored 5.8%. — [Phase1 report L41-45](graphify-out/converted/Phase1_Test_Report_v2_d9146001.md)
- Per-test scores: every genuine case had moiré = 1.000 and correlation = 1.000, with gradient 0.146–0.455 and colour 0.126–0.430. TC-09 had moiré 0.481, corr 1.000, gradient 0.014. TC-10 had moiré 0.504, corr 0.718, gradient 0.089. — [TEST_CASES.md L8-174](research/notes/TEST_CASES.md)
- Margin implied by Phase 1: the lowest genuine confidence (78.5%) sits about 34 points above the highest fake (44.1%). This was measured on photo-reprint fakes only (see Q2). — [Phase1 report L23-39](graphify-out/converted/Phase1_Test_Report_v2_d9146001.md)
- The report's numbers are hardcoded into the script that generates the .docx (for example TC-01 "confidence": "82.3%"). Photos came from a folder named "Akshat Testing Photos". — [generate_test_report.py L8-25](research/experiments/generate_test_report.py)
- Phase 2 cases TC-13 to TC-27 (yellow light, shadows, low-quality camera, smudge, crease, water, fading, scratches, **high-quality-printer counterfeit (TC-21)**, a fake at a different size (TC-22), a printed screenshot (TC-23), a colour-corrected reprint (TC-24), two labels in frame, plastic wrap, overlap) are listed with **empty result fields**. They were never run or never recorded. — [TEST_CASES.md L212-499](research/notes/TEST_CASES.md)

**Dataset B: photocopy discrimination study, 2026-06-25 (10 images, one label, one seed). Measured.**
- Label seed 1079726699. The fakes were made as a "Direct photocopy using Canon GM4000 Series printer/copier function (optical flatbed scan → reprint at same scale)". tc-01 to tc-08 are genuine first-generation prints photographed by phone, and tc-09 and tc-10 are photocopies. — [counterfeit_discrimination_research.md L7-11](research/notes/counterfeit_discrimination_research.md)
- Baseline: **all 10 scored AUTHENTIC, including both photocopies (tc-09 79.5%, tc-10 92.8%)**. Genuine scores ranged 68.3%–92.4%. corr = 1.000 on every image, and gradient 0.899–0.971 on every image. — [counterfeit_discrimination_research.md L15-30](research/notes/counterfeit_discrimination_research.md)
- Raw bandpass NCC: genuine 0.154–0.2525, photocopies 0.1998 and 0.2788. tc-09 falls inside the genuine range. — [counterfeit_discrimination_research.md L46-67](research/notes/counterfeit_discrimination_research.md)
- The phone and the printer used for the genuine labels are not named in this note.

**Dataset C: recalibration set, 2026-07-03 (5 phones). Measured.**
- "original 8-sample single-phone batch plus 4 additional phones (5 phones total, 38 non-outlier genuine cases, 9 non-outlier counterfeit cases). 3 cases excluded as outliers (2 genuine with capture/alignment failures, 1 counterfeit with unexplained low score…)". — [cdp_engine.py L3278-3284](algorithm/cdp_engine.py)
- Post-recalibration margins in normalised space: **corr gap = +0.026 ("healthy")** and **moiré gap = −0.013 ("FRAGILE … Modest additional phone or lighting variance could flip this. Do not treat moire as reliably solved.")**. — [cdp_engine.py L3286-3292](algorithm/cdp_engine.py)
- The correlation divisor was fitted as max genuine pearson_r 0.8294 (38 cases, 5 phones) / 0.96 = 0.86. — [cdp_engine.py L2000-2001](algorithm/cdp_engine.py)
- The margins are measured only "vs properly-caught counterfeits". Fakes that pass fine-alignment are a separate failure (Q2). — [cdp_engine.py L3286-3298](algorithm/cdp_engine.py)

**Dataset D: capture-distance calibration (42 samples). Measured.**
- "Calibrated against 42-sample data: samples at 217–255px all scored AUTHENTIC, so 200px is used as the is_too_far threshold." The width is the top DataMatrix's width in camera pixels. — [cdp_engine.py L2188-2191](algorithm/cdp_engine.py); also [cdp_engine.py L26-28](algorithm/cdp_engine.py)
- The brightness thresholds (mean below 45 is very dark, below 70 is low light), blur (Laplacian variance below 60) and overexposure (more than 8% of pixels above 245) were "empirically calibrated". The sample count behind them is not stated. — [cdp_engine.py L2179-2202](algorithm/cdp_engine.py)

**Experiment scripts: what they were used for.**
- `diag_finealign.py` compares Step 2b and Step 2c crops on "50 samples across 4 phone sets". — [diag_finealign.py L1-6](research/experiments/diag_finealign.py)
- `diag_offset.py`, `diag_ransac.py`, `diag_zxing_corners.py` and `test.py` are alignment and DataMatrix-corner diagnostics on tc-01/03/07/09. `test_dm_libraries.py` compares DataMatrix decoder libraries on tc-01 and tc-03. `batch_test_runner.py` and `cdp_batch_pdf.py` are a batch-to-PDF report runner. None of them measures accuracy on a larger set. — [research/experiments/*.py headers](research/experiments/)
- Calibration tooling exists for future labelled data, with leave-one-physical-item-out balanced accuracy and a minimum of 5 per class. No fitted results are stored in the repo. — [calibration.py L1-8, L18-19, L105-109](algorithm/calibration.py)

### Inferences
- The largest labelled set is 38 genuine and 9 counterfeit captures. That is far too small to quote a false-accept rate. With 9 fakes, even 9/9 caught would leave a 95% upper bound on the miss rate of roughly 30% (rule of three: 3/9). So no defensible accuracy number exists today.
- The Phase 1 "12/12" result and the June study measured different engine versions on different counterfeit types. In Phase 1 genuine gradient was 0.15–0.46; in the June baseline it was 0.90–0.97 ([TEST_CASES.md L17](research/notes/TEST_CASES.md) vs [counterfeit_discrimination_research.md L19-26](research/notes/counterfeit_discrimination_research.md)). The two sets cannot be pooled.
- The repo never names the printer used for genuine labels. The DataMatrix analysis assumes 300 DPI thermal transfer ([data_matrix_analysis.md L3, L33](research/notes/data_matrix_analysis.md)).

### Gaps
- No device models (phones), genuine-label printer model or substrate are recorded anywhere.
- No timing (generation or verification latency) is measured. ARCHITECTURE.md says so too ([ARCHITECTURE.md L295](docs/ARCHITECTURE.md)).
- The 38/9 and 42-sample datasets are not in the repo. Only their summaries in code comments are.
- Nothing has been tested at 15 mm (see Q3).

---

## Q2. Which attack types were tested, and which does the engine fail to catch?

### Takeaway
The engine catches crude attacks: a photo of a screen, a wrong or mismatched pattern, and a phone-photo-then-reprint. It **fails on a flatbed photocopy** (Canon GM4000 copier): both copies scored AUTHENTIC at baseline. The authors also record that counterfeits which pass the newer fine-alignment step cross the AUTHENTIC threshold. High-quality-printer reprints, colour-corrected reprints and printed screenshots were planned but never tested.

### Cited findings

| Attack | Tested? | Result | Source |
|---|---|---|---|
| Photo of a screen showing the label | Yes, 1 case | COUNTERFEIT, 5.8% | [Phase1 report L44-45](graphify-out/converted/Phase1_Test_Report_v2_d9146001.md) |
| Wrong pattern ID against a genuine print | Yes, 1 case | COUNTERFEIT, 3.3% | [Phase1 report L41-42](graphify-out/converted/Phase1_Test_Report_v2_d9146001.md) |
| Print → phone photo → reprint → photo | Yes, 2 cases | COUNTERFEIT, 44.1% and 43.9% | [Phase1 report L35-39](graphify-out/converted/Phase1_Test_Report_v2_d9146001.md) |
| Flatbed photocopy (scan and reprint at the same scale, Canon GM4000) | Yes, 2 cases | **AUTHENTIC 79.5% and 92.8% (both missed)** | [counterfeit_discrimination_research.md L9, L27-30](research/notes/counterfeit_discrimination_research.md) |
| High-quality printer counterfeit (TC-21) | Planned only | No result | [TEST_CASES.md L350-363](research/notes/TEST_CASES.md) |
| Different print size (TC-22), printed screenshot (TC-23), colour-corrected reprint (TC-24) | Planned only | No result | [TEST_CASES.md L367-414](research/notes/TEST_CASES.md) |
| Clean digital copy (PNG) | Implicitly | An old template-match shortcut gave "artificial 100% scores on digital copies (including potential counterfeits)", so it was commented out | [FLOW_COMPARISON.md L101](research/notes/FLOW_COMPARISON.md); [ALGORITHM_CHANGES.md L146-154, L301](research/notes/ALGORITHM_CHANGES.md) |

- **Why the photocopy fools it (authors' explanation, partly measured).** The copier reproduces the 16 px PRNG blocks "perfectly → corr=1.0", the sigma 2–8 grating "faithfully → moire=1.0 for tc-10", and gradient "cleanly → grad=0.93". "The photocopy is essentially a perfect reproduction at the scales currently being measured." The score values are measured. The mechanism is the authors' interpretation. — [counterfeit_discrimination_research.md L36-44](research/notes/counterfeit_discrimination_research.md)
- "corr=1.0 and grad=0.93 for all images — these two metrics provide zero discrimination" against this attack. Measured. — [counterfeit_discrimination_research.md L30](research/notes/counterfeit_discrimination_research.md)
- **Hypothesis, with supporting numbers:** "The flatbed photocopy reproduces the grating more faithfully than a phone camera does." tc-10 raw bandpass 0.2788 is above the genuine ceiling of 0.2525. — [counterfeit_discrimination_research.md L67-69](research/notes/counterfeit_discrimination_research.md)
- **Open failure recorded in code (2026-07-02/03):** fine-alignment "fixes false COUNTERFEIT verdicts on genuine labels … However, it also raises moire/corr scores for tc-09/tc-10-style counterfeits that successfully pass through fine-alignment, causing them to cross THRESHOLD_AUTHENTIC. This is a separate open problem — recalibrating the denominators does not address it." — [cdp_engine.py L3270-3276](algorithm/cdp_engine.py)
- "For tc-09/tc-10-style counterfeits that successfully pass fine-alignment: moire and corr scores both overlap with the genuine range regardless of denominator. These cases need additional detection mechanisms (higher-frequency CDP pattern features that survive printing more distinctly)". The authors' conclusion. — [cdp_engine.py L3294-3298](algorithm/cdp_engine.py)
- The engine's own constant comment notes that "Correlation (PRNG block) can score high on quality counterfeits, so weight reduced." — [cdp_engine.py L83-84](algorithm/cdp_engine.py)
- The calibration code says: "copying flattens fine print texture, and on real scans these separate originals from copies where the scores do not." This is a claim with no numbers stored in the repo. — [calibration.py L14-16](algorithm/calibration.py); [calibration_api.py L30-33](backend/api/calibration_api.py)

### Inferences
- The attack that matters commercially, a decent copier or scan-and-reprint at the same scale, is the one the engine is documented to miss. Phase 1's "12/12" covered only weaker attacks. It should not be quoted as evidence of copy resistance.
- "tc-09/tc-10" names a different physical fake in each dataset: photo-reprint in Phase 1, GM4000 photocopy in June. A report must not mix them.

### Gaps
- No test of a professional scanner at 1200+ DPI with reprint on an equal or better printer, the same printer model, inkjet versus laser, or the thermal printer used for genuine labels.
- No test of a pattern regenerated from a leaked seed. That attack applies because the Feistel key is in source code (Q5/Q7).

---

## Q3. What the research says about print resolution, module size, 7.5 mm vs 15 mm, and printer DPI

### Takeaway
The repo's resolution analysis covers the **DataMatrix**, not the CDP texture. At 7.5 mm wide and 300 DPI, only an 8×18 DataMatrix gets about 4.9 dots per module; the old 16×48 gave 1.84 dots and "fails (muddy)". All recorded CDP testing was at 7.5 mm, yet the brand dashboard's label download defaults to 15 mm. No study ties CDP discrimination to print DPI.

### Cited findings
- Assumptions: "Pattern size = 7.5 mm. Printer: 300 DPI (1 dot ≈ 0.0846 mm)". The analysis targets "thermal-transfer print survivability at 300 DPI". — [data_matrix_analysis.md L3, L31-33](research/notes/data_matrix_analysis.md)
- Module width at 7.5 mm: 16×48 → 0.156 mm = 1.84 dots, "❌ Fails (Muddy)". 8×32 → 0.234 mm = 2.76 dots, "⚠️ High Risk". 8×18 → 0.416 mm = 4.92 dots, "✅ Safe". — [data_matrix_analysis.md L37-41](research/notes/data_matrix_analysis.md)
- The authors put dot gain at "usually spreading about 0.5 to 1 dot per edge". This is a stated rule of thumb, not measured here. — [data_matrix_analysis.md L48](research/notes/data_matrix_analysis.md)
- Minimum safe pattern widths for at least 4 dots per module: 8×18 needs 6.1 mm at 300 DPI or 3.0 mm at 600 DPI; 16×48 needs 16.3 mm or 8.1 mm. "Since your pattern width is 7.5 mm, 8x18 is the only symbol size capable of reliable 300 DPI printing." — [data_matrix_analysis.md L77-84](research/notes/data_matrix_analysis.md)
- The code adopted 8×18, citing "0.417 mm/module → 4.9 printer-dots @ 300 DPI" and "16x48 … 1.8 dots (fails on thermal)". — [cdp_engine.py L2377-2382, L2483-2485](algorithm/cdp_engine.py)
- The note recommended 4 hex chars plus a 1-char CRC per DataMatrix. The code instead uses Base32 with one check char across 8 chars split 4/4. Both fit 8×18. — [data_matrix_analysis.md L54-64](research/notes/data_matrix_analysis.md) vs [cdp_engine.py L2367-2371](algorithm/cdp_engine.py)
- 7.5 mm and 15 mm both exist as download options ("Label PDF - 15mm", "Label PDF - 7.5mm"). — [ALGORITHM_CHANGES.md L249-252](research/notes/ALGORITHM_CHANGES.md)
- All recorded tests used 7.5 mm. — [TEST_CASES.md L2](research/notes/TEST_CASES.md); [Phase1 report L4](graphify-out/converted/Phase1_Test_Report_v2_d9146001.md)
- The brand label-file endpoint defaults to `size_mm=15`. — [brand_api.py L365](backend/api/brand_api.py)
- ARCHITECTURE.md: "The CDP pattern is only about 89 printer dots wide at 300 DPI" (7.5 mm), and colour DataMatrix modules "may read poorly on a mono or narrow-LED line camera". — [ARCHITECTURE.md L294](docs/ARCHITECTURE.md)
- Capture resolution: a phone capture of a 7.5 mm pattern "arrives at roughly 200-250 px" (DataMatrix width 217–255 px across 42 samples). The engine then upsamples to 512×512 with LANCZOS4, "which invents high-frequency detail that never existed". The finest moiré band (sigma 1–2 px in 512-space), weighted 0.50 within a test weighted 0.65, "measures interpolation artefacts". — [cdp_engine.py L26-33](algorithm/cdp_engine.py); band weights at [cdp_engine.py L1928-1932](algorithm/cdp_engine.py)
- The pattern is 512×512 with 16 px PRNG blocks. The grating base frequency is 8–14 cycles across the pattern. — [cdp_engine.py L47-50, L3234](algorithm/cdp_engine.py)

### Inferences (my arithmetic from the cited numbers, not stated in the repo)
- At 7.5 mm, one pattern pixel is 7.5/512 ≈ 0.0146 mm, about 1/5.8 of a 300 DPI dot (0.0846 mm). The digital pattern is therefore about 6× finer than the printer can render. A 16 px PRNG block is about 0.234 mm, or 2.8 dots: the same "high risk" size the authors flagged for DataMatrix modules. One grating period at 14 cycles is about 0.54 mm, or 6.3 dots.
- The finest moiré band (sigma 1–2 px in 512-space ≈ 0.015–0.03 mm) is below both the printer dot and the phone's sample grid (~230 px across 7.5 mm ≈ 0.033 mm per pixel). This supports the authors' Point 5 warning that this band measures interpolation, not print.
- At 15 mm the same 512 px pattern gets about 177 dots (2.9 px per dot), and blocks get about 5.5 dots. 15 mm is the only tested-or-offered size where PRNG blocks clear the authors' own "at least 4 dots" rule at 300 DPI. It is untested for CDP discrimination, though.
- Raising print resolution on genuine labels does not by itself beat a same-scale photocopy. The June study shows the copier reproduces everything the tests measure. Discrimination needs features that sit between the genuine printer's limit and a copier's limit, and the repo has not established such a band (the Point 1 attempt failed, Q4).

### Gaps
- No measured relationship between printer DPI or print technology and CDP scores. Nothing was tested at 600 DPI, or with thermal versus inkjet versus offset for genuine labels.
- No test at 15 mm, even though it is the dashboard default.

---

## Q4. Improvements proposed but not merged, and their expected effect

### Takeaway
Five A/B flags and a "too-perfect" penalty exist only as experiments. Points 1–4 were measured and rejected. The too-perfect penalty caught 1 of 2 photocopies in a 10-image test and is **not in the engine code**. Native-resolution scoring (Point 5) is implemented behind a flag that is off, and it needs a re-fit before use. No results for it exist.

### Cited findings
- Flags, all `False`: `CDP_FLAG_MOIRE_FINE_BANDS`, `CDP_FLAG_MOIRE_NORM_DIVISOR`, `CDP_FLAG_CORR_FINE_BLOCKS`, `CDP_FLAG_CORR_COARSE_CAP`, `CDP_FLAG_SCORE_AT_CAPTURE_RES`. — [cdp_engine.py L19-39](algorithm/cdp_engine.py)
- The two `CDP_FLAG_MOIRE_*` flags "are declared but never actually read anywhere". — [ENGINE_MAP.md L162-165](docs/ENGINE_MAP.md). Consistent with the code: the moiré bands are fixed at L1928-1932 with no flag check, and the correlation flags are read at L2004-2014 and L2110-2120 ([cdp_engine.py](algorithm/cdp_engine.py)).

| Proposal | Hypothesis | Measured result | Status | Source |
|---|---|---|---|---|
| Point 1: finer moiré bands (sigma 0.4–0.8) | Below the copier's fidelity | "Opposite of expected": all 10 SUSPICIOUS; genuine moiré 0.277–0.479; copy tc-10 0.556, still highest | Rejected | [counterfeit_discrimination_research.md L73-97](research/notes/counterfeit_discrimination_research.md) |
| Point 2: moiré divisor 0.25 → 0.18 | Compensate Point 1 | No effect on its own | Rejected | [same, L101-109](research/notes/counterfeit_discrimination_research.md) |
| Point 3: 4 px / 8 px correlation blocks | Copier averages out fine blocks | corr = 1.0 for all, copies included, at every block size | Rejected | [same, L113-137](research/notes/counterfeit_discrimination_research.md) |
| Point 4: cap coarse-block score | Stop a perfect 16 px match scoring full | "Hurts genuine prints equally" | Rejected | [same, L141-147](research/notes/counterfeit_discrimination_research.md) |
| Too-perfect bandpass penalty (ceiling 0.255, slope 8.0) | A phone always loses some fine fidelity; a copy is "too perfect" | tc-10: moiré 1.000 → 0.353, now SUSPICIOUS (caught). tc-09: unchanged, AUTHENTIC (missed). All 8 genuine unchanged | **Not in engine** (no `GENUINE_BANDPASS_CEILING` anywhere in cdp_engine.py; the moiré return at L1942 is a plain `score / 0.49`) | [same, L151-183](research/notes/counterfeit_discrimination_research.md); [cdp_engine.py L1926-1942](algorithm/cdp_engine.py) |
| Point 5: score at capture resolution | Stop scoring interpolated pixels | No result recorded. Code warns the denominators (moiré 0.49, corr 0.86, gradient 0.35) "were fitted at 512 and are NOT valid … Re-fit them on labelled captures before trusting verdicts" | Implemented, flag off | [cdp_engine.py L26-39, L3531-3551](algorithm/cdp_engine.py) |

- The authors' own caveat on the penalty: tc-09 "falls within the genuine range … More counterfeit samples needed to determine if this is consistent." — [counterfeit_discrimination_research.md L183](research/notes/counterfeit_discrimination_research.md)
- Rejected earlier: a template-match shortcut that returned 100% on digital copies. Its NCC > 0.90 rule is described in [ALGORITHM_CHANGES.md L146-154](research/notes/ALGORITHM_CHANGES.md), and its removal in [FLOW_COMPARISON.md L101](research/notes/FLOW_COMPARISON.md).
- An alternative already in the backend: "texture" features (high_freq, mid_freq, local_contrast, roi_px) computed from the aligned crop, used only by the calibration "image" model. — [calibration_api.py L29-54](backend/api/calibration_api.py); [calibration.py L16](algorithm/calibration.py)

### Inferences
- The penalty's ceiling (0.255) sits 0.0025 above the highest of 8 genuine images from one phone (0.2525). That is fitted to the sample. It would likely flag genuine captures from sharper phones or better light, and it misses a lower-quality copy. It also predates the 2026-07-03 changes (fine-alignment, new denominators, 5 phones), which change the raw distributions. Its 1-of-2 result cannot be carried forward.
- A "too perfect" rule turns the moiré test into a two-sided window. Genuine captures then have to land in a band that phone quality, distance and light all move. That works against the 5-phone variance the recalibration already found.
- Point 5 is the most principled fix in the repo, since it stops scoring invented pixels. But with the flag on, the engine is uncalibrated until it is re-fit on labelled data.

### Gaps
- No measured effect for Point 5, and none for the texture features. The calibration accuracies are computed at runtime and never recorded in the repo.

---

## Q5. What calibration and the published model do, and the known bugs

### Takeaway
Calibration fits a simple rule (a confidence threshold, logistic weights over the four scores, or an "image" model that adds texture) on labelled scans, with honest leave-one-item-out accuracy. A model reaches the live scanner only when explicitly published. **The image model can never apply to live scans**, because the live path does not pass texture data. Batch verify crashes. The seed scheme has a hardcoded key and 8-way aliasing. Several other defects are documented.

### Cited findings

**Calibration (`algorithm/calibration.py`)**
- "produces a rule used *only* inside the calibration section. The live scanner keeps the engine's own thresholds". The accuracy is "leave-one-out, so the number is measured on scans the rule was not fitted on". — [calibration.py L1-8](algorithm/calibration.py)
- Needs at least 5 per class to fit anything, and at least 10 per class for weights. — [calibration.py L18-19, L61-62](algorithm/calibration.py)
- Folds hold out a whole physical item, "not one photo", so repeat photos cannot flatter the result. — [calibration.py L105-109](algorithm/calibration.py)
- Picks the best of threshold, weights or image by held-out balanced accuracy, and also reports the engine's own balanced accuracy for comparison. — [calibration.py L95-96, L132-148](algorithm/calibration.py)
- `apply` returns only AUTHENTIC or COUNTERFEIT, never SUSPICIOUS. An image model without texture returns `verdict None, "needs image measurements"`. — [calibration.py L152-167](algorithm/calibration.py)

**Published model (`backend/published_model.py`)**
- Publishing takes a frozen snapshot. With nothing published, `/api/verify` "behaves exactly as it always has". Publishes are versioned and can be withdrawn or restored. — [published_model.py L1-11, L52-88](backend/published_model.py)
- **Bug:** `judge()` calls `calibration.apply(model, result.get("scores"), result.get("confidence"))` with **no texture argument**. — [published_model.py L34](backend/published_model.py). So a published `kind == "image"` model always returns verdict None and falls back to "engine thresholds (model N did not apply)". — [published_model.py L36-39](backend/published_model.py); [calibration.py L157-159](algorithm/calibration.py). The calibration section does pass texture ([calibration_api.py L136, L183, L257](backend/api/calibration_api.py)), so the lab and production disagree. ARCHITECTURE.md lists this as a known weakness. — [ARCHITECTURE.md L47](docs/ARCHITECTURE.md)
- `flip_report` also passes no texture, so image models show as "undecided" in the pre-publish evidence. — [published_model.py L147-150](backend/published_model.py)
- Live wiring: `/api/verify` runs `verify_pattern`, then `published_model.judge(result)`. — [app.py L1013-1017](backend/app.py)

**Other known bugs and risks**
- **Batch verify is broken:** `/api/verify/batch` calls `verify_pattern_legacy` ([app.py L1144-1146](backend/app.py)), which calls `detect_and_crop_pattern(captured_bgr)` with no `dm_results_raw` ([cdp_engine.py L2258](algorithm/cdp_engine.py)). That returns `None` at [cdp_engine.py L1355-1357](algorithm/cdp_engine.py), and the next line runs `cropped_bgr.shape` ([cdp_engine.py L2259](algorithm/cdp_engine.py)), raising AttributeError. ENGINE_MAP: "Batch verify almost certainly 500s." — [ENGINE_MAP.md L169-172](docs/ENGINE_MAP.md)
- **Hardcoded Feistel key:** `_FEISTEL_KEY = bytes([0xA7, 0x3E, …])` in source. — [cdp_engine.py L2385-2386](algorithm/cdp_engine.py). ARCHITECTURE.md: "anyone with the source can mint valid-looking codes". — [ARCHITECTURE.md L37](docs/ARCHITECTURE.md). The code comment frames the Feistel step only as preventing "trivial human readability". — [cdp_engine.py L2381](algorithm/cdp_engine.py)
- **Seed aliasing:** 7 Base32 chars = 35 bits, masked with `& 0xFFFFFFFF` at decode ([cdp_engine.py L2521](algorithm/cdp_engine.py)), so the first character's top 3 bits are ignored. "Eight strings decode to the same seed", and there is no unique index on `seed`. — [ARCHITECTURE.md L37, L134](docs/ARCHITECTURE.md)
- **Fragile calibration and the fine-alignment gap:** see Q1/Q2. — [cdp_engine.py L3270-3298](algorithm/cdp_engine.py); [ENGINE_MAP.md L155-161](docs/ENGINE_MAP.md)
- **Grating parameter change:** mod_depth was [0.2, 0.5) until 2026-07-08, now [0.05, 0.15), drawn from a seeded RNG at regeneration. — [cdp_engine.py L52-58, L3233-3238](algorithm/cdp_engine.py)
- **Other defects** per ENGINE_MAP: dead legacy code; `detect_and_crop_pattern` now has a single path (Layer 3 only); temp files leak in `data/`; possible `UnboundLocalError` in label rendering; verification records with `pattern_id=None` break later endpoints; analytics weights duplicated; credentials in `config.py` and `render.yaml`. — [ENGINE_MAP.md L166-207](docs/ENGINE_MAP.md)
- Weights and thresholds are unversioned: "the engine constants are unversioned". — [ARCHITECTURE.md L47](docs/ARCHITECTURE.md)

### Inferences
- If a pattern was printed before 2026-07-08, and its mod_depth was neither stored nor passed as `mod_depth_override`, regeneration today would produce a different grating from the one printed. That would depress moiré scores for older labels. I did not verify whether mod_depth is stored per pattern, so this is unconfirmed.
- Since calibration's image model is the only mechanism aimed at the documented copy failure ("copying flattens fine print texture"), the texture-passing bug means the one candidate fix for photocopies cannot reach shoppers.

### Gaps
- No record of whether any model was ever published, or of the accuracies calibration produced.
- Not verified whether `mod_depth` is persisted per pattern.

---

## Q6. What the docs say the product, flows and roles should be, and where docs and code differ

### Takeaway
There are three generations of documentation. DOCUMENTATION.md describes an early prototype (SQLite, vanilla JS, FFT moiré, weights 40/30/20/10, thresholds 0.70/0.50, verification against the original file). ENGINE_MAP.md accurately describes the current DataMatrix-seeded engine. ARCHITECTURE.md is an unimplemented design (QR token plus CDP, vendor lifecycle, WhatsApp, Phase 2 print check). Code roles are brand_admin, brand_member, partner and godmode, with no vendor org.

### Cited findings
**Product intent**
- DOCUMENTATION.md: "An original printed pattern will degrade once (print). A counterfeit copy degrades twice (print → scan/photo → reprint)." — [DOCUMENTATION.md L26-28](docs/DOCUMENTATION.md)
- ENGINE_MAP.md: generate pattern → print → phone photo → decide "genuine original or a photocopy/reprint". The seed is the primary key, and the reference image is regenerated on demand. — [ENGINE_MAP.md L6-10, L51-53](docs/ENGINE_MAP.md)
- ARCHITECTURE.md (status "design, not yet implemented"): brand logins; codes assigned to printing vendors with assigned/printed/rejected/pending tracking; encrypted records; separate roles; web or WhatsApp verification; every scan recorded; Phase 2 print check. — [ARCHITECTURE.md L3-4, L18-26](docs/ARCHITECTURE.md)
- Design stance: "The copy-detection photo check is useful but not strong enough to carry everything alone … So the design leans first on **code lifecycle plus scan history** … and uses CDP as a second layer." — [ARCHITECTURE.md L28](docs/ARCHITECTURE.md)

**Flows (ARCHITECTURE.md, proposed)**
- The label carries a QR code (96-bit random token, 20 Base32 chars) plus the existing SecureCode block (DataMatrix pair plus CDP). The seed is bound to the token in the database, and a photo check must decode a seed equal to the token's seed. — [ARCHITECTURE.md L121-135](docs/ARCHITECTURE.md)
- Verification has two levels: Level 1 is an instant QR lookup (registered, printed, scan history); Level 2 is a CDP photo check run on a worker. Unknown tokens are "Never shown as 'counterfeit'". — [ARCHITECTURE.md L190-204](docs/ARCHITECTURE.md)
- Lifecycle: GENERATED → ALLOCATED → RELEASED → PRINTED_OK / REJECTED / VOIDED → ACTIVATED → IN_MARKET → FLAGGED / RECALLED / BLOCKED, with reconciliation `allocated = printed_ok + rejected + voided + unused`. — [ARCHITECTURE.md L152-170](docs/ARCHITECTURE.md)
- Scan-time risk rules: unknown or not-printed token; too many devices; impossible travel (100 km in 6 h); IP bursts; recalled batch. — [ARCHITECTURE.md L229-239](docs/ARCHITECTURE.md)
- Phase 2 checks: QR grade (an "OpenCV approximation of ISO 15415"), image quality, DataMatrix decode effort, wrong code, duplicate, and pattern-versus-reference via `_ncc_thumbnail` and per-block maps. — [ARCHITECTURE.md L280-291](docs/ARCHITECTURE.md)

**Roles**
- In code: `brand_admin`, `brand_member`, `partner`, `godmode`; godmode is hardcoded in auth. — [ARCHITECTURE.md L36](docs/ARCHITECTURE.md); [auth.py L30, L67](backend/auth.py); [brand_api.py L31, L50](backend/api/brand_api.py)
- Proposed: platform admin with MFA, brand_admin, brand_member, vendor_admin, vendor_operator, print-check station (device key), and anonymous customer. — [ARCHITECTURE.md L66-73](docs/ARCHITECTURE.md)
- Current gaps per ARCHITECTURE: job status always "ready"; no lifecycle; nothing encrypted; public Cloudinary scan photos; no WhatsApp; alerts computed only at read time; one gunicorn worker on Render free tier; silent fallback to a local JSON DB. — [ARCHITECTURE.md L34-45](docs/ARCHITECTURE.md)

**Doc vs code differences**

| Item | DOCUMENTATION.md says | Code / ENGINE_MAP says |
|---|---|---|
| Weights | moiré 0.40, colour 0.30, corr 0.20, gradient 0.10 ([L389-448](docs/DOCUMENTATION.md)) | moiré 0.65, colour 0.10, corr 0.10, gradient 0.15 ([cdp_engine.py L85-88](algorithm/cdp_engine.py)) |
| Thresholds | AUTHENTIC ≥ 0.70, SUSPICIOUS ≥ 0.50 ([L451-455, L951-952](docs/DOCUMENTATION.md)); UI gauge at 50/70 ([L828](docs/DOCUMENTATION.md)) | 0.65 / 0.45 ([cdp_engine.py L91-92](algorithm/cdp_engine.py)) |
| Moiré method | FFT log-spectrum difference, `1 − diff/0.20` ([L395-400](docs/DOCUMENTATION.md)) | 3-band DoG bandpass NCC, `/0.49` ([cdp_engine.py L1926-1942](algorithm/cdp_engine.py)) |
| Correlation | best of 8/16/32/64 blocks, `/0.4` ([L423-429](docs/DOCUMENTATION.md)) | block-scale configs with divisor 0.86 at block_size ([cdp_engine.py L2000-2014](algorithm/cdp_engine.py)) |
| Grating mod_depth | 0.2–0.5 ([L68](docs/DOCUMENTATION.md)) | 0.05–0.15 since 2026-07-08 ([cdp_engine.py L52-58](algorithm/cdp_engine.py)) |
| Verification input | compares the photo against "the original digital version" ([L26](docs/DOCUMENTATION.md)) | photo only; seed decoded from DataMatrix; reference regenerated ([ENGINE_MAP.md L104-107](docs/ENGINE_MAP.md)) |
| Database / frontend | SQLite + SQLAlchemy; vanilla JS SPA ([L45-46](docs/DOCUMENTATION.md)) | MongoDB Atlas + Cloudinary with local JSON fallback ([ENGINE_MAP.md L21-22](docs/ENGINE_MAP.md)); React webapp + dashboard ([CLAUDE.md layout](CLAUDE.md)) |
| Batch verify | listed as a capability ([L36](docs/DOCUMENTATION.md)) | broken (Q5) |
| Template matching | described as active, giving 100% on label PNGs ([ALGORITHM_CHANGES.md L146-154](research/notes/ALGORITHM_CHANGES.md)) | commented out because it gave 100% on digital copies ([FLOW_COMPARISON.md L101](research/notes/FLOW_COMPARISON.md)) |
| Label sizes | 7.5 mm used in all tests ([TEST_CASES.md L2](research/notes/TEST_CASES.md)) | brand label download defaults to 15 mm ([brand_api.py L365](backend/api/brand_api.py)) |
| Phase 1 "12/12" | Phase 1 report: both counterfeits caught | June study: photocopies scored AUTHENTIC; code docstring: fine-aligned counterfeits cross AUTHENTIC ([cdp_engine.py L3270-3276](algorithm/cdp_engine.py)) |

- ENGINE_MAP also notes it was built from "11 files supplied as chat uploads … not present on disk in this workspace". Its file list (flat `app.py`, `cdp_engine.py`) predates today's `algorithm/` + `backend/` layout. — [ENGINE_MAP.md L3-4, L16-28](docs/ENGINE_MAP.md)
- ALGORITHM_CHANGES (2026-03-26) describes a pre-DataMatrix marker/contour design. ENGINE_MAP says most of that is now dead code. — [ALGORITHM_CHANGES.md L13-187](research/notes/ALGORITHM_CHANGES.md); [ENGINE_MAP.md L173-179](docs/ENGINE_MAP.md)

### Inferences
- DOCUMENTATION.md should be treated as historical. Any customer-facing claim drawn from it (weights, thresholds, "compares against the original") would be wrong for the deployed engine.

### Gaps
- No product requirements document states a target false-accept or false-reject rate, or a threat model naming which attacker tier the CDP must stop.

---

## Q7. Implications for architecture

### Takeaway
On the repo's own evidence, the CDP photo check today can reliably reject only crude fakes: a photo of a screen, a mismatched or unregistered pattern, and phone-photo reprints. It cannot be trusted against a same-scale photocopy or scan-and-reprint. So it should be a secondary, advisory signal behind deterministic identity (random token plus lifecycle plus scan history), never the sole basis for a "genuine" answer. A Phase 2 print check must enforce print-resolution and decodability minimums the research implies, and the engine needs labelled data at production print settings before any accuracy is claimed.

### Cited findings (the evidence each implication rests on)
- The authors' own design stance is to lean on lifecycle and scan history, with CDP as a second layer, because of the −0.013 moiré margin and photocopies scoring AUTHENTIC. — [ARCHITECTURE.md L28](docs/ARCHITECTURE.md)
- Moiré carries 0.65 of the verdict ([cdp_engine.py L85](algorithm/cdp_engine.py)) yet has a negative margin ([cdp_engine.py L3288-3292](algorithm/cdp_engine.py)). Correlation and gradient gave "zero discrimination" against photocopies ([counterfeit_discrimination_research.md L30](research/notes/counterfeit_discrimination_research.md)).
- Authors' proposed direction: "higher-frequency CDP pattern features that survive printing more distinctly", not denominator tuning. — [cdp_engine.py L3296-3298](algorithm/cdp_engine.py)
- The verdict needs the DataMatrix pair decoded first. Failure gives UNABLE_TO_VERIFY (HTTP 422), and those scans are not logged today. — [ENGINE_MAP.md L108-115](docs/ENGINE_MAP.md); [app.py L1019-1025](backend/app.py); [ARCHITECTURE.md L41](docs/ARCHITECTURE.md)
- The capture-quality gates already exist: DataMatrix width ≥ 200 px, brightness, blur, overexposure. — [cdp_engine.py L2172-2202](algorithm/cdp_engine.py)
- The hardcoded key lets anyone with the source mint valid seeds and so regenerate a valid reference pattern. ARCHITECTURE proposes a non-derived 96-bit token bound to the seed. — [ARCHITECTURE.md L37, L130-135](docs/ARCHITECTURE.md); [cdp_engine.py L2386](algorithm/cdp_engine.py)
- Print-check caveats: about 89 dots of pattern at 300 DPI, colour DataMatrix on mono cameras, timing unmeasured. — [ARCHITECTURE.md L293-295](docs/ARCHITECTURE.md)
- DataMatrix print rule: at least about 4 dots per module. 8×18 at 7.5 mm gives 4.9 dots at 300 DPI; minimum widths are 6.1 mm at 300 DPI and 3.0 mm at 600 DPI. — [data_matrix_analysis.md L48, L77-84](research/notes/data_matrix_analysis.md)
- Per-block analytics (`cdp_analytics`) exist "Reporting only, not part of the verdict". ARCHITECTURE proposes reusing them to localise streaks and voids. — [ENGINE_MAP.md L20](docs/ENGINE_MAP.md); [ARCHITECTURE.md L291](docs/ARCHITECTURE.md)

### Inferences (mine, grounded in the citations above)
1. **How much weight CDP can carry.** CDP should be treated as one risk signal, not a verdict. A CDP "AUTHENTIC" should not upgrade a token flagged by scan history. A CDP "COUNTERFEIT" on a token with clean history should be worded as "could not confirm the print, please contact the brand", not "fake", because the false-reject rate across phones and lighting is unknown and a 5-phone set already produced a negative margin. Customer-facing results should be driven by Level 1 (token plus lifecycle plus scan pattern), as ARCHITECTURE proposes.
2. **What CDP is genuinely good for today.** It reliably rejects screen photos (5.8%), mismatched or wrong IDs (3.3%), and phone-photo reprints (about 44%). Those are cheap attacks. Binding the token to the seed also stops a real QR being paired with a copied pattern.
3. **Extra layers needed.** (a) A random, non-derivable token with server-side state (ARCHITECTURE §5). (b) Scan-time duplicate and impossible-travel rules. (c) Vendor reconciliation so over-printed or leaked genuine codes are attributable. (d) Logging of undecodable and unknown scans. (e) Optionally, for high-value SKUs, a physical layer beyond a printed CDP, since the repo shows a consumer copier defeats the printed pattern. (e) is my inference; the repo does not propose it.
4. **Before any CDP claim is made.** Fix the image-model bug ([published_model.py L34](backend/published_model.py)) so the texture model can be evaluated live. Build a labelled set with at least tens of physical labels per class across several phones, including GM4000-class photocopies, high-DPI scan-and-reprint and the planned TC-21–24 attacks. Decide on Point 5 (native-resolution scoring) and re-fit the denominators. Version the engine constants. Settle one production print size: 15 mm (the dashboard default) is untested.
5. **Print-check station requirements implied by the research:**
   - A **printer resolution and size floor**: at least 300 DPI with the 8×18 DataMatrix at no less than 6.1 mm width (about 4 dots per module), or at least 600 DPI below that. The 16 px CDP blocks are only about 2.8 dots at 7.5 mm / 300 DPI (my arithmetic), so a 7.5 mm label at 300 DPI is marginal for the CDP itself. Prefer 15 mm, or 600 DPI, and validate it.
   - **Decodability gate**: both DataMatrix shares must decode and pass the check character on the station camera, ideally with the first preprocessing tried. `decode_dm_zxing` records which one worked.
   - **Reference-match gate**: an NCC or per-block delta against the regenerated reference, to reject smeared, voided or streaked prints. Use this to set a per-print baseline for later customer scans.
   - **Capture-resolution gate at the station**: the DataMatrix should span at least about 200 px (the existing too-far threshold), which needs a camera well above phone-at-distance resolution for a 7.5 mm label.
   - **Mono-camera check**: colour DataMatrix modules must still pass the 128 threshold on the station's sensor ([ENGINE_MAP.md L80-83](docs/ENGINE_MAP.md); [ARCHITECTURE.md L294](docs/ARCHITECTURE.md)).
   - Print check should **not** claim it validates copy resistance. It can only confirm that a print is decodable and matches the reference.

### Gaps
- There is no threat model or target accuracy in the repo, so the "how much weight" decision is a business choice the data cannot settle yet.
- No evidence that any CDP feature separates a genuine thermal print from a GM4000-class copy across phones. The authors say a new pattern feature is needed but have not designed or tested one.
- Station camera, throughput and timing requirements are untested ([ARCHITECTURE.md L293-295](docs/ARCHITECTURE.md)).
