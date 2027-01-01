"""Sign-in, sessions and access control.

Roles
  godmode       every brand, the admin UI, lab and results. Credentials come from
                the environment (GODMODE_USERNAME / GODMODE_PASSWORD_HASH), never code.
  brand_admin   one brand's dashboard, including its team.
  brand_member  one brand's dashboard, limited to the permissions granted.
  vendor_admin  a printing vendor's lead: accepts jobs, downloads print files, declares what was
                printed, closes jobs, manages presses and its own operators.
  vendor_operator  a vendor's floor staff: can see their vendor's jobs and declare rejected or
                voided labels. Cannot download print files.

Brand admins and vendor admins (and Godmode, when it has a code secret) sign in with a password and
then an authenticator code; see mfa.py.

The admin UI and lab are same-origin and use an HttpOnly session cookie. The
brand dashboard is a separate site and sends the same token as a Bearer header.
"""
import hashlib
import hmac
import secrets
from datetime import datetime, timedelta
from typing import Optional

from fastapi import APIRouter, FastAPI, HTTPException, Request
from fastapi.responses import HTMLResponse, JSONResponse, RedirectResponse
from pydantic import BaseModel

import audit
import authz
import config
import mfa
import ratelimit
from database import get_db, get_next_id
from netutil import client_ip
from observability import ApiError, error_response

# A wrong authenticator code is a 401 too, but it must not read as "your session ended": the
# dashboard keys off this code to tell the two apart.
_BAD_CODE = "That code didn't work. Check the code and your phone's clock, then try again."

SESSION_COOKIE = "ts_session"
PERMISSIONS = ("labels", "scans", "warranties", "offers")
BRAND_ROLES = ("brand_admin", "brand_member")
VENDOR_ROLES = ("vendor_admin", "vendor_operator")
MFA_CHALLENGE_MINUTES = 5
_PRIVATE_FIELDS = ("_id", "password_hash", "totp_secret_enc", "totp_pending_enc", "totp_pending_session", "totp_last_step")

GODMODE_ID = "godmode"


# ── Passwords ─────────────────────────────────────────────────────────────

_SCRYPT_N, _SCRYPT_R, _SCRYPT_P = 2 ** 14, 8, 1


def hash_password(password: str) -> str:
    salt = secrets.token_bytes(16)
    digest = hashlib.scrypt(password.encode(), salt=salt, n=_SCRYPT_N, r=_SCRYPT_R, p=_SCRYPT_P, dklen=32)
    return f"scrypt${_SCRYPT_N}${_SCRYPT_R}${_SCRYPT_P}${salt.hex()}${digest.hex()}"


def verify_password(password: str, stored: str) -> bool:
    try:
        scheme, n, r, p, salt_hex, digest_hex = stored.split("$")
        if scheme != "scrypt":
            return False
        digest = hashlib.scrypt(password.encode(), salt=bytes.fromhex(salt_hex),
                                n=int(n), r=int(r), p=int(p), dklen=len(digest_hex) // 2)
        return hmac.compare_digest(digest.hex(), digest_hex)
    except (ValueError, TypeError):
        return False


# Checked against for unknown usernames, so response time doesn't reveal which exist.
_DUMMY_HASH = hash_password(secrets.token_hex(16))


# ── Accounts ──────────────────────────────────────────────────────────────

def godmode_configured() -> bool:
    return bool(config.GODMODE_USERNAME and config.GODMODE_PASSWORD_HASH)


def _godmode_account() -> dict:
    return {"id": GODMODE_ID, "username": config.GODMODE_USERNAME, "role": "godmode",
            "brand_id": None, "permissions": list(PERMISSIONS)}


def public_account(account: dict) -> dict:
    """An account as it may leave the server: no password hash, datetimes as ISO strings (JSON-safe)."""
    return {k: (v.isoformat() if isinstance(v, datetime) else v)
            for k, v in account.items() if k not in _PRIVATE_FIELDS}


def with_brand_name(account: dict) -> dict:
    """The signed-in account plus its brand's name, for the dashboard's header."""
    if account.get("brand_id") is None:
        return account
    brand = get_db().brands.find_one({"id": account["brand_id"]}, {"_id": 0, "name": 1})
    return {**account, "brand_name": brand.get("name") if brand else None}


def create_account(*, username: str, password: str, role: str, brand_id: Optional[int], name: Optional[str] = None,
                   company: Optional[str] = None, permissions: Optional[list] = None, created_by=None,
                   vendor_id: Optional[int] = None) -> dict:
    """A new database account. It must change its starting password at first sign-in."""
    if role not in BRAND_ROLES + VENDOR_ROLES:
        raise HTTPException(422, "Unknown role")
    if role in VENDOR_ROLES and vendor_id is None:
        raise HTTPException(422, "A vendor account needs a vendor")
    if role in BRAND_ROLES and brand_id is None:
        raise HTTPException(422, "A brand account needs a brand")
    if len(password) < 10:
        raise HTTPException(422, "Passwords need at least 10 characters")
    key = username.strip().lower()
    if not key or (config.GODMODE_USERNAME and key == config.GODMODE_USERNAME.lower()):
        raise HTTPException(409, "That username isn't available")
    db = get_db()
    if db.accounts.find_one({"username": key}):
        raise HTTPException(409, "That username is already taken")
    account = {
        "id": get_next_id("accounts"), "username": key, "name": name, "company": company, "role": role,
        "brand_id": brand_id, "vendor_id": vendor_id,
        "permissions": [p for p in (permissions or []) if p in PERMISSIONS],
        "password_hash": hash_password(password), "must_change_password": True,
        "created_at": datetime.utcnow(), "created_by": created_by,
    }
    db.accounts.insert_one(dict(account))
    return public_account(account)


def is_suspended(account: Optional[dict]) -> bool:
    """True for a suspended account, or one whose brand or vendor is suspended. Godmode never is.
    A missing `status` means active, so nothing needed migrating."""
    if not account or account.get("role") == "godmode":
        return False
    if account.get("status") == "suspended":
        return True
    db = get_db()
    for key, collection in (("brand_id", db.brands), ("vendor_id", db.vendors)):
        if account.get(key) is not None:
            org = collection.find_one({"id": account[key]}, {"_id": 0, "status": 1})
            if org and org.get("status") == "suspended":
                return True
    return False


def end_sessions_of(account_id) -> None:
    get_db().sessions.delete_many({"account_id": account_id})


def authenticate(username: str, password: str) -> Optional[dict]:
    name = username.strip()
    if godmode_configured() and hmac.compare_digest(name.lower(), config.GODMODE_USERNAME.lower()):
        return _godmode_account() if verify_password(password, config.GODMODE_PASSWORD_HASH) else None
    account = get_db().accounts.find_one({"username": name.lower()}, {"_id": 0})
    if account and verify_password(password, account.get("password_hash", "")):
        return public_account(account)
    verify_password(password, _DUMMY_HASH)
    return None


# ── Sessions ──────────────────────────────────────────────────────────────

def _token_hash(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


def create_session(account: dict, mfa: bool = False) -> str:
    """A signed-in session. `mfa` records that an authenticator code was just entered (see mfa.py)."""
    token = secrets.token_urlsafe(32)
    now = datetime.utcnow()
    get_db().sessions.insert_one({
        "token_hash": _token_hash(token),
        "account_id": account["id"],
        "created_at": now,
        "expires_at": now + timedelta(hours=config.SESSION_TTL_HOURS),
        "mfa_at": now if mfa else None,
    })
    return token


def create_mfa_challenge(account: dict) -> str:
    """A short-lived ticket for "password was right, now send the code". It is not a session:
    account_for_token refuses it, so it opens nothing."""
    token = secrets.token_urlsafe(32)
    now = datetime.utcnow()
    get_db().sessions.insert_one({
        "token_hash": _token_hash(token), "account_id": account["id"], "stage": "mfa",
        "created_at": now, "expires_at": now + timedelta(minutes=MFA_CHALLENGE_MINUTES),
    })
    return token


def account_by_id(account_id) -> Optional[dict]:
    if account_id == GODMODE_ID:
        return _godmode_account() if godmode_configured() else None
    account = get_db().accounts.find_one({"id": account_id}, {"_id": 0})
    return public_account(account) if account else None


def end_session(token: Optional[str]) -> None:
    if token:
        get_db().sessions.delete_one({"token_hash": _token_hash(token)})


def account_for_token(token: Optional[str]) -> Optional[dict]:
    if not token:
        return None
    db = get_db()
    session = db.sessions.find_one({"token_hash": _token_hash(token)})
    if not session:
        return None
    if session["expires_at"] < datetime.utcnow():
        db.sessions.delete_one({"token_hash": session["token_hash"]})
        return None
    if session.get("stage") == "mfa":
        return None   # a half-finished sign-in is not a session
    account = account_by_id(session["account_id"])
    if account is None or is_suspended(account):
        return None
    # When the last authenticator code was entered in this session (a datetime), for step-up.
    return {**account, "mfa_at": session.get("mfa_at")}


def request_token(request: Request) -> Optional[str]:
    header = request.headers.get("authorization", "")
    if header.lower().startswith("bearer "):
        return header[7:].strip() or None
    return request.cookies.get(SESSION_COOKIE)


def current_account(request: Request) -> Optional[dict]:
    if not hasattr(request.state, "account"):
        request.state.account = account_for_token(request_token(request))
    return request.state.account


# ── Brute-force protection ────────────────────────────────────────────────

# Failed sign-ins are counted in the database, not in this process's memory, so the limit holds
# across several server instances and survives a restart. A username is locked out after 10
# failures in 15 minutes; one address after 30 failures across any usernames.
_USER_FAILURES, _IP_FAILURES, _WINDOW_S = 10, 30, 15 * 60


def _login_blocked(username: str, ip: Optional[str]) -> bool:
    return (ratelimit.peek(f"login-user:{username}", _USER_FAILURES, _WINDOW_S)
            or ratelimit.peek(f"login-ip:{ip or 'unknown'}", _IP_FAILURES, _WINDOW_S))


def _record_login_failure(username: str, ip: Optional[str]) -> None:
    ratelimit.hit(f"login-user:{username}", _USER_FAILURES, _WINDOW_S)
    ratelimit.hit(f"login-ip:{ip or 'unknown'}", _IP_FAILURES, _WINDOW_S)


# ── Access rules ──────────────────────────────────────────────────────────

# What the public shopper webapp needs, and nothing more.
_PUBLIC_PATHS = {"/api/health", "/health", "/favicon.ico", "/login", "/logout",
                 "/api/auth/login", "/api/auth/logout", "/api/auth/me", "/api/auth/password",
                 "/api/auth/mfa/verify"}
# All an admin can reach until their authenticator is set up.
_ENROL_PATHS = {"/api/auth/mfa/enrol", "/api/auth/mfa/confirm"}
_PUBLIC_POSTS = {"/api/verify", "/api/reports", "/api/warranties"}
_PUBLIC_GET_PREFIXES = ("/api/products/", "/api/recalls/")
# Admin UI code and styles, not data. Calibration and publishing carry their own passcode.
_PUBLIC_PREFIXES = ("/static/", "/api/calibration/", "/api/publish/", "/api/seam/")
# Brand dashboard and vendor APIs check roles per endpoint. /api/partner/ is the old name of
# /api/vendor/ and is kept for dashboards that haven't been updated yet.
_SIGNED_IN_PREFIXES = ("/api/brand/", "/api/vendor/", "/api/partner/", "/api/auth/mfa/")


def is_public(method: str, path: str) -> bool:
    if method == "OPTIONS" or path in _PUBLIC_PATHS or path.startswith(_PUBLIC_PREFIXES):
        return True
    if method == "POST" and (path in _PUBLIC_POSTS or path.startswith("/api/q/")
                             or (path.startswith("/api/offers/") and path.endswith("/events"))):
        return True
    return method == "GET" and path.startswith(_PUBLIC_GET_PREFIXES)


# Per address, per minute. A scan runs the whole image pipeline, so it is the tightest.
_PUBLIC_POST_LIMITS = {"/api/verify": 20, "/api/reports": 10, "/api/warranties": 10}
_OFFER_EVENT_LIMIT = 60
_QR_CHECK_LIMIT = 30   # the page behind a printed QR: cheap, but token guessing must stay hopeless


def _limit_public_post(request: Request, path: str):
    """429 response when this address has used up its allowance on an open endpoint, else None."""
    if request.method != "POST":
        return None
    if path in _PUBLIC_POST_LIMITS:
        bucket, limit = path, _PUBLIC_POST_LIMITS[path]
    elif path.startswith("/api/offers/") and path.endswith("/events"):
        bucket, limit = "/api/offers/events", _OFFER_EVENT_LIMIT
    elif path.startswith("/api/q/"):
        bucket, limit = "/api/q", _QR_CHECK_LIMIT
    else:
        return None
    allowed, reset_in = ratelimit.hit(f"public:{bucket}:{client_ip(request) or 'unknown'}", limit, 60)
    if allowed:
        return None
    response = error_response(request, 429, "Too many requests. Please wait a moment and try again.")
    response.headers["Retry-After"] = str(reset_in)
    return response


def _wants_html(request: Request) -> bool:
    return request.method == "GET" and not request.url.path.startswith("/api/") \
        and "text/html" in request.headers.get("accept", "")


def install_auth(app: FastAPI) -> None:
    """Lock every non-public route. Call before adding CORS so CORS wraps this."""

    @app.middleware("http")
    async def require_sign_in(request: Request, call_next):
        path = request.url.path
        if is_public(request.method, path):
            limited = _limit_public_post(request, path)
            if limited is not None:
                return limited
            return await call_next(request)
        account = current_account(request)
        if account is None:
            if _wants_html(request):
                return RedirectResponse(url=f"/login?next={path}", status_code=303)
            return error_response(request, 401, "Sign in required")
        # Accounts made by someone else start on a temporary password; only the auth
        # routes (public above) work until it's changed.
        if account.get("must_change_password"):
            return error_response(request, 403, "Change your temporary password first", "password_change_required")
        if mfa.required_for(account) and not mfa.is_enrolled(account) and path not in _ENROL_PATHS:
            return error_response(request, 403, "Set up your authenticator app to continue", "mfa_enrolment_required")
        if not path.startswith(_SIGNED_IN_PREFIXES) and account["role"] != "godmode":
            return error_response(request, 403, "This needs Godmode access")
        return await call_next(request)

    app.include_router(router)


# ── Routes ────────────────────────────────────────────────────────────────

router = APIRouter()


class LoginBody(BaseModel):
    username: str
    password: str


@router.post("/api/auth/login")
def login(body: LoginBody, request: Request):
    key = body.username.strip().lower()
    ip = client_ip(request)
    if _login_blocked(key, ip):
        audit.record(request, "auth.login.blocked", key, actor={"username": key})
        raise HTTPException(429, "Too many failed sign-ins. Wait 15 minutes and try again.",
                            headers={"Retry-After": str(_WINDOW_S)})
    account = authenticate(body.username, body.password)
    if account is None:
        _record_login_failure(key, ip)
        audit.record(request, "auth.login.failed", key, actor={"username": key})
        raise HTTPException(401, "Wrong username or password.")
    ratelimit.clear(f"login-user:{key}", _WINDOW_S)
    if is_suspended(account):
        audit.record(request, "auth.login.suspended", key, actor=account)
        # One person is switched off by their own admin; a whole brand or vendor only by the platform.
        raise ApiError(403, "Your account is suspended. Ask your brand or vendor admin to let you sign in again."
                       if account.get("status") == "suspended" else
                       "Your organisation's account is suspended. Ask your TrueScan contact.", "account_suspended")
    if mfa.required_for(account) and mfa.is_enrolled(account):
        # Right password; no session yet. The code comes next, with this ticket.
        return {"mfa_required": True, "mfa_token": create_mfa_challenge(account)}
    audit.record(request, "auth.login", key, actor=account)
    return _signed_in(request, account, create_session(account))


def account_out(account: dict) -> dict:
    """The account as the dashboard sees it: names, plus what it may do and whether MFA is set up."""
    shown = with_brand_name(account)
    if shown.get("vendor_id") is not None:
        vendor = get_db().vendors.find_one({"id": shown["vendor_id"]}, {"_id": 0, "name": 1})
        shown = {**shown, "vendor_name": vendor.get("name") if vendor else None}
    return {**shown, "mfa_required": mfa.required_for(account), "mfa_enrolled": mfa.is_enrolled(account),
            "permissions_granted": authz.permissions_of(account)}


def _signed_in(request: Request, account: dict, token: str) -> JSONResponse:
    response = JSONResponse({"token": token, "account": account_out(account)})
    # In production the cookie is always Secure, whatever the proxy header says.
    secure = config.IS_PRODUCTION or request.headers.get("x-forwarded-proto", request.url.scheme) == "https"
    response.set_cookie(SESSION_COOKIE, token, max_age=config.SESSION_TTL_HOURS * 3600,
                        httponly=True, secure=secure, samesite="lax", path="/")
    return response


class MfaVerifyBody(BaseModel):
    mfa_token: str
    code: str


@router.post("/api/auth/mfa/verify")
def mfa_verify(body: MfaVerifyBody, request: Request):
    """Second step of sign-in: the ticket from the password step, plus a code from the app."""
    ratelimit.enforce(request, "mfa-verify", 30, 5 * 60)
    db = get_db()
    ticket = db.sessions.find_one({"token_hash": _token_hash(body.mfa_token), "stage": "mfa"})
    if not ticket or ticket["expires_at"] < datetime.utcnow():
        raise HTTPException(401, "That sign-in expired. Start again.")
    account = account_by_id(ticket["account_id"])
    if account is None or is_suspended(account):
        raise HTTPException(401, "That sign-in expired. Start again.")
    if not mfa.check_code(account, body.code):
        audit.record(request, "auth.mfa.failed", account["username"], actor=account)
        raise ApiError(401, _BAD_CODE, "invalid_code")
    db.sessions.delete_one({"token_hash": ticket["token_hash"]})
    audit.record(request, "auth.login", account["username"], actor=account, after={"mfa": True})
    return _signed_in(request, account, create_session(account, mfa=True))


@router.post("/api/auth/mfa/enrol")
def mfa_enrol(request: Request):
    account = current_account(request)
    if account is None:
        raise HTTPException(401, "Sign in required")
    return mfa.begin_enrolment(account, session=_token_hash(request_token(request) or ""))


class MfaCodeBody(BaseModel):
    code: str


def _mark_session_mfa(request: Request) -> None:
    token = request_token(request)
    if token:
        get_db().sessions.update_one({"token_hash": _token_hash(token)}, {"$set": {"mfa_at": datetime.utcnow()}})


@router.post("/api/auth/mfa/confirm")
def mfa_confirm(body: MfaCodeBody, request: Request):
    account = current_account(request)
    if account is None:
        raise HTTPException(401, "Sign in required")
    if not mfa.confirm_enrolment(account, body.code):
        raise ApiError(401, _BAD_CODE, "invalid_code")
    _mark_session_mfa(request)
    audit.record(request, "auth.mfa.enrolled", account["username"])
    return {"ok": True}


@router.post("/api/auth/mfa/stepup")
def mfa_stepup(body: MfaCodeBody, request: Request):
    """Enter a fresh code to unlock the actions that ask for one (see mfa.require_step_up)."""
    account = current_account(request)
    if account is None:
        raise HTTPException(401, "Sign in required")
    if not mfa.required_for(account) or not mfa.is_enrolled(account):
        return {"ok": True}
    if not mfa.check_code(account, body.code):
        raise ApiError(401, _BAD_CODE, "invalid_code")
    _mark_session_mfa(request)
    return {"ok": True}


@router.post("/api/auth/logout")
def logout(request: Request):
    end_session(request_token(request))
    response = JSONResponse({"ok": True})
    response.delete_cookie(SESSION_COOKIE, path="/")
    return response


@router.get("/logout")
def logout_page(request: Request):
    end_session(request_token(request))
    response = RedirectResponse(url="/login", status_code=303)
    response.delete_cookie(SESSION_COOKIE, path="/")
    return response


class PasswordBody(BaseModel):
    current_password: str
    new_password: str


@router.post("/api/auth/password")
def change_password(body: PasswordBody, request: Request):
    account = current_account(request)
    if account is None:
        raise HTTPException(401, "Sign in required")
    if account["role"] == "godmode":
        raise HTTPException(400, "Godmode's password is set in the server's environment settings")
    if len(body.new_password) < 10:
        raise HTTPException(422, "Passwords need at least 10 characters")
    stored = get_db().accounts.find_one({"id": account["id"]}, {"_id": 0})
    if not stored or not verify_password(body.current_password, stored.get("password_hash", "")):
        # Not 401: the dashboard reads a 401 as "the session has ended" and signed the person out
        # for a mistyped password, with no message.
        first = bool((stored or {}).get("must_change_password"))
        raise ApiError(403, "That is not the password you were given." if first else "Your current password is wrong",
                       "wrong_password")
    if body.new_password == body.current_password:
        raise HTTPException(422, "Choose a password different from your current one")
    get_db().accounts.update_one({"id": account["id"]}, {"$set": {
        "password_hash": hash_password(body.new_password), "must_change_password": False}})
    return {"ok": True}


@router.get("/api/auth/me")
def me(request: Request):
    account = current_account(request)
    if account is None:
        raise HTTPException(401, "Sign in required")
    return account_out(account)


@router.get("/login", response_class=HTMLResponse)
def login_page():
    notice = "" if godmode_configured() else (
        '<p class="warn">Godmode sign-in isn’t set up on this server yet: add GODMODE_USERNAME '
        'and GODMODE_PASSWORD_HASH to its environment settings.</p>')
    return _LOGIN_HTML.replace("{{notice}}", notice)


_LOGIN_HTML = """<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Sign in · TrueScan</title>
<style>
  :root { color-scheme: light; }
  body { margin: 0; min-height: 100vh; display: grid; place-items: center; background: #f3f5f8; color: #1b2230;
         font: 15px/1.5 system-ui, -apple-system, "Segoe UI", sans-serif; padding: 16px; }
  form { width: 100%; max-width: 360px; background: #fff; border: 1px solid #d9dfe7; border-radius: 12px; padding: 28px; display: grid; gap: 14px; }
  h1 { font-size: 22px; margin: 0; }
  [hidden] { display: none !important; }
  label { font-size: 13px; font-weight: 600; color: #4a5566; display: grid; gap: 5px; }
  input { font: inherit; border: 1px solid #aeb8c5; border-radius: 7px; padding: 9px 11px; }
  input:focus-visible, button:focus-visible { outline: 2px solid #1f3a5f; outline-offset: 2px; }
  button { font: inherit; font-weight: 600; background: #1f3a5f; color: #fff; border: 0; border-radius: 7px; padding: 11px; cursor: pointer; }
  button:disabled { opacity: .6; cursor: default; }
  .muted { color: #647083; font-size: 13px; margin: 0; }
  .error { color: #b8322a; font-size: 13.5px; margin: 0; min-height: 1.4em; }
  .warn { color: #8f5c0e; background: #f8eedc; border-radius: 7px; padding: 8px 10px; font-size: 13px; margin: 0; }
</style></head>
<body>
<form id="signin">
  <h1>Sign in to TrueScan</h1>
  <p class="muted">Admin tools, the lab scanner and results need Godmode access.</p>
  {{notice}}
  <label for="username">Username<input id="username" name="username" autocomplete="username" required></label>
  <label for="password">Password<input id="password" name="password" type="password" autocomplete="current-password" required></label>
  <label for="code" id="code-row" hidden>Code from your authenticator app<input id="code" name="code" inputmode="numeric" autocomplete="one-time-code" maxlength="8"></label>
  <p class="error" id="error" role="alert"></p>
  <button id="submit" type="submit">Sign in</button>
</form>
<script>
  const form = document.getElementById('signin');
  let ticket = null;
  async function post(path, payload) {
    const res = await fetch(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(body.detail || 'Sign-in failed.');
    return body;
  }
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const button = document.getElementById('submit'), error = document.getElementById('error');
    button.disabled = true; error.textContent = '';
    try {
      const body = ticket
        ? await post('/api/auth/mfa/verify', { mfa_token: ticket, code: form.code.value.trim() })
        : await post('/api/auth/login', { username: form.username.value, password: form.password.value });
      if (body.mfa_required) {
        // Right password; this account also needs a code before it gets a session.
        ticket = body.mfa_token;
        document.getElementById('code-row').hidden = false;
        form.password.disabled = true; form.username.disabled = true;
        form.code.focus();
        button.disabled = false;
        return;
      }
      const next = new URLSearchParams(location.search).get('next') || '/';
      // Only a page of this site: resolving the value catches forms a browser reads as another
      // site ("//host", and a slash followed by a backslash).
      let target = '/';
      try {
        const url = new URL(next, location.origin);
        if (url.origin === location.origin) target = url.pathname + url.search + url.hash;
      } catch (e) { /* not a usable address: go home */ }
      location.href = target;
    } catch (e) { error.textContent = e.message; button.disabled = false; }
  });
</script>
</body></html>"""


# ── Brands ────────────────────────────────────────────────────────────────

def sample_brand_id() -> int:
    brand = get_db().brands.find_one({"name": config.SAMPLE_BRAND_NAME}, {"_id": 0})
    return brand["id"] if brand else ensure_sample_brand()


def ensure_sample_brand() -> int:
    """Create the sample brand if needed and give it every label that has no brand yet."""
    db = get_db()
    brand = db.brands.find_one({"name": config.SAMPLE_BRAND_NAME}, {"_id": 0})
    if not brand:
        brand = {"id": get_next_id("brands"), "name": config.SAMPLE_BRAND_NAME, "sample": True,
                 "created_at": datetime.utcnow()}
        db.brands.insert_one(dict(brand))
    for pattern in db.patterns.find({}, {"_id": 0, "id": 1, "brand_id": 1}):
        if pattern.get("brand_id") is None:
            db.patterns.update_one({"id": pattern["id"]}, {"$set": {"brand_id": brand["id"]}})

    # Scans and shopper reports made before brands existed take their label's brand.
    patterns = {p["id"]: p for p in db.patterns.find({}, {"_id": 0, "id": 1, "brand_id": 1, "serial_number": 1})}
    for scan in db.verifications.find({}, {"_id": 0, "id": 1, "pattern_id": 1, "brand_id": 1}):
        pattern = patterns.get(scan.get("pattern_id"))
        if scan.get("brand_id") is None and pattern:
            db.verifications.update_one({"id": scan["id"]}, {"$set": {"brand_id": pattern["brand_id"]}})
    by_serial = {p.get("serial_number"): p for p in patterns.values()}
    for report in db.reports.find({}, {"_id": 0, "id": 1, "code": 1, "brand_id": 1}):
        pattern = by_serial.get(report.get("code"))
        if report.get("brand_id") is None and pattern:
            db.reports.update_one({"id": report["id"]}, {"$set": {"brand_id": pattern["brand_id"], "pattern_id": pattern["id"]}})
    return brand["id"]
