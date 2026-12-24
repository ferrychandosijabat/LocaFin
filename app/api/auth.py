"""Optional PIN/Password authentication middleware, account lock settings, and rate limiter."""

from __future__ import annotations

import hashlib
import hmac
import os
import secrets
import time
from collections import defaultdict
from typing import Any, Awaitable, Callable

from fastapi import APIRouter, Request, Response
from fastapi.responses import JSONResponse
from pydantic import BaseModel

from app.database import delete_app_setting, get_app_setting, set_app_setting

COOKIE_NAME = "lokafin_token"
MAX_FAILED_ATTEMPTS = 5
RATE_LIMIT_WINDOW_SEC = 60.0

SETTING_AUTH_HASH = "auth_secret_hash"
SETTING_AUTH_MODE = "auth_mode"  # "pin" | "password"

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


class SetupLockRequest(BaseModel):
    mode: str = "pin"  # "pin" or "password"
    secret: str
    current_secret: str = ""


class DisableLockRequest(BaseModel):
    current_secret: str = ""


def _hash_secret(secret: str, salt: str | None = None) -> str:
    salt_hex = salt or secrets.token_hex(16)
    dk = hashlib.pbkdf2_hmac(
        "sha256",
        secret.encode("utf-8"),
        salt_hex.encode("utf-8"),
        100_000,
    ).hex()
    return f"pbkdf2_sha256${salt_hex}${dk}"


def _verify_hashed_secret(provided: str, stored: str) -> bool:
    parts = (stored or "").split("$")
    if len(parts) != 3 or parts[0] != "pbkdf2_sha256":
        return False
    _, salt_hex, expected_dk = parts
    candidate = _hash_secret(provided, salt=salt_hex).split("$")[2]
    return hmac.compare_digest(candidate, expected_dk)


def _derive_session_cookie_value(secret_fingerprint: str) -> str:
    return hmac.new(
        secret_fingerprint.encode("utf-8"),
        b"locafin-session-v1",
        hashlib.sha256,
    ).hexdigest()


def get_configured_token() -> str:
    """Return active auth secret descriptor (env token or DB hash marker) for compatibility."""
    account_hash = get_app_setting(SETTING_AUTH_HASH, "").strip()
    if account_hash:
        return account_hash
    return os.environ.get("LOKAFIN_AUTH_TOKEN", "").strip()


def _get_auth_state() -> dict[str, str]:
    account_hash = get_app_setting(SETTING_AUTH_HASH, "").strip()
    if account_hash:
        mode = get_app_setting(SETTING_AUTH_MODE, "password").strip() or "password"
        return {"source": "account", "mode": mode, "secret": account_hash}
    env_tok = os.environ.get("LOKAFIN_AUTH_TOKEN", "").strip()
    if env_tok:
        return {"source": "env", "mode": "env", "secret": env_tok}
    return {"source": "none", "mode": "none", "secret": ""}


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


def _verify_raw_secret(provided: str, state: dict[str, str]) -> bool:
    source = state["source"]
    if source == "none":
        return True
    if not provided:
        return False
    if source == "account":
        return _verify_hashed_secret(provided, state["secret"])
    return hmac.compare_digest(provided.encode("utf-8"), state["secret"].encode("utf-8"))


def _verify_request_token(provided: str, state: dict[str, str]) -> bool:
    source = state["source"]
    if source == "none":
        return True
    if not provided:
        return False
    expected_cookie = _derive_session_cookie_value(state["secret"])
    if hmac.compare_digest(provided, expected_cookie):
        return True
    return _verify_raw_secret(provided, state)


def is_token_valid(provided: str, expected: str) -> bool:
    if not expected:
        return True
    if not provided:
        return False
    if expected.startswith("pbkdf2_sha256$"):
        expected_cookie = _derive_session_cookie_value(expected)
        if hmac.compare_digest(provided, expected_cookie):
            return True
        return _verify_hashed_secret(provided, expected)
    expected_cookie = _derive_session_cookie_value(expected)
    if hmac.compare_digest(provided, expected_cookie):
        return True
    return hmac.compare_digest(provided.encode("utf-8"), expected.encode("utf-8"))


def _set_session_cookie(response: Response, secret_ref: str) -> None:
    response.set_cookie(
        key=COOKIE_NAME,
        value=_derive_session_cookie_value(secret_ref),
        httponly=True,
        samesite="lax",
        path="/",
        max_age=60 * 60 * 24 * 30,
    )


async def auth_middleware(
    request: Request,
    call_next: Callable[[Request], Awaitable[Response]],
) -> Response:
    """Protect /api/* endpoints when account PIN/password or LOKAFIN_AUTH_TOKEN is configured."""
    path = request.url.path
    if (
        request.method == "OPTIONS"
        or not path.startswith("/api/")
        or path in PUBLIC_API_PATHS
    ):
        return await call_next(request)

    state = _get_auth_state()
    if state["source"] != "none":
        provided = _extract_request_token(request)
        if not _verify_request_token(provided, state):
            return JSONResponse(
                status_code=401,
                content={"detail": "Unauthorized: valid PIN/Token required"},
            )

    return await call_next(request)


@router.get("/status")
def auth_status(request: Request) -> dict[str, Any]:
    state = _get_auth_state()
    if state["source"] == "none":
        return {
            "auth_required": False,
            "authenticated": True,
            "auth_mode": "none",
            "source": "none",
        }
    provided = _extract_request_token(request)
    return {
        "auth_required": True,
        "authenticated": _verify_request_token(provided, state),
        "auth_mode": state["mode"],
        "source": state["source"],
    }


@router.post("/login")
def auth_login(payload: LoginRequest, request: Request, response: Response) -> dict[str, Any]:
    state = _get_auth_state()
    if state["source"] == "none":
        return {
            "auth_required": False,
            "authenticated": True,
            "auth_mode": "none",
            "source": "none",
        }

    ip = _client_ip(request)
    now = time.monotonic()
    recent = [ts for ts in _FAILED_ATTEMPTS[ip] if now - ts < RATE_LIMIT_WINDOW_SEC]
    _FAILED_ATTEMPTS[ip] = recent

    if len(recent) >= MAX_FAILED_ATTEMPTS:
        return JSONResponse(  # type: ignore[return-value]
            status_code=429,
            content={"detail": "Terlalu banyak percobaan gagal. Coba lagi dalam 60 detik."},
        )

    if not _verify_raw_secret(payload.token.strip(), state):
        _FAILED_ATTEMPTS[ip].append(now)
        return JSONResponse(  # type: ignore[return-value]
            status_code=401,
            content={"detail": "PIN / Password salah."},
        )

    _FAILED_ATTEMPTS[ip].clear()
    _set_session_cookie(response, state["secret"])
    return {
        "auth_required": True,
        "authenticated": True,
        "auth_mode": state["mode"],
        "source": state["source"],
    }


@router.post("/setup")
def auth_setup(payload: SetupLockRequest, response: Response) -> dict[str, Any]:
    """Enable or change account PIN (digits) or Password from the Account menu."""
    mode = (payload.mode or "pin").strip().lower()
    if mode not in ("pin", "password"):
        return JSONResponse(  # type: ignore[return-value]
            status_code=400,
            content={"detail": "Mode harus 'pin' atau 'password'."},
        )

    secret = (payload.secret or "").strip()
    if mode == "pin":
        if not secret.isdigit() or not (4 <= len(secret) <= 12):
            return JSONResponse(  # type: ignore[return-value]
                status_code=400,
                content={"detail": "PIN angka harus terdiri dari 4 sampai 12 digit."},
            )
    else:
        if len(secret) < 4:
            return JSONResponse(  # type: ignore[return-value]
                status_code=400,
                content={"detail": "Password minimal 4 karakter."},
            )

    current_state = _get_auth_state()
    if current_state["source"] != "none":
        if not _verify_raw_secret((payload.current_secret or "").strip(), current_state):
            return JSONResponse(  # type: ignore[return-value]
                status_code=401,
                content={"detail": "PIN / Password saat ini salah."},
            )

    hashed = _hash_secret(secret)
    set_app_setting(SETTING_AUTH_HASH, hashed)
    set_app_setting(SETTING_AUTH_MODE, mode)
    _set_session_cookie(response, hashed)
    return {
        "auth_required": True,
        "authenticated": True,
        "auth_mode": mode,
        "source": "account",
    }


@router.post("/disable")
def auth_disable(payload: DisableLockRequest, response: Response) -> dict[str, Any]:
    """Disable account PIN/Password lock and return to default unlocked mode."""
    current_state = _get_auth_state()
    if current_state["source"] == "env":
        return JSONResponse(  # type: ignore[return-value]
            status_code=400,
            content={
                "detail": "Kunci diatur melalui environment server (LOKAFIN_AUTH_TOKEN). Hapus env var tersebut untuk menonaktifkan."
            },
        )
    if current_state["source"] == "account":
        if not _verify_raw_secret((payload.current_secret or "").strip(), current_state):
            return JSONResponse(  # type: ignore[return-value]
                status_code=401,
                content={"detail": "PIN / Password saat ini salah."},
            )
        delete_app_setting(SETTING_AUTH_HASH)
        delete_app_setting(SETTING_AUTH_MODE)

    response.delete_cookie(key=COOKIE_NAME, path="/")
    return {
        "auth_required": False,
        "authenticated": True,
        "auth_mode": "none",
        "source": "none",
    }


@router.post("/logout")
def auth_logout(response: Response) -> dict[str, bool]:
    response.delete_cookie(key=COOKIE_NAME, path="/")
    return {"authenticated": False}
