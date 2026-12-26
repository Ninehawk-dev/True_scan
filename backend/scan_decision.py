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
     photo (a black-and-white copy), or with weak colour and several of its reference (pilot)
     colours read wrong (a colour copy), is final at once, and so is a pattern printed too pale (a
     colour copy whose colours read cleanly).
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
# The 12 pilot cells are the label's own reference colours. On weak colour, this many read as the
# wrong colour is a copy, answered on the first photo: from 18 to 22 Dec no original (35 answers, all
# lights and phones) read more than one pilot wrong, and every copy whose grids failed read 3 to 5
# wrong (chroma 0.027-0.087). Holding such a photo as a doubt let the next photo, of another label,
# answer for it (22 Dec 11:24 and 11:28). Provisional: set again from the bench.
COPY_PILOT_MISMATCH = 2
# A colour copy can read its colours cleanly and score like an original, but its pattern's middle and
# light tones print paler (cdp_engine.tone_transfer: 0 = paper, 1 = the darkest bars). Both must be
# low, on a photo sharp enough to pass the blur gate; answered on the first photo. Owner's choice on
# 26 Dec, before the wider bench, to stop the copies that passed that day. Set on the kept bench
# (one Android phone, one printer, one copier, in-sample): originals tc_4 0.61-0.84 and tone_light
# 0.33-0.69 (15 photos); colour copies tc_4 0.50-0.56 and tone_light 0.13-0.25 on 9 of 10, the tenth
# blurred (0.64, 0.44) and not caught. Live the same day: original 0.65 / 0.38, copies 0.53 / 0.13.
# A worn or faded original, a lighter printer or another phone may also read pale: provisional, set
# again from the bench of BN7-026..040.
# Sharpness changes the curve: the sharper the photo, the paler its middle tones read (a near-perfect
# rendering, 0.075 blocks of blur, reads as pale as a copy). Every bench photo had 0.20-0.375 blocks,
# so the rule judges only photos at least that soft; a sharper one is left to the other checks.
PALE_TC4 = 0.58
PALE_LIGHT = 0.30
PALE_MIN_BLUR = 0.20
# Two photos show "the same" label problem when their measures are this close.
SAME_CHROMA = 0.03
SAME_SCORE = 0.10

# ── Reason codes: stored on every photo and scan; the shopper app words its screen from them. ───────
LABEL_NOT_FOUND = "label_not_found"
PHOTO_DARK = "photo_dark"
PHOTO_GLARE = "photo_glare"
PHOTO_FAR = "photo_far"
PHOTO_SOFT = "photo_soft"
GRIDS_UNCLEAR = "grids_unclear"
NO_CLEAR_PHOTO = "no_clear_photo"
COLOURS_MISSING = "colours_missing"
COLOURS_UNREADABLE = "colours_unreadable"
PRINT_MISMATCH = "print_mismatch"
# The pattern's tones printed too pale for an original (PALE_TC4, PALE_LIGHT): a colour copy.
PRINT_PALE = "print_pale"
NOT_ISSUED = "not_issued"
# The scan was started from one label's QR page, and the photo shows another label's SecureCode.
CODES_DIFFER = "codes_differ"
WITHDRAWN = "withdrawn"
NOT_ACTIVE = "not_active"

PHOTO_REASONS = (LABEL_NOT_FOUND, PHOTO_DARK, PHOTO_GLARE, PHOTO_FAR, PHOTO_SOFT, GRIDS_UNCLEAR)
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
             "tone_paper_grid", "tone_mid_grid", "tone_light_grid")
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
    # How the label was printed (algorithm/print_measures.py): every "pm_" number, observation only.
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


def assess(result: dict, score_verdict: Optional[str] = None) -> Attempt:
    """Sort one engine result. `score_verdict` is the verdict on the pattern score (the engine's own,
    or a published calibration model's)."""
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
        return Attempt("photo", GRIDS_UNCLEAR, measures)
    if result.get("retake_requested"):
        flags = set(result.get("retake_reasons") or [])
        reason = next((code for flag, code in _RETAKE_FLAGS if flag in flags), PHOTO_SOFT)
        return Attempt("photo", reason, measures, label_id=seed)
    verdict = score_verdict or result.get("verdict")
    if verdict == "AUTHENTIC":
        if _colours_doubtful(matrix):
            # The print score passed, but the colours read like a copy's: a doubt, never a pass.
            return Attempt("label", COLOURS_UNREADABLE, measures, label_id=seed)
        if _print_pale(measures):
            # Clean colours and a passing score, but the pattern printed as pale as a copy's.
            return Attempt("label", PRINT_PALE, measures, label_id=seed)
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


def _copy_colours(measures: dict) -> bool:
    """Whether a photo's colours read like a copy's beyond doubt: weak colour and several of the
    label's own reference colours read wrong."""
    pilot, chroma = _number(measures.get("pilot_mismatch")), _number(measures.get("chroma_separation"))
    return pilot is not None and pilot >= COPY_PILOT_MISMATCH and chroma is not None and chroma < LOW_CHROMA


def _print_pale(measures: dict) -> bool:
    """Whether the pattern's middle and light tones both printed as pale as a colour copy's. A label
    without the tone numbers (classic labels, or a photo the measure failed on) is never pale."""
    mid, light = _number(measures.get("tc_4")), _number(measures.get("tone_light"))
    blur = _number(measures.get("pattern_blur_blocks"))
    return (mid is not None and light is not None and blur is not None and blur >= PALE_MIN_BLUR
            and mid < PALE_TC4 and light < PALE_LIGHT)


def _clearly_good(attempt: Attempt, line: float) -> bool:
    score = attempt.measures.get("score")
    return isinstance(score, (int, float)) and score >= line + CLEAR_MARGIN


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
    """The reason to give when the last try is used up: the latest label problem, else no label at
    all, else no usable photo."""
    for a in reversed(attempts):
        if a.kind == "label":
            return a.reason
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

    if attempt.kind == "pass":
        reg = _registry(pattern, "AUTHENTIC", prior_scans)
        return final(None, reg["state"], reg["verdict"], None, reg["many_checks"])

    many = _registry(pattern, "SUSPICIOUS", prior_scans)["many_checks"] if pattern is not None else False
    if attempt.kind == "label":
        # 3. A label problem is final when it repeats, on the last try, or for an app without sessions.
        # No colour at all on a well-lit photo is final at once: on 22 Dec black-and-white copies read
        # 0.02-0.08 apart and no original below 0.097; colour_missing means under 0.03.
        # Colours that read like a copy's beyond doubt are final at once too (COPY_PILOT_MISMATCH).
        repeated = bool(history) and _same_problem(history[-1], attempt)
        # A pattern printed too pale is final at once as well (PALE_TC4).
        at_once = attempt.reason in (COLOURS_MISSING, PRINT_PALE) or (attempt.reason == COLOURS_UNREADABLE
                                                                      and _copy_colours(attempt.measures))
        if single or repeated or last_try or at_once:
            verdict = (attempt.measures.get("engine_verdict") if attempt.reason == PRINT_MISMATCH else None) or "SUSPICIOUS"
            if verdict not in ("SUSPICIOUS", "COUNTERFEIT"):
                verdict = "SUSPICIOUS"
            return final(attempt.reason, scan_result.NOT_CONFIRMED, verdict, attempt.reason, many)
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