"""Batch 2 tests for LokaFin v2.1: PWA manifest, Service Worker offline shell, HttpOnly cookie auth, and offline queue."""

from __future__ import annotations

import json
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from app.api.auth import reset_rate_limiter
from app.api.main import app
from app.database import init_db

ROOT_DIR = Path(__file__).resolve().parent.parent
FRONTEND_DIST = ROOT_DIR / "frontend" / "dist"


def test_pwa_manifest_and_service_worker_shell_rules() -> None:
    manifest_path = FRONTEND_DIST / "manifest.json"
    sw_path = FRONTEND_DIST / "sw.js"
    assert manifest_path.is_file()
    assert sw_path.is_file()

    manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    assert manifest["display"] == "standalone"
    assert manifest["orientation"] == "portrait"
    assert manifest["start_url"] == "/"
    assert len(manifest["icons"]) >= 2

    sw_code = sw_path.read_text(encoding="utf-8")
    assert "lokafin-v2-1-shell" in sw_code
    assert '"/api/"' in sw_code
    assert 'caches.match("/index.html")' in sw_code
    assert "caches.delete" in sw_code
    assert "token=" not in sw_code


def test_httponly_cookie_auth_flow_without_query_token(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    db_path = tmp_path / "batch2_auth.db"
    monkeypatch.setenv("LOKAFIN_DB_PATH", str(db_path))
    monkeypatch.setenv("LOKAFIN_AUTH_TOKEN", "poco-f4-secret")
    reset_rate_limiter()
    init_db(db_path)

    with TestClient(app) as client:
        # Static shell (index.html, manifest.json, sw.js) remains accessible without auth token
        assert client.get("/").status_code == 200
        assert client.get("/manifest.json").status_code == 200
        assert client.get("/sw.js").status_code == 200

        # Protected API fails without cookie
        assert client.get("/api/transactions").status_code == 401

        # Exchange token for HttpOnly session cookie (no token in query URL)
        login_res = client.post("/api/auth/login", json={"token": "poco-f4-secret"})
        assert login_res.status_code == 200
        set_cookie = login_res.headers.get("set-cookie", "").lower()
        assert "lokafin_token=" in set_cookie
        assert "httponly" in set_cookie

        # Cookie alone authorizes API requests without X-LokaFin-Token header
        tx_res = client.get("/api/transactions")
        assert tx_res.status_code == 200

        # Logout clears the session cookie
        out_res = client.post("/api/auth/logout")
        assert out_res.status_code == 200
        assert client.get("/api/transactions").status_code == 401


def test_built_bundle_has_offline_queue_and_lan_badge() -> None:
    js_files = list((FRONTEND_DIST / "assets").glob("*.js"))
    assert js_files
    bundle = "\n".join(p.read_text(encoding="utf-8") for p in js_files)
    for marker in (
        "lokafin_offline_queue",
        "Idempotency-Key",
        "LAN/Tailscale Terhubung",
        "Offline Queue",
    ):
        assert marker in bundle, f"Missing Batch 2 marker in bundle: {marker}"
