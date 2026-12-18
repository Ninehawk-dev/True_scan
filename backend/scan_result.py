"""What a shopper is told about a scan, decided in one place.

The pattern score can only lower a result, never raise it past what the code's own status allows:
a label whose code the brand or printer never confirmed printed, or whose code was switched off,
cannot show a positive result however good its pattern looks. The app never says "genuine"; the
best answer is "registered", meaning the code is on the brand's list and its print matched.

`verdict` (AUTHENTIC / SUSPICIOUS / COUNTERFEIT) is still stored on every scan, so the brand
dashboard counts keep working. `state` is what the shopper app words its screen from.
"""
from typing import Optional

import codes

REGISTERED = "registered"            # code is active and the print matched
NOT_CONFIRMED = "not_confirmed"      # code is active but the print did not match closely enough
NOT_ACTIVE = "not_active"            # code exists but was never declared printed
WITHDRAWN = "withdrawn"              # code was switched off (rejected, voided, returned, unaccounted, blocked)
NOT_REGISTERED = "not_registered"    # no code with this seed exists

# From this many earlier checks of one code, the app adds a warning that it is being checked a lot.
MANY_CHECKS = 5

# Statuses that count as "the printer or brand confirmed this label was printed".
ACTIVE = (codes.PRINTED_OK, codes.IN_MARKET, codes.LEGACY_ACTIVE, codes.FLAGGED, codes.RECALLED)


def decide(pattern: Optional[dict], engine_verdict: str, prior_scans: int = 0) -> dict:
    """The outcome of one scan.

    `pattern` is the code record found from the recovered seed (or None). `engine_verdict` is what
    the pattern score said (the engine's own, or a published calibration model's).
    Returns state, verdict, decided_by, many_checks."""
    many = prior_scans >= MANY_CHECKS
    if pattern is None:
        return {"state": NOT_REGISTERED, "verdict": "COUNTERFEIT", "decided_by": "no code with this seed",
                "many_checks": False}
    status = pattern.get("status") or codes.LEGACY_ACTIVE
    if status in codes.DEACTIVATED:
        return {"state": WITHDRAWN, "verdict": "SUSPICIOUS", "decided_by": f"code status {status}", "many_checks": many}
    if status in codes.PENDING:
        return {"state": NOT_ACTIVE, "verdict": "SUSPICIOUS", "decided_by": f"code status {status}", "many_checks": many}
    if engine_verdict == "AUTHENTIC":
        return {"state": REGISTERED, "verdict": "AUTHENTIC", "decided_by": None, "many_checks": many}
    return {"state": NOT_CONFIRMED, "verdict": engine_verdict, "decided_by": None, "many_checks": many}


def colour_missing() -> dict:
    """A colour-matrix label whose grids show no colour, as a black-and-white copy would. The label
    can't be read, so no code is named, and the shopper is told the scan could not be confirmed."""
    return {"state": NOT_CONFIRMED, "verdict": "SUSPICIOUS",
            "decided_by": "colour grids carry no colour", "many_checks": False}
