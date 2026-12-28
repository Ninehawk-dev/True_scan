"""The calibration bench's passcode, with a limit on wrong guesses.

The calibration, publish and seal endpoints need no account, only this passcode, and publishing
changes what every shopper is answered. Without a limit the passcode could be guessed at any speed.
Wrong guesses are counted per address in the database (ratelimit), so the limit holds across
server instances and restarts.
"""
import secrets

from fastapi import HTTPException, Request

import config
import ratelimit
from netutil import client_ip

WRONG_GUESSES, WINDOW_S = 10, 15 * 60
SWITCHED_OFF = "Calibration is switched off. Set CALIBRATION_PASSCODE on the engine to turn it on."


def check(request: Request, switched_off: str = SWITCHED_OFF) -> None:
    """Raise unless the request carries the passcode: 503 when none is set, 429 after too many
    wrong guesses from this address (a right one is refused too until the window ends), else 401."""
    expected = config.CALIBRATION_PASSCODE
    if not expected:
        raise HTTPException(503, switched_off)
    key = f"passcode:{client_ip(request) or 'unknown'}"
    if ratelimit.peek(key, WRONG_GUESSES, WINDOW_S):
        raise HTTPException(429, "Too many wrong passcodes. Wait 15 minutes and try again.")
    given = request.headers.get("x-calibration-passcode", "").strip()
    if not secrets.compare_digest(given.encode("utf-8"), expected.encode("utf-8")):
        ratelimit.hit(key, WRONG_GUESSES, WINDOW_S)
        raise HTTPException(401, "Wrong calibration passcode.")
