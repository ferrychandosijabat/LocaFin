"""Unit tests for default-unlocked mode and user-configurable Account PIN/Password lock."""

from __future__ import annotations

from pathlib import Path

from fastapi.testclient import TestClient

from app.api import auth as auth_mod
from app.api.main import app
from app.database import init_db


def test_default_no_pin_then_pin_password_disable_flow(tmp_path: Path, monkeypatch) -> None:
    db_file = tmp_path / "lokafin_auth_test.db"
    monkeypatch.setattr("app.database.DEFAULT_DB_PATH", db_file)
    monkeypatch.setenv("LOKAFIN_DB_PATH", str(db_file))
    monkeypatch.delenv("LOKAFIN_AUTH_TOKEN", raising=False)
    auth_mod.reset_rate_limiter()
    init_db(db_file)

    client = TestClient(app)

    # 1. Default: unlocked (no PIN required)
    st = client.get("/api/auth/status").json()
    assert st["auth_required"] is False
    assert st["authenticated"] is True
    assert st["auth_mode"] == "none"
    assert client.get("/api/wallets").status_code == 200

    # 2. Invalid numeric PIN rejected
    bad_pin = client.post("/api/auth/setup", json={"mode": "pin", "secret": "ab12"})
    assert bad_pin.status_code == 400

    # 3. Enable 6-digit PIN from Account menu
    ok_setup = client.post("/api/auth/setup", json={"mode": "pin", "secret": "123456"})
    assert ok_setup.status_code == 200
    assert ok_setup.json()["auth_mode"] == "pin"
    assert ok_setup.json()["source"] == "account"

    # Unauthenticated client is blocked
    anon = TestClient(app)
    assert anon.get("/api/wallets").status_code == 401
    assert anon.post("/api/auth/login", json={"token": "000000"}).status_code == 401
    assert anon.post("/api/auth/login", json={"token": "123456"}).status_code == 200
    assert anon.get("/api/wallets").status_code == 200

    # 4. Change from PIN to Password requires current PIN
    wrong_curr = client.post(
        "/api/auth/setup",
        json={"mode": "password", "secret": "rahasia99", "current_secret": "999999"},
    )
    assert wrong_curr.status_code == 401

    ok_pw = client.post(
        "/api/auth/setup",
        json={"mode": "password", "secret": "rahasia99", "current_secret": "123456"},
    )
    assert ok_pw.status_code == 200
    assert ok_pw.json()["auth_mode"] == "password"

    # 5. Disable lock requires current password and returns to open mode
    assert client.post("/api/auth/disable", json={"current_secret": "salah"}).status_code == 401
    ok_off = client.post("/api/auth/disable", json={"current_secret": "rahasia99"})
    assert ok_off.status_code == 200
    assert ok_off.json()["auth_required"] is False
    assert ok_off.json()["auth_mode"] == "none"

    st_after = TestClient(app).get("/api/auth/status").json()
    assert st_after["auth_required"] is False
    assert TestClient(app).get("/api/wallets").status_code == 200
