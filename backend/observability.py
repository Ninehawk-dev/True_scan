"""Request ids and a uniform error body.

Every response carries an X-Request-ID (the caller's, if it sent a sane one, else a new one),
and every error body carries the same id plus a machine-readable `code`. `detail` is kept exactly
as it was, because both dashboards read it. The id is also what an audit event stores, so a
support question ("what happened on request X?") can be answered from the log.
"""
import logging
import re
import uuid

from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse
from starlette.exceptions import HTTPException as StarletteHTTPException

log = logging.getLogger("truescan.request")

_SANE_ID = re.compile(r"^[A-Za-z0-9._-]{8,64}$")


class ApiError(StarletteHTTPException):
    """An HTTP error with a machine-readable `code`, for conditions a client must react to
    (for example `step_up_required`). `detail` stays a plain sentence a person can read."""

    def __init__(self, status_code: int, detail: str, code: str, headers: dict | None = None):
        super().__init__(status_code, detail, headers=headers)
        self.code = code


def request_id_of(request: Request) -> str:
    return getattr(request.state, "request_id", "") or ""


def _code_for(status: int, detail) -> str:
    if isinstance(detail, dict) and isinstance(detail.get("code"), str):
        return detail["code"]
    return {
        400: "bad_request", 401: "unauthenticated", 403: "forbidden", 404: "not_found",
        409: "conflict", 413: "too_large", 422: "invalid", 429: "rate_limited",
    }.get(status, "error" if status < 500 else "server_error")


def error_response(request: Request, status: int, detail, code: str | None = None) -> JSONResponse:
    """An error body in the standard shape, for code that answers directly (middleware) instead of raising."""
    return JSONResponse({"detail": detail, "code": code or _code_for(status, detail),
                         "request_id": request_id_of(request)}, status_code=status)


def install(app: FastAPI) -> None:
    @app.middleware("http")
    async def request_id_middleware(request: Request, call_next):
        supplied = request.headers.get("x-request-id", "")
        rid = supplied if _SANE_ID.match(supplied) else uuid.uuid4().hex
        request.state.request_id = rid
        response = await call_next(request)
        response.headers["X-Request-ID"] = rid
        return response

    @app.exception_handler(StarletteHTTPException)
    async def http_error(request: Request, exc: StarletteHTTPException):
        body = {
            "detail": exc.detail,
            "code": getattr(exc, "code", None) or _code_for(exc.status_code, exc.detail),
            "request_id": request_id_of(request),
        }
        return JSONResponse(body, status_code=exc.status_code, headers=getattr(exc, "headers", None))

    @app.exception_handler(Exception)
    async def unhandled_error(request: Request, exc: Exception):
        rid = request_id_of(request)
        log.exception("unhandled error request_id=%s path=%s", rid, request.url.path)
        # The message stays generic: a stack trace or a database error must never reach a client.
        return JSONResponse(
            {"detail": "Something went wrong on our side.", "code": "server_error", "request_id": rid},
            status_code=500,
            headers={"X-Request-ID": rid},
        )
