"""Optional PIN/Token authentication middleware, login cookie endpoint, and rate limiter."""

from __future__ import annotations

import hmac
import os
import time
from collections import defaultdict
from typing import Awaitable, Callable

from fastapi import APIRouter, Request, Response
from fastapi.responses import JSONResponse
from pydantic import BaseModel

COOKIE_NAME = "lokafin_token"
MAX_FAILED_ATTEMPTS = 5
RATE_LIMIT_WINDOW_SEC = 60.0

_FAILED_ATTEMPTS: dict[str, list[float]] = defaultdict(list)

PUBLIC_API_PATHS = {
    "/api/health",
    "/api/auth/status",
    "/api/auth/login",
    "/api/auth/logout",
}

router = APIRouter(prefix="/api/auth", tags=["auth"])


class LoginRequest(BaseModel):
    token: str


def get_configured_token() -> str:
    """Read LOKAFIN_AUTH_TOKEN dynamically from environment."""
    return os.environ.get("LOKAFIN_AUTH_TOKEN", "").strip()


def reset_rate_limiter() -> None:
    """Clear in-memory failed login attempts (useful in unit tests)."""
    _FAILED_ATTEMPTS.clear()


def _client_ip(request: Request) -> str:
    forwarded = request.headers.get("x-forwarded-for")
    if forwarded:
        return forwarded.split(",")[0].strip()
    return request.client.host if request.client else "unknown"


def _extract_request_token(request: Request) -> str:
    header_tok = request.headers.get("x-lokafin-token")
    if header_tok:
        return header_tok.strip()
    auth_hdr = request.headers.get("authorization", "")
    if auth_hdr.lower().startswith("bearer "):
        return auth_hdr[7:].strip()
    cookie_tok = request.cookies.get(COOKIE_NAME)
    if cookie_tok:
        return cookie_tok.strip()
    return ""


def is_token_valid(provided: str, expected: str) -> bool:
    if not expected:
        return True
    if not provided:
        return False
    return hmac.compare_digest(provided.encode("utf-8"), expected.encode("utf-8"))


async def auth_middleware(
    request: Request,
    call_next: Callable[[Request], Awaitable[Response]],
) -> Response:
    """Protect /api/* endpoints when LOKAFIN_AUTH_TOKEN is configured."""
    path = request.url.path
    if (
        request.method == "OPTIONS"
        or not path.startswith("/api/")
        or path in PUBLIC_API_PATHS
    ):
        return await call_next(request)

    expected = get_configured_token()
    if expected:
        provided = _extract_request_token(request)
        if not is_token_valid(provided, expected):
            return JSONResponse(
                status_code=401,
                content={"detail": "Unauthorized: valid PIN/Token required"},
            )

    return await call_next(request)


@router.get("/status")
def auth_status(request: Request) -> dict[str, bool]:
    expected = get_configured_token()
    if not expected:
        return {"auth_required": False, "authenticated": True}
    provided = _extract_request_token(request)
    return {
        "auth_required": True,
        "authenticated": is_token_valid(provided, expected),
    }


@router.post("/login")
def auth_login(payload: LoginRequest, request: Request, response: Response) -> dict[str, bool]:
    expected = get_configured_token()
    if not expected:
        return {"auth_required": False, "authenticated": True}

    ip = _client_ip(request)
    now = time.monotonic()
    recent = [ts for ts in _FAILED_ATTEMPTS[ip] if now - ts < RATE_LIMIT_WINDOW_SEC]
    _FAILED_ATTEMPTS[ip] = recent

    if len(recent) >= MAX_FAILED_ATTEMPTS:
        raise_res = JSONResponse(
            status_code=429,
            content={"detail": "Too many failed login attempts. Try again in 60 seconds."},
        )
        return raise_res  # type: ignore[return-value]

    if not is_token_valid(payload.token.strip(), expected):
        _FAILED_ATTEMPTS[ip].append(now)
        return JSONResponse(  # type: ignore[return-value]
            status_code=401,
            content={"detail": "PIN / Token salah."},
        )

    _FAILED_ATTEMPTS[ip].clear()
    response.set_cookie(
        key=COOKIE_NAME,
        value=expected,
        httponly=True,
        samesite="lax",
        path="/",
        max_age=60 * 60 * 24 * 30,
    )
    return {"auth_required": True, "authenticated": True}


@router.post("/logout")
def auth_logout(response: Response) -> dict[str, bool]:
    response.delete_cookie(key=COOKIE_NAME, path="/")
    return {"authenticated": False}
