"""LokaFin v2 FastAPI application entrypoint with WAL init, auth middleware, CORS, and PWA static serving."""

from __future__ import annotations

import os
import threading
from contextlib import asynccontextmanager
from pathlib import Path
from typing import AsyncIterator

from fastapi import FastAPI, HTTPException, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles

from app.api import (
    auth,
    bills,
    budgets,
    debts,
    exports,
    goals,
    ingest,
    quarantine,
    settings,
    transactions,
)
from app.cloud_sync import get_cloud_sync_status, is_turso_configured, pull_from_turso, push_to_turso
from app.database import get_sqlite_pragmas, init_db

ROOT_DIR = Path(__file__).resolve().parent.parent.parent
FRONTEND_DIST = ROOT_DIR / "frontend" / "dist"

_BOOT_LOCK = threading.Lock()
_BOOT_DONE = False


def _ensure_bootstrapped() -> None:
    """Guarantee SQLite init & Turso pull run once per process (even if lifespan is skipped on serverless)."""
    global _BOOT_DONE
    if _BOOT_DONE:
        return
    with _BOOT_LOCK:
        if _BOOT_DONE:
            return
        if is_turso_configured():
            try:
                pull_from_turso()
            except Exception:
                init_db()
        else:
            init_db()
        _BOOT_DONE = True


@asynccontextmanager
async def lifespan(_app: FastAPI) -> AsyncIterator[None]:
    _ensure_bootstrapped()
    yield


app = FastAPI(
    title="LokaFin v2 API",
    version="2.0.0",
    description="Self-Hosted Multi-Device Money Manager, OCR/PDF Parser & CSV Hub",
    lifespan=lifespan,
)


@app.middleware("http")
async def serverless_bootstrap_middleware(request: Request, call_next):
    if os.environ.get("VERCEL") and request.url.path.startswith("/api/"):
        _ensure_bootstrapped()
    return await call_next(request)

app.add_middleware(
    CORSMiddleware,
    allow_origin_regex=r"https?://.*",
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)
app.middleware("http")(auth.auth_middleware)

app.include_router(auth.router)
app.include_router(transactions.router)
app.include_router(budgets.router)
app.include_router(bills.router)
app.include_router(debts.router)
app.include_router(ingest.router)
app.include_router(exports.router)
app.include_router(quarantine.router)
app.include_router(goals.router)
app.include_router(settings.router)


@app.get("/api/health", tags=["system"])
def health_check() -> dict[str, object]:
    init_db()
    return {
        "status": "ok",
        "version": "2.0.0",
        "sqlite": get_sqlite_pragmas(),
        "auth_required": bool(auth.get_configured_token()),
        "cloud_sync": get_cloud_sync_status(),
    }


@app.post("/api/cloud/sync", tags=["system"])
def trigger_cloud_sync(mode: str = "pull") -> dict[str, object]:
    if not is_turso_configured():
        return {
            "enabled": False,
            "message": "Turso Cloud belum dikonfigurasi (mode lokal aktif).",
            "cloud_sync": get_cloud_sync_status(),
        }
    try:
        if mode == "push":
            res = push_to_turso(force_full=True)
        else:
            res = pull_from_turso()
    except Exception as exc:
        raise HTTPException(status_code=502, detail=f"Gagal sinkronisasi Turso: {exc}") from exc
    return {**res, "cloud_sync": get_cloud_sync_status()}


def _mount_pwa_static() -> None:
    assets_dir = FRONTEND_DIST / "assets"
    if assets_dir.is_dir():
        app.mount("/assets", StaticFiles(directory=str(assets_dir)), name="pwa-assets")


_mount_pwa_static()


@app.get("/{full_path:path}", include_in_schema=False)
def serve_pwa(full_path: str) -> FileResponse:
    if full_path.startswith("api"):
        raise HTTPException(status_code=404, detail="API endpoint not found.")

    if FRONTEND_DIST.is_dir():
        candidate = (FRONTEND_DIST / full_path).resolve()
        if (
            full_path
            and candidate.is_file()
            and FRONTEND_DIST.resolve() in candidate.parents
        ):
            return FileResponse(str(candidate))
        index_html = FRONTEND_DIST / "index.html"
        if index_html.is_file():
            return FileResponse(str(index_html))

    raise HTTPException(
        status_code=404,
        detail="Frontend build not found. Run `npm run build` inside frontend/.",
    )
