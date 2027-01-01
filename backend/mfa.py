"""Two-step sign-in with an authenticator app (TOTP), and "step-up" for risky actions.

Who needs it: brand admins and vendor admins, and Godmode when GODMODE_TOTP_SECRET is set. Their
account stores the secret encrypted; signing in is two steps (password, then a 6-digit code).

Step-up: creating a print job, engaging a vendor and approving a press are the actions that could
do real damage if a session were stolen. They also need a code entered within the last
MFA_STEP_UP_MINUTES, not just a valid session.

Codes are single-use: a code that was already accepted is refused, so shoulder-surfing a code
or replaying a captured request does not work. Wrong codes are rate limited per account.
"""
import time
from datetime import datetime, timedelta
from typing import Optional

import pyotp
from fastapi import HTTPException, Request

import config
import crypto
import ratelimit
from database import get_db
from observability import ApiError

MFA_ROLES = ("brand_admin", "vendor_admin")
_PERIOD = 30
_ATTEMPTS, _WINDOW_S = 6, 5 * 60


def enforced() -> bool:
    """MFA_ENFORCE=off turns the requirement off (for a first rollout); it is on by default."""
    import os
    return os.environ.get("MFA_ENFORCE", "on").strip().lower() not in ("off", "0", "false", "no")


def required_for(account: dict) -> bool:
    if not enforced():
        return False
    if account.get("role") == "godmode":
        return bool(config.GODMODE_TOTP_SECRET)
    return account.get("role") in MFA_ROLES


def is_enrolled(account: dict) -> bool:
    if account.get("role") == "godmode":
        return bool(config.GODMODE_TOTP_SECRET)
    return bool(account.get("totp_enrolled"))


def _secret_of(account: dict) -> Optional[str]:
    if account.get("role") == "godmode":
        return config.GODMODE_TOTP_SECRET or None
    stored = get_db().accounts.find_one({"id": account["id"]}, {"_id": 0, "totp_secret_enc": 1, "brand_id": 1})
    if not stored or not stored.get("totp_secret_enc"):
        return None
    return crypto.decrypt(stored.get("brand_id"), stored["totp_secret_enc"])


def _accepted_step(secret: str, code: str, last_step: int) -> Optional[int]:
    """The 30-second step this code belongs to (allowing one step of clock drift), if it is new."""
    code = (code or "").strip().replace(" ", "")
    if not (code.isdigit() and len(code) == 6):
        return None
    totp = pyotp.TOTP(secret, interval=_PERIOD)
    now = int(time.time())
    for drift in (0, -1, 1):
        step = now // _PERIOD + drift
        if step > last_step and totp.at(step * _PERIOD) == code:
            return step
    return None


def check_code(account: dict, code: str, secret: Optional[str] = None) -> bool:
    """True when `code` is a fresh valid code for this account. Counts wrong tries; raises 429 past the limit."""
    key = f"mfa:{account['id']}"
    if ratelimit.peek(key, _ATTEMPTS, _WINDOW_S):
        raise HTTPException(429, "Too many wrong codes. Wait a few minutes and try again.",
                            headers={"Retry-After": str(_WINDOW_S)})
    secret = secret or _secret_of(account)
    if not secret:
        return False
    accounts = get_db().accounts
    last = (accounts.find_one({"id": account["id"]}, {"totp_last_step": 1}) or {}).get("totp_last_step", 0) \
        if account.get("role") != "godmode" else _godmode_last_step()
    step = _accepted_step(secret, code, last)
    if step is None:
        ratelimit.hit(key, _ATTEMPTS, _WINDOW_S)
        return False
    if account.get("role") == "godmode":
        _godmode_last_step(step)
    else:
        accounts.update_one({"id": account["id"]}, {"$set": {"totp_last_step": step}})
    ratelimit.clear(key, _WINDOW_S)
    return True


def _godmode_last_step(set_to: Optional[int] = None) -> int:
    coll = get_db().mfa_state
    if set_to is not None:
        coll.update_one({"_id": "godmode"}, {"$set": {"last_step": set_to}}, upsert=True)
        return set_to
    return (coll.find_one({"_id": "godmode"}) or {}).get("last_step", 0)


# ── Enrolment ─────────────────────────────────────────────────────────────

def _qr_rows(text: str) -> list[str]:
    """A QR carrying `text`, as rows of 1 (dark) and 0 (light). Worked out here and drawn by the
    dashboard, so the secret is never sent to an outside QR service."""
    from reportlab.graphics.barcode.qr import QrCodeWidget

    qr = QrCodeWidget(text, barLevel="M", barBorder=0).qr
    qr.make()
    count = qr.getModuleCount()
    return ["".join("1" if qr.isDark(row, col) else "0" for col in range(count)) for row in range(count)]


def begin_enrolment(account: dict, session: Optional[str] = None) -> dict:
    """A secret for the account, kept pending until a code from it is confirmed.

    Asked again in the same signed-in `session`, the waiting secret is handed back: phones reload the page
    when the person returns from the authenticator app, and a new one each time made the key they had just
    added useless. Another session gets a new one, so nobody finishes a setup that someone else began."""
    if account.get("role") == "godmode":
        raise HTTPException(400, "Godmode's code is set in the server's environment settings")
    stored = get_db().accounts.find_one({"id": account["id"]}, {
        "_id": 0, "totp_enrolled": 1, "totp_pending_enc": 1, "totp_pending_session": 1, "brand_id": 1}) or {}
    if stored.get("totp_enrolled"):
        # Setting up again asked for no current code: a stolen session could replace the owner's
        # authenticator, pass every step-up check and lock the owner out. A lost phone goes
        # through an admin's reset (mfa.reset), which also ends the account's sessions.
        raise HTTPException(409, "An authenticator is already set up. Ask an admin to reset it if the phone is lost.")
    waiting = stored.get("totp_pending_enc") if session and stored.get("totp_pending_session") == session else None
    if waiting:
        secret = crypto.decrypt(stored.get("brand_id"), waiting)
    else:
        secret = pyotp.random_base32()
        get_db().accounts.update_one({"id": account["id"]}, {"$set": {
            "totp_pending_enc": crypto.encrypt(stored.get("brand_id"), secret), "totp_pending_session": session}})
    uri = pyotp.TOTP(secret, interval=_PERIOD).provisioning_uri(name=account["username"], issuer_name=config.MFA_ISSUER)
    return {"secret": secret, "otpauth_uri": uri, "qr": _qr_rows(uri)}


def confirm_enrolment(account: dict, code: str) -> bool:
    stored = get_db().accounts.find_one({"id": account["id"]}, {"_id": 0, "totp_pending_enc": 1, "brand_id": 1})
    if not stored or not stored.get("totp_pending_enc"):
        raise HTTPException(409, "Start setup first")
    secret = crypto.decrypt(stored.get("brand_id"), stored["totp_pending_enc"])
    if not check_code(account, code, secret=secret):
        return False
    get_db().accounts.update_one({"id": account["id"]}, {
        "$set": {"totp_secret_enc": crypto.encrypt(stored.get("brand_id"), secret), "totp_enrolled": True,
                 "totp_enrolled_at": datetime.utcnow()},
        "$unset": {"totp_pending_enc": "", "totp_pending_session": ""}})
    return True


def reset(account_id: int) -> None:
    """Remove an account's authenticator (a lost phone). The person enrols again at next sign-in."""
    get_db().accounts.update_one({"id": account_id}, {
        "$set": {"totp_enrolled": False},
        "$unset": {"totp_secret_enc": "", "totp_pending_enc": "", "totp_pending_session": "", "totp_last_step": ""}})
    get_db().sessions.delete_many({"account_id": account_id})


# ── Step-up ───────────────────────────────────────────────────────────────

def require_step_up(request: Request) -> None:
    """Raise 403 `step_up_required` unless this session entered a code recently.

    Does nothing for accounts MFA doesn't apply to (and when it is switched off)."""
    account = getattr(request.state, "account", None)
    if account is None or not required_for(account):
        return
    at = account.get("mfa_at")
    if isinstance(at, str):
        at = datetime.fromisoformat(at)
    if not at or datetime.utcnow() - at > timedelta(minutes=config.MFA_STEP_UP_MINUTES):
        raise ApiError(403, "Enter your authenticator code to continue", "step_up_required")
