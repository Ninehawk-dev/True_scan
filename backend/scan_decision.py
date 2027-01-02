"""How one photo, together with the earlier photos of the same scan, becomes what the shopper is told.

The engine measures; this module decides. Every photo is first sorted into one kind:

  photo    the photo itself is poor (dark, glare, far, soft, label not found): ask for another;
  label    the label looks wrong on a usable photo (no colour, colours unreadable, print does not
           match): a reason to doubt the label, held until it repeats;
  no_code  the label read cleanly but no such code was issued: final at once;
  pass     the print matched.

Then the ladder, per scan session (the phone sends a random id for one scan, so the server can see
its earlier tries):

  1. Registry facts are final at once: no code, a withdrawn code, a code not yet active.
  2. A photo problem asks for another photo, at most MAX_TRIES photos in all.
  3. A label problem becomes the final answer ("could not verify", with that reason) when it repeats
     on the next photo with a similar measurement, or when the scan reaches its last try. A shaking
     hand changes between photos; a print does not. A label with no colour at all on a well-lit
     photo (a black-and-white copy) is final at once. Colours that read badly (COLOURS_UNREADABLE) or
     a print with the signs of a copy (PRINT_PALE) are final at once when a second, separate measurement
     of the same photo agrees (surely_copied); otherwise they wait for a second photo: one photo's
     light, or the phone's own processing, can make an original read like a colour copy.
     An out-of-focus photo says nothing about the print: whatever it looks like, it asks for another
     photo (SOFT_EDGE). Neither does one in which the label is too small to decode (FAR_CELL_PX).
     A frame of the live video is not a photo: it can never lead to one of these colour answers,
     only to a request for a real photo (PHOTO_VIDEO).
  4. After a label problem, a later pass counts only if it is clearly good, so one lucky photo of a
     doubtful label cannot override two bad ones.
  5. At the last try, a scan that never got a usable photo ends as "could not verify" with the most
     telling reason seen. Every scan therefore ends with an answer and a reason within MAX_TRIES.

The answer can only move down: nothing here can turn a doubtful label into "registered". A photo
sent without a session id (an older app) is judged on its own, as before: a label problem is final
at once and a photo problem asks for a retake.
"""
from dataclasses import dataclass, field, replace
from typing import Optional

import codes
import scan_result

MAX_TRIES = 3
# After a label problem earlier in the same scan, a pass needs this much above the engine's line.
CLEAR_MARGIN = 0.05
# Colours below this separation are weak (matrix_reader.LOW_CHROMA_SEPARATION): a grid that fails to
# read with weak colour points at the print, with good colour at the photo.
LOW_CHROMA = 0.12
# A colour label passes only on a clean colour read. Error correction can still recover the label's
# number from a badly degraded copy, and the pattern score alone let one through (22 Dec: a copy with
# 37 unread cells and a misread pilot colour on weak colour, chroma 0.113, scored 0.75). Every sharp
# original that day read with pilot_mismatch 0 and at most 23 unread cells. A misread pilot alone is
# not enough: a tilted photo with strong colour can misread one; it counts only with weak colour.
# Provisional: set again from the bench.
DOUBT_PILOT_MISMATCH = 1
DOUBT_UNREAD = 30
# A colour copy can read its colours cleanly and score like an original. Its print gives it away: the red
# ink is weak, AND the pattern's middle tone or the green ink is pale (copied_print). Both halves are
# needed, because the light and the phone move each one alone:
#   RED_WEAK    the red cells' colour strength (Lab chroma, print_measures). Dim or cool light weakens the
#               red of an original too (26 Dec 19:04: an original at 33.3).
#   PALE_TC4    the pattern's middle tone (cdp_engine.tone_transfer: 0 = paper, 1 = the darkest bars). An
#               iPhone photo reads an original's paler too, and so does a very sharp photo, so it is read
#               only at PALE_MIN_BLUR blocks of blur or more.
#   GREEN_PALE  the green cells' lightness (Lab L*). An iPhone photo can read an original's paler too.
# Kept bench of 22 and 26 Dec, one printer, one copier, the photos the limits were chosen on:
#                       Android originals (15)  iPhone originals (6)  decoded Android copies (10)
#   red strength < 43            4                      0                     10
#   tc_4 < 0.58                  0                      1                      9
#   green lightness >= 40        0                      0                     10
#   red and one of the others    0                      0                     10
# The distance between the red and the other reference cells (sep_rg, sep_rb) is recorded but is no sign
# of its own: it falls with the red strength, and counting both called that original a copy.
# No iPhone copy has decoded yet. Provisional: research/experiments/replay_bench.py prints the gate
# (each phone, 10 originals and 10 copies, two copiers) these limits must pass to stay.
PALE_TC4 = 0.58
PALE_MIN_BLUR = 0.20
RED_WEAK = 43.0
GREEN_PALE = 40.0
# A copy can also keep most of its red while both the pattern and the green ink print very pale. On 22 Dec
# three live copies (17:40:02, 17:43:14, 17:43:42) read red 43-46, tc_4 0.45-0.49 and green 48-49, and passed
# the rule above. No confirmed original comes near both: Android 0.61 and 40, iPhone 0.55 and 44. Red at
# RED_STRONG or more still clears a label: an iPhone photo can read both paler. Provisional as well.
FADED_TC4 = 0.52
FADED_GREEN = 46.0
RED_STRONG = 50.0
# The second measurement that lets one photo call a label a copy (print_measures.copy_signs): how much colour
# the pattern's light blocks keep, the strength of the red and the depth of the green, each as (mean, spread)
# over the 21 kept bench originals of 22 and 26 Dec. Their mean standard score is the copy score.
#                                   21 originals        20 colour copies (4 of them on an iPhone)
#   copy score                      -1.3 to 1.7         -4.5 to -2.0
#   doubted, and below SURE_COPY    0                   20
# The doubt itself comes from other numbers, so both have to be wrong for an original to be called a copy.
# The one bench original that is doubted scores +0.6. Dimming, blurring, halving or warming those photos by
# computer moved no original past the limit; taking a quarter of the colour out moved 12, so a phone with very
# pale colours is the known risk. Chosen on the photos it is tested on: provisional, like the limits above.
COPY_SIGNS = (("pm_copy_tint", 0.0375, 0.0048), ("pm_copy_red", 33.8, 4.4), ("pm_copy_green", 0.904, 0.010))
SURE_COPY = -1.65
# The keyed tint (print_measures.key_tint): how well each block of the pattern carries the faint colour the key
# gave it, 0 to 1. The scores above read the pattern in grey, which a copier keeps; this layer it loses.
#                          originals                    colour copies that decoded
#   main printer           0.39-0.87 (95 photos)        0.06-0.28 (59 photos, 31 papers)
#   second printer         0.49-0.73 (11 photos)        none yet
# The line is the middle of the gap on the first bench (0.359); on the photos not used for it, 0 of 74 originals
# fell below and 0 of 49 copies rose above. A label below it never passes, whatever its scores. It is one sign,
# so alone it asks for a second photo; together with a colour doubt it is the second sign surely_copied needs.
# It says nothing when the pattern itself is badly fitted: on a strongly bent label (bent by computer, about
# 8 mm radius) the blocks are not where they are looked for, and an original reads like a copy. Flat photos fit
# 0.68 or better. Provisional: one main printer, no really good colour reprint yet, and a press that prints the
# pattern in black only would fail every label (check the first labels of a job).
KEY_TINT = 0.36
KEY_MIN_FIT = 0.60
# Out of focus: the step from paper to the grids' black border, in grid cells (matrix_reader._border_edge).
# A blurred photo mixes neighbouring cells, so an original's colours read weak and wrong, as a copy's do.
# On 26 Dec seven blurred photos were answered "Copy suspected" at 0.87-1.22, one of them (17:32:00) of a
# label that registered 16 s later. The 41 kept bench photos read 0.33-0.73 (originals) and 0.36-0.67
# (copies), the other saved live photos at most 0.80. It reads no colour, so a pale print doesn't raise it.
# Provisional, like the limits above.
SOFT_EDGE = 0.80
# Too far away: camera pixels per grid cell. In a small label the colours run into each other and read weak or not at
# all, as a copy's do. A label that decodes is already asked for a closer photo below 11 px (the engine's is_too_far);
# one that doesn't was never asked how large it was: on 2 Jan four photos of a whole sheet, 4.6-9.2 px a cell, were
# answered "Copy suspected" at once, and an original of them registered from close by 12 s later. The 47 stored copies
# that don't decode have 10.4 px or more, so none of them gets another answer. Provisional, like the limits above.
FAR_CELL_PX = 10.0
# How the phone took the photo, from its own note (scan_attempts.capture_path). "frame" is a frame of
# the live video, which iPhone browsers give instead of a photo.
VIDEO_FRAME = "frame"
# Two photos show "the same" label problem when their measures are this close.
SAME_CHROMA = 0.03
SAME_SCORE = 0.10

# ── Reason codes: stored on every photo and scan; the shopper app words its screen from them. ───────
LABEL_NOT_FOUND = "label_not_found"
PHOTO_DARK = "photo_dark"
PHOTO_GLARE = "photo_glare"
PHOTO_FAR = "photo_far"
PHOTO_SOFT = "photo_soft"
# A frame of the live video whose colours can't be trusted: take a real photo with the phone's camera.
PHOTO_VIDEO = "photo_video"
GRIDS_UNCLEAR = "grids_unclear"
NO_CLEAR_PHOTO = "no_clear_photo"
COLOURS_MISSING = "colours_missing"
COLOURS_UNREADABLE = "colours_unreadable"
PRINT_MISMATCH = "print_mismatch"
# The label decodes and may score well, but its print shows the signs of a copy (copied_print, key_tint_lost).
PRINT_PALE = "print_pale"
NOT_ISSUED = "not_issued"
# The scan was started from one label's QR page, and the photo shows another label's SecureCode.
CODES_DIFFER = "codes_differ"
WITHDRAWN = "withdrawn"
NOT_ACTIVE = "not_active"

PHOTO_REASONS = (LABEL_NOT_FOUND, PHOTO_DARK, PHOTO_GLARE, PHOTO_FAR, PHOTO_SOFT, PHOTO_VIDEO, GRIDS_UNCLEAR)
LABEL_REASONS = (COLOURS_MISSING, COLOURS_UNREADABLE, PRINT_MISMATCH, PRINT_PALE)

# Grid statuses that mean the label read cleanly but names no issued code.
_FIRM_NO_CODE = ("unknown_id", "seed_mismatch", "format_mismatch", "key_mismatch")
# Statuses from the decode itself: with weak colour a misread is likelier than a forged code.
_DECODE_NO_CODE = ("bad_tag", "unknown_key")
# Engine retake flags, most telling first.
_RETAKE_FLAGS = (("is_very_dark", PHOTO_DARK), ("is_low_light", PHOTO_DARK), ("is_overexposed", PHOTO_GLARE),
                 ("is_too_far", PHOTO_FAR), ("is_blurry", PHOTO_SOFT), ("grid_unreadable", GRIDS_UNCLEAR))
_MEASURES = ("px_per_cell", "chroma_separation", "unread", "weak", "pilot_mismatch", "corner_error",
             "pattern_fit", "pattern_blur_blocks", "cells_wrong", "corrected", "erasures",
             "tone_dark", "tone_mid", "tone_light", "tone_paper", "tone_bar",
             "tone_paper_grid", "tone_mid_grid", "tone_light_grid", "sep_rg", "sep_rb", "sep_gb", "border_edge")
_QUALITY = ("mean_brightness", "laplacian_var", "bright_fraction", "dm_width_px")


@dataclass
class Attempt:
    """One photo, sorted. `label_id` is what the engine recovered (a seed or colour-label id) and is
    never stored; `pattern_id` is the issued code it names, filled in by the caller."""
    kind: str
    reason: str
    measures: dict = field(default_factory=dict)
    label_id: Optional[int] = None
    pattern_id: Optional[int] = None


@dataclass
class Decision:
    final: bool
    reason: Optional[str]
    attempt: Attempt
    try_no: int
    state: Optional[str] = None
    verdict: Optional[str] = None
    decided_by: Optional[str] = None
    many_checks: bool = False


def _round(value):
    return round(value, 4) if isinstance(value, float) else value


def colour_swaps(confusion) -> Optional[int]:
    """Cells of a decoded label that read as another colour (not merely unread), from the engine's
    issued-colour -> read-colour table. Recorded only, no rule uses it yet: from 18 to 22 Dec originals
    showed 2 such cells in 35 scans, the two copies that decoded showed 2 and 7 in one scan each.
    Its limit is for the bench to set."""
    if not isinstance(confusion, dict):
        return None
    try:
        return sum(int(read) for issued, row in confusion.items() for colour, read in row.items()
                   if colour not in (issued, "none"))
    except (AttributeError, TypeError, ValueError):
        return None


def measures_of(result: dict) -> dict:
    """The numbers worth keeping from one engine run: no photo, no seed, no location."""
    matrix = result.get("matrix") or {}
    quality = result.get("capture_quality") or {}
    out = {k: _round(matrix.get(k)) for k in _MEASURES if matrix.get(k) is not None}
    out.update({k: _round(quality.get(k)) for k in _QUALITY if quality.get(k) is not None})
    for k in ("pattern_fit", "pattern_blur_blocks"):
        if k not in out and quality.get(k) is not None:
            out[k] = _round(quality[k])
    swaps = colour_swaps(matrix.get("confusion"))
    if swaps is not None:
        out["colour_swaps"] = swaps
    if matrix.get("status"):
        out["grid_status"] = matrix["status"]
    if isinstance(matrix.get("cells"), str):
        out["cells"] = matrix["cells"]        # which cells misread (cdp_engine._matrix_front); display only
    # How the label was printed (algorithm/print_measures.py): every "pm_" number, most for observation only.
    # The pattern's whole tone curve (cdp_engine.tone_transfer, "tc_"): observation only as well.
    out.update({k: _round(v) for k, v in matrix.items()
                if k.startswith(("pm_", "tc_")) and isinstance(v, (int, float)) and not isinstance(v, bool)
                and v == v})                                  # an empty bin's NaN is left out
    # A pattern score exists only when the pattern was reached: not for a photo with no label, and
    # not when the colour grids stopped the check early.
    scored = result.get("verdict") not in (None, "UNABLE_TO_VERIFY") and matrix.get("status") in (None, "ok")
    if scored:
        out["score"] = _round(result.get("confidence"))
        out.update({f"score_{k}": _round(v) for k, v in (result.get("scores") or {}).items()})
    if result.get("verdict"):
        out["engine_verdict"] = result["verdict"]
    return out


def assess(result: dict, score_verdict: Optional[str] = None, capture_path: Optional[str] = None) -> Attempt:
    """Sort one engine result. `score_verdict` is the verdict on the pattern score (the engine's own,
    or a published calibration model's); `capture_path` is how the phone took the photo.

    Video washes out colour much as a copier does (26 Dec: iPhone originals read up to 4 reference
    colours wrong on a video frame, none on the same phone's own photos), so a colour doubt about a
    video frame is a photo problem. The path is the phone's word, but it can't help a copy pass:
    `decide` still asks a clearly good photo of such a scan."""
    attempt = _sort(result, score_verdict)
    misread = attempt.kind == "no_code" and attempt.measures.get("grid_status") in _DECODE_NO_CODE
    if attempt.measures.get("grid_status") not in (None, "ok") and (attempt.kind == "label" or misread or attempt.reason == GRIDS_UNCLEAR):
        cell = _number(attempt.measures.get("px_per_cell"))
        if cell is not None and cell < FAR_CELL_PX:
            return replace(attempt, kind="photo", reason=PHOTO_FAR)
    if attempt.kind == "label" or misread:
        edge = _number(attempt.measures.get("border_edge"))
        if edge is not None and edge >= SOFT_EDGE:
            return replace(attempt, kind="photo", reason=PHOTO_SOFT)
    if capture_path == VIDEO_FRAME and attempt.kind == "label" and attempt.reason in (COLOURS_UNREADABLE, PRINT_PALE):
        return replace(attempt, kind="photo", reason=PHOTO_VIDEO)
    return attempt


def _sort(result: dict, score_verdict: Optional[str]) -> Attempt:
    measures = measures_of(result)
    matrix = result.get("matrix") or {}
    status = matrix.get("status")
    seed = result.get("seed_recovered")
    chroma = matrix.get("chroma_separation")
    weak_colour = chroma is not None and chroma < LOW_CHROMA

    if result.get("verdict") == "UNABLE_TO_VERIFY":
        return Attempt("photo", LABEL_NOT_FOUND, measures)
    if status and status != "ok":
        if status == "colour_missing":
            # In the dark or under glare a real label's colour can vanish too: ask for another photo.
            flags = set(result.get("retake_reasons") or [])
            light = next((code for flag, code in _RETAKE_FLAGS[:3] if flag in flags), None)
            if light:
                return Attempt("photo", light, measures)
            return Attempt("label", COLOURS_MISSING, measures)
        if status in _FIRM_NO_CODE or (status in _DECODE_NO_CODE and not weak_colour):
            return Attempt("no_code", NOT_ISSUED, measures)
        if weak_colour:
            return Attempt("label", COLOURS_UNREADABLE, measures)
        if _colours_doubtful(matrix) and _scores_as_copy(measures):
            # The colours are not weak overall, but too many cells can't be read and the copy score agrees: the
            # print, not the photo. Copies ended as "no clear photo" after three tries this way (28 Dec 18:21).
            return Attempt("label", COLOURS_UNREADABLE, measures)
        return Attempt("photo", GRIDS_UNCLEAR, measures)
    if result.get("retake_requested"):
        flags = set(result.get("retake_reasons") or [])
        reason = next((code for flag, code in _RETAKE_FLAGS if flag in flags), PHOTO_SOFT)
        return Attempt("photo", reason, measures, label_id=seed)
    # The signs of a copy come before the pattern score, whichever way that went. A pass is never given over
    # them; and a copy that also fails the score is told so on its first photo, not held as a mere mismatch
    # (28 Dec 18:15 to 18:22: a published model failed the copies' scores, and each needed two or three photos).
    if _colours_doubtful(matrix):
        return Attempt("label", COLOURS_UNREADABLE, measures, label_id=seed)
    if copied_print(measures) or key_tint_lost(measures):
        return Attempt("label", PRINT_PALE, measures, label_id=seed)
    if (score_verdict or result.get("verdict")) == "AUTHENTIC":
        if _key_tint_low(measures):
            # Too low for a pass, but the pattern is fitted too badly to blame the print (a bent label).
            return Attempt("photo", GRIDS_UNCLEAR, measures, label_id=seed)
        return Attempt("pass", "", measures, label_id=seed)
    return Attempt("label", PRINT_MISMATCH, measures, label_id=seed)


def _colours_doubtful(matrix: dict) -> bool:
    """Whether a colour label's grids, though decoded, read too poorly for a pass."""
    def count(key):
        value = matrix.get(key)
        try:
            return None if value is None or isinstance(value, bool) else float(value)
        except (TypeError, ValueError):
            return None

    pilot, unread, chroma = count("pilot_mismatch"), count("unread"), count("chroma_separation")
    weak_colour = chroma is not None and chroma < LOW_CHROMA
    return ((unread is not None and unread >= DOUBT_UNREAD)
            or (pilot is not None and pilot >= DOUBT_PILOT_MISMATCH and weak_colour))


def _number(value) -> Optional[float]:
    try:
        return None if value is None or isinstance(value, bool) else float(value)
    except (TypeError, ValueError):
        return None


def copied_print(measures: dict) -> bool:
    """Whether a decoded label's print shows the signs of a colour copy: weak red ink together with a pale
    pattern or pale green ink (see RED_WEAK), or a very pale pattern and very pale green together with red
    that is not strong (see FADED_TC4). A number the engine didn't measure (classic labels, a
    measure that failed) is never a sign."""
    red, green = _number(measures.get("pm_red_C")), _number(measures.get("pm_green_L"))
    mid, blur = _number(measures.get("tc_4")), _number(measures.get("pattern_blur_blocks"))
    pale = mid is not None and blur is not None and blur >= PALE_MIN_BLUR and mid < PALE_TC4
    pale_green = green is not None and green >= GREEN_PALE
    faded = pale and mid < FADED_TC4 and green is not None and green >= FADED_GREEN
    return red is not None and ((red < RED_WEAK and (pale or pale_green)) or (red < RED_STRONG and faded))


def _key_tint_low(measures: dict) -> bool:
    tint = _number(measures.get("pm_key_tint"))
    return tint is not None and tint < KEY_TINT


def key_tint_lost(measures: dict) -> bool:
    """Whether the pattern's blocks no longer carry the tint the key gave them (see KEY_TINT), on a photo that
    fits the pattern well enough to say so. A number the engine didn't measure is never a sign."""
    fit = _number(measures.get("pattern_fit"))
    return _key_tint_low(measures) and fit is not None and fit >= KEY_MIN_FIT


def copy_score(measures: dict) -> Optional[float]:
    """How far below the bench originals this print's colour lies, in spreads (see COPY_SIGNS); None unless all
    three signs were measured."""
    values = [(_number(measures.get(name)), mean, spread) for name, mean, spread in COPY_SIGNS]
    if any(value is None for value, _, _ in values):
        return None
    return sum((value - mean) / spread for value, mean, spread in values) / len(values)


def surely_copied(attempt: Attempt) -> bool:
    """Whether one photo is enough to call the label a copy: its colours or print are doubted, and a second,
    separate measurement agrees (the copy score, or the keyed tint). A lost keyed tint with no such doubt is
    one sign, however low the copy score: that score counts the pattern's tint too."""
    if attempt.kind != "label" or attempt.reason not in (COLOURS_UNREADABLE, PRINT_PALE):
        return False
    if attempt.reason == PRINT_PALE and not copied_print(attempt.measures):
        return False
    return _scores_as_copy(attempt.measures) or key_tint_lost(attempt.measures)


def _scores_as_copy(measures: dict) -> bool:
    score = copy_score(measures)
    return score is not None and score < SURE_COPY


def _clearly_good(attempt: Attempt, line: float) -> bool:
    score = attempt.measures.get("score")
    # The tiny allowance is for arithmetic only: 0.65 + 0.05 is 0.7000000000000001 in floating point,
    # which refused a stored score of exactly 0.7000.
    return isinstance(score, (int, float)) and score >= line + CLEAR_MARGIN - 1e-9


def _same_problem(prev: Attempt, cur: Attempt) -> bool:
    """Whether two label problems look like the same print, not two chance photos."""
    if prev.kind != "label" or prev.reason != cur.reason:
        return False
    if cur.reason in (COLOURS_MISSING, COLOURS_UNREADABLE):
        a, b = prev.measures.get("chroma_separation"), cur.measures.get("chroma_separation")
        return a is None or b is None or abs(a - b) <= SAME_CHROMA
    if cur.reason == PRINT_MISMATCH:
        if prev.pattern_id is not None and cur.pattern_id is not None and prev.pattern_id != cur.pattern_id:
            return False
        a, b = prev.measures.get("score"), cur.measures.get("score")
        return a is None or b is None or abs(a - b) <= SAME_SCORE
    return True


def _closing_reason(attempts: list[Attempt]) -> str:
    """The reason to give when the last try is used up: the latest label problem when two photos
    of the scan showed one, else no label at all, else no usable photo.

    One doubtful photo among poor ones is not a copy claim. It used to be: a doubt on the first
    photo followed by a dark one and an empty one ended as "Copy suspected" on that single photo,
    which is the very thing the two-photo rule exists to prevent (28 Dec)."""
    doubts = [a for a in attempts if a.kind == "label"]
    if len(doubts) >= 2:
        return doubts[-1].reason
    if all(a.reason == LABEL_NOT_FOUND for a in attempts):
        return LABEL_NOT_FOUND
    return NO_CLEAR_PHOTO


def _registry(pattern: Optional[dict], verdict: str, prior_scans: int) -> dict:
    return scan_result.decide(pattern, verdict, prior_scans)


def decide(attempt: Attempt, pattern: Optional[dict], history: list[Attempt], *, single: bool = False,
           prior_scans: int = 0, line: float = 0.65) -> Decision:
    """The answer to this photo, given the earlier photos of the same scan (oldest first).
    `pattern` is the issued code this photo (or, failing that, an earlier one) named; `line` is the
    score a pass needs."""
    try_no = len(history) + 1
    last_try = not single and try_no >= MAX_TRIES

    def final(reason, state, verdict, decided_by, many=False):
        # `attempt` is read when called: a pass held back as a doubt (rule 4) is recorded as the doubt.
        return Decision(True, reason, attempt, try_no, state, verdict, decided_by, many)

    # 1. Registry facts.
    if attempt.kind == "no_code":
        return final(NOT_ISSUED, scan_result.NOT_REGISTERED, "COUNTERFEIT", "no code with this seed")
    if pattern is None and attempt.label_id is not None and attempt.kind in ("pass", "label"):
        return final(NOT_ISSUED, scan_result.NOT_REGISTERED, "COUNTERFEIT", "no code with this seed")
    if pattern is not None:
        reg = _registry(pattern, "AUTHENTIC", prior_scans)
        if reg["state"] in (scan_result.WITHDRAWN, scan_result.NOT_ACTIVE):
            reason = WITHDRAWN if reg["state"] == scan_result.WITHDRAWN else NOT_ACTIVE
            return final(reason, reg["state"], reg["verdict"], reg["decided_by"], reg["many_checks"])

    # 4. After a label problem, only a clearly good pass counts.
    doubted = any(h.kind == "label" for h in history)
    if attempt.kind == "pass" and doubted and not _clearly_good(attempt, line):
        attempt = replace(attempt, kind="label", reason=PRINT_MISMATCH)
    # The same after a doubtful video frame, but that was no evidence about the print: ask again.
    elif (attempt.kind == "pass" and any(h.reason == PHOTO_VIDEO for h in history)
          and not _clearly_good(attempt, line)):
        attempt = replace(attempt, kind="photo", reason=GRIDS_UNCLEAR)

    if attempt.kind == "pass":
        reg = _registry(pattern, "AUTHENTIC", prior_scans)
        return final(None, reg["state"], reg["verdict"], None, reg["many_checks"])

    many = _registry(pattern, "SUSPICIOUS", prior_scans)["many_checks"] if pattern is not None else False
    if attempt.kind == "label":
        # 3. A label problem is final when it repeats, on the last try if an earlier photo was doubted
        # too, or for an app without sessions.
        # No colour at all on a well-lit photo is final at once: on 22 Dec black-and-white copies read
        # 0.02-0.08 apart and no original below 0.097; colour_missing means under 0.03.
        repeated = bool(history) and _same_problem(history[-1], attempt)
        # A colour doubt alone is not. An iPhone's own photo of an original read three of its reference
        # colours wrong at chroma 0.065, as a copy does, and the same label registered cleanly 18 s later
        # (27 Dec 11:58:59 and 11:59:17); one photo in dim, cool light gave an original the signs of a
        # copied print (26 Dec 19:04). With the copy score agreeing it is final (surely_copied); without
        # it, a second photo of a copy shows its signs again.
        at_once = attempt.reason == COLOURS_MISSING or surely_copied(attempt)
        # On the last try the doubt stands only when an earlier photo of the scan was doubted too.
        # A first doubt on the last photo, after two poor ones, is still one photo's evidence.
        second_doubt = last_try and any(h.kind == "label" for h in history)
        if single or repeated or second_doubt or at_once:
            verdict = (attempt.measures.get("engine_verdict") if attempt.reason == PRINT_MISMATCH else None) or "SUSPICIOUS"
            if verdict not in ("SUSPICIOUS", "COUNTERFEIT"):
                verdict = "SUSPICIOUS"
            return final(attempt.reason, scan_result.NOT_CONFIRMED, verdict, attempt.reason, many)
        if last_try:
            return final(NO_CLEAR_PHOTO, scan_result.NOT_CONFIRMED, "SUSPICIOUS", NO_CLEAR_PHOTO, many)
        return Decision(False, attempt.reason, attempt, try_no)

    # 2 and 5. A photo problem: another photo, until the last try.
    if last_try:
        reason = _closing_reason(history + [attempt])
        return final(reason, scan_result.NOT_CONFIRMED, "SUSPICIOUS", reason, many)
    return Decision(False, attempt.reason, attempt, try_no)


def codes_differ(decision: Decision) -> Decision:
    """The answer when a scan started from one label's QR page shows another label's SecureCode.

    The QR and the SecureCode are printed as one mark, so on a real pack they name the same label.
    When they don't, neither is confirmed: a QR lifted from one label and a code from another would
    otherwise each pass on its own. It is not counted as a sign of a copy (LABEL_REASONS), because a
    shopper with two packs on the table can do the same by mistake; the app says what to do again.
    A registry fact about the scanned code (withdrawn, not active, never issued) still stands."""
    if decision.state in (scan_result.WITHDRAWN, scan_result.NOT_ACTIVE, scan_result.NOT_REGISTERED):
        return decision
    return replace(decision, final=True, reason=CODES_DIFFER, state=scan_result.NOT_CONFIRMED,
                   verdict="SUSPICIOUS", decided_by=CODES_DIFFER)