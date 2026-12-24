"""FastAPI v2 integration tests: auth middleware, rate limiting, endpoints, OCR ingest, and exports."""

from __future__ import annotations

import io
import zipfile
from pathlib import Path

import openpyxl
import pytest
from fastapi.testclient import TestClient
from PIL import Image, ImageDraw, ImageFont

from app.api.auth import reset_rate_limiter
from app.api.main import app
from app.database import VALID_CATEGORY_ICONS, init_db
from app.parsers.ocr_engine import warmup_ocr

REFERENCE_CSV_PATH = Path(__file__).resolve().parent.parent / "CSV_2026_12_18_09_00_15.csv"


def test_auth_middleware_cookie_and_rate_limit(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    db_path = tmp_path / "api_auth.db"
    monkeypatch.setenv("LOKAFIN_DB_PATH", str(db_path))
    monkeypatch.setenv("LOKAFIN_AUTH_TOKEN", "246810")
    reset_rate_limiter()
    init_db(db_path)

    with TestClient(app) as client:
        # /api/health & /api/auth/status remain accessible
        health = client.get("/api/health")
        assert health.status_code == 200
        assert health.json()["auth_required"] is True
        assert health.json()["sqlite"]["journal_mode"] == "wal"

        # Protected endpoints reject unauthenticated requests
        assert client.get("/api/budgets?month=2026-12").status_code == 401
        assert client.get("/api/bills").status_code == 401

        # Header token grants access
        ok_hdr = client.get(
            "/api/budgets?month=2026-12", headers={"X-LokaFin-Token": "246810"}
        )
        assert ok_hdr.status_code == 200

        # Failed login rate limiting (>5 wrong attempts -> 429)
        for _ in range(5):
            r_bad = client.post("/api/auth/login", json={"token": "000000"})
            assert r_bad.status_code == 401
        r_blocked = client.post("/api/auth/login", json={"token": "000000"})
        assert r_blocked.status_code == 429

        # Reset limiter and verify valid HttpOnly cookie login
        reset_rate_limiter()
        r_ok = client.post("/api/auth/login", json={"token": "246810"})
        assert r_ok.status_code == 200
        assert "lokafin_token" in client.cookies

        # Subsequent call succeeds using cookie alone
        assert client.get("/api/debts").status_code == 200


def test_api_ingest_budgets_bills_debts_and_exports(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    db_path = tmp_path / "api_full.db"
    monkeypatch.setenv("LOKAFIN_DB_PATH", str(db_path))
    monkeypatch.delenv("LOKAFIN_AUTH_TOKEN", raising=False)
    init_db(db_path)

    with TestClient(app) as client:
        # 1. Ingest reference CSV via /api/ingest/parse -> /api/ingest/commit
        csv_bytes = REFERENCE_CSV_PATH.read_bytes()
        parse_res = client.post(
            "/api/ingest/parse",
            files={"files": (REFERENCE_CSV_PATH.name, csv_bytes, "text/csv")},
        )
        assert parse_res.status_code == 200
        staged_items = parse_res.json()["items"]
        assert len(staged_items) == 90

        commit_res = client.post(
            "/api/ingest/commit",
            json={"rows": staged_items, "source_type": "csv"},
        )
        assert commit_res.status_code == 200
        assert commit_res.json() == {"inserted": 90, "skipped": 0}

        # 2. Byte-for-byte CSV export round-trip check
        exp_csv = client.get("/api/exports/csv")
        assert exp_csv.status_code == 200
        assert exp_csv.text == REFERENCE_CSV_PATH.read_text(encoding="utf-8")

        # 3. Budget + Bills + Debts API flow
        b_res = client.post(
            "/api/budgets",
            json={
                "category": "Makan",
                "month_key": "2026-12",
                "limit_amount": 500000.0,
                "rollover_enabled": False,
            },
        )
        assert b_res.status_code == 200
        assert b_res.json()["status"]["items"][0]["status"] == "OVER BUDGET"

        bill_res = client.post(
            "/api/bills",
            json={
                "title": "Kos",
                "category": "Kos",
                "wallet": "GoPay",
                "amount": 1400000.0,
                "frequency": "MONTHLY",
                "due_day": 1,
                "next_due_date": "2026-12-19",
                "auto_remind_days": 3,
            },
        )
        assert bill_res.status_code == 200
        bill_id = bill_res.json()["item"]["id"]
        pay_bill_res = client.post(
            f"/api/bills/{bill_id}/pay", json={"paid_at": "2026-12-18 22:00:00"}
        )
        assert pay_bill_res.status_code == 200
        assert pay_bill_res.json()["bill"]["next_due_date"] == "2027-01-01"

        debt_res = client.post(
            "/api/debts",
            json={
                "title": "Uang Testing Baru",
                "debt_type": "RECEIVABLE",
                "principal_amount": 200000.0,
                "counterparty": "Kantor",
            },
        )
        assert debt_res.status_code == 200
        debt_id = debt_res.json()["item"]["id"]
        pay_debt_res = client.post(
            f"/api/debts/{debt_id}/payments",
            json={
                "amount": 200000.0,
                "wallet": "Uang Testing",
                "link_to_transactions": True,
            },
        )
        assert pay_debt_res.status_code == 200
        assert pay_debt_res.json()["debt"]["status"] == "PAID"

        # 4. XLSX, JSON, HTML, and ZIP backup exports
        xlsx_res = client.get("/api/exports/xlsx?month=2026-12")
        assert xlsx_res.status_code == 200
        wb = openpyxl.load_workbook(io.BytesIO(xlsx_res.content))
        assert wb.sheetnames == [
            "Ringkasan Arus Kas",
            "Realisasi Anggaran",
            "Saldo Dompet",
            "Hutang & Piutang",
        ]

        html_res = client.get("/api/exports/html?month=2026-12")
        assert html_res.status_code == 200
        assert "LokaFin" in html_res.text

        json_res = client.get("/api/exports/json")
        assert json_res.status_code == 200
        assert len(json_res.json()["transactions"]) == 92

        zip_res = client.get("/api/exports/backup.zip")
        assert zip_res.status_code == 200
        with zipfile.ZipFile(io.BytesIO(zip_res.content), "r") as zf:
            names = set(zf.namelist())
            assert "lokafin.db" in names
            assert "snapshot.json" in names

        # 5. Mobile OCR endpoint (/api/ingest/ocr)
        img = Image.new("RGB", (900, 520), color="white")
        draw = ImageDraw.Draw(img)
        try:
            font = ImageFont.truetype("arial.ttf", 32)
        except OSError:
            font = ImageFont.load_default()
        for idx, line in enumerate(
            [
                "TRANSAKSI BERHASIL",
                "SeaBank",
                "18 Des 2026 20:30",
                "Merchant: Kopi Kenangan",
                "Total Bayar: Rp 35.000",
            ]
        ):
            draw.text((40, 35 + idx * 75), line, fill="black", font=font)
        img_buf = io.BytesIO()
        img.save(img_buf, format="PNG")

        warmup_ocr()
        ocr_res = client.post(
            "/api/ingest/ocr",
            files={"file": ("mobile_struk.png", img_buf.getvalue(), "image/png")},
            data={"default_wallet": "BCA", "save_archive": "false"},
        )
        assert ocr_res.status_code == 200
        ocr_item = ocr_res.json()["items"][0]
        assert ocr_item["amount"] == -35000.0
        assert ocr_item["wallet_raw"] == "SeaBank"

        # 6. Built PWA check
        assert client.get("/manifest.json").status_code == 200
        assert client.get("/").status_code == 200


def test_categories_dropdown_and_others_fallback(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    db_path = tmp_path / "api_cats.db"
    monkeypatch.setenv("LOKAFIN_DB_PATH", str(db_path))
    monkeypatch.delenv("LOKAFIN_AUTH_TOKEN", raising=False)
    init_db(db_path)

    with TestClient(app) as client:
        cats_res = client.get("/api/categories")
        assert cats_res.status_code == 200
        cats = cats_res.json()["items"]
        assert "Kos" in cats
        assert "Makan" in cats
        assert cats[-1] == "Others"
        assert "Transfer" not in cats

        # Existing category ("Kos") is preserved; unknown/unlisted falls back to "Others"
        tx_existing = client.post(
            "/api/transactions",
            json={
                "timestamp": "12/18/2026, 10:03 PM",
                "type": "Expense",
                "category": "Kos",
                "amount": 1400000.0,
                "currency": "IDR",
                "memo": "Sewa kamar",
                "wallet_raw": "BCA",
            },
        )
        assert tx_existing.status_code == 200

        tx_unlisted = client.post(
            "/api/transactions",
            json={
                "timestamp": "12/18/2026, 10:05 PM",
                "type": "Expense",
                "category": "Kategori Baru Tidak Terdaftar",
                "amount": 50000.0,
                "currency": "IDR",
                "memo": "Beli barang random",
                "wallet_raw": "BCA",
            },
        )
        assert tx_unlisted.status_code == 200

        tx_list = client.get("/api/transactions").json()["items"]
        by_memo = {t["memo"]: t["category"] for t in tx_list}
        assert by_memo["Sewa kamar"] == "Kos"
        assert by_memo["Beli barang random"] == "Others"

        # Budget with exact 1400000 for existing "Kos" and unknown category -> "Others"
        b_kos = client.post(
            "/api/budgets",
            json={"category": "Kos", "month_key": "2026-12", "limit_amount": 1400000.0},
        )
        assert b_kos.status_code == 200
        assert b_kos.json()["item"]["category"] == "Kos"

        b_unk = client.post(
            "/api/budgets",
            json={"category": "__UNLISTED__", "month_key": "2026-12", "limit_amount": 250000.0},
        )
        assert b_unk.status_code == 200
        assert b_unk.json()["item"]["category"] == "Others"

        # Recurring bill with unlisted category -> "Others"
        bill_unk = client.post(
            "/api/bills",
            json={
                "title": "Iuran Komplek",
                "category": "Iuran Tidak Ada",
                "wallet": "BCA",
                "amount": 75000.0,
                "frequency": "MONTHLY",
                "due_day": 5,
                "next_due_date": "2027-01-05",
            },
        )
        assert bill_unk.status_code == 200
        assert bill_unk.json()["item"]["category"] == "Others"


def test_add_and_delete_categories_and_wallets_api(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    db_path = tmp_path / "api_cat_wallet.db"
    monkeypatch.setenv("LOKAFIN_DB_PATH", str(db_path))
    monkeypatch.delenv("LOKAFIN_AUTH_TOKEN", raising=False)
    init_db(db_path)

    with TestClient(app) as client:
        # 1. Add custom category with auto-keywords
        cat_res = client.post(
            "/api/categories",
            json={"name": "Hiburan", "keywords": "netflix, bioskop"},
        )
        assert cat_res.status_code == 200
        assert "Hiburan" in cat_res.json()["items"]

        # Transaction with blank category & matching memo auto-categorizes to "Hiburan"
        tx_auto = client.post(
            "/api/transactions",
            json={
                "timestamp": "12/18/2026, 10:15 PM",
                "type": "Expense",
                "category": "",
                "amount": 186000.0,
                "currency": "IDR",
                "memo": "Langganan Netflix",
                "wallet_raw": "BCA",
            },
        )
        assert tx_auto.status_code == 200
        txs = client.get("/api/transactions").json()["items"]
        assert txs[0]["category"] == "Hiburan"

        # Cannot delete Others
        assert client.delete("/api/categories/Others").status_code == 400

        # 2. Add new wallet & verify balance + delete guard
        w_add = client.post(
            "/api/wallets",
            json={"name": "OVO", "initial_balance": 250000.0, "is_active": True},
        )
        assert w_add.status_code == 200
        wallets = client.get("/api/wallets").json()["items"]
        ovo = next(w for w in wallets if w["name"] == "OVO")
        assert ovo["balance"] == 250000.0

        # Unused OVO wallet can be deleted; BCA (used by Netflix tx) cannot
        assert client.delete(f"/api/wallets/{ovo['id']}").status_code == 200
        bca = next(w for w in wallets if w["name"] == "BCA")
        assert client.delete(f"/api/wallets/{bca['id']}").status_code == 400


def test_wallet_customization_color_icon_and_click_transactions(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    db_path = tmp_path / "api_wallet_style.db"
    monkeypatch.setenv("LOKAFIN_DB_PATH", str(db_path))
    monkeypatch.delenv("LOKAFIN_AUTH_TOKEN", raising=False)
    init_db(db_path)

    with TestClient(app) as client:
        # Default styles assigned automatically to seeded wallets
        wallets = {w["name"]: w for w in client.get("/api/wallets").json()["items"]}
        assert wallets["BCA"]["color"] == "#1D4ED8"
        assert wallets["BCA"]["icon"] == "landmark"
        assert wallets["SeaBank"]["color"] == "#EA580C"
        assert wallets["SeaBank"]["icon"] == "piggy-bank"
        assert wallets["GoPay"]["color"] == "#059669"
        assert wallets["GoPay"]["icon"] == "smartphone"
        assert wallets["Cash"]["color"] == "#B45309"
        assert wallets["Cash"]["icon"] == "banknote"

        # Create wallet with custom color and icon template
        res_create = client.post(
            "/api/wallets",
            json={
                "name": "Kartu Kredit",
                "initial_balance": 100000.0,
                "is_active": True,
                "color": "#6d28d9",
                "icon": "credit-card",
            },
        )
        assert res_create.status_code == 200

        # Invalid hex color or unknown icon returns 400
        assert (
            client.post(
                "/api/wallets",
                json={"name": "BadColor", "color": "not-hex", "icon": "wallet"},
            ).status_code
            == 400
        )
        assert (
            client.post(
                "/api/wallets",
                json={"name": "BadIcon", "color": "#0F766E", "icon": "nonexistent"},
            ).status_code
            == 400
        )

        # Update wallet customization
        wallets2 = {w["name"]: w for w in client.get("/api/wallets").json()["items"]}
        kk = wallets2["Kartu Kredit"]
        assert kk["color"] == "#6D28D9"
        assert kk["icon"] == "credit-card"

        res_upd = client.put(
            f"/api/wallets/{kk['id']}",
            json={
                "initial_balance": 200000.0,
                "is_active": True,
                "color": "#E11D48",
                "icon": "gift",
            },
        )
        assert res_upd.status_code == 200
        kk_after = next(
            w for w in client.get("/api/wallets").json()["items"] if w["id"] == kk["id"]
        )
        assert kk_after["color"] == "#E11D48"
        assert kk_after["icon"] == "gift"
        assert kk_after["balance"] == 200000.0

        # Import reference CSV and inspect all transactions for Cash wallet
        parse_res = client.post(
            "/api/ingest/parse",
            files={"files": (REFERENCE_CSV_PATH.name, REFERENCE_CSV_PATH.read_bytes(), "text/csv")},
        )
        assert parse_res.status_code == 200
        assert (
            client.post(
                "/api/ingest/commit",
                json={"rows": parse_res.json()["items"], "source_type": "csv"},
            ).status_code
            == 200
        )

        cash_txs = client.get("/api/transactions?wallet=Cash").json()["items"]
        assert len(cash_txs) == 4
        assert round(sum(t["wallet_effect"] for t in cash_txs), 2) == 490000.0

        wallets_after = {w["name"]: w for w in client.get("/api/wallets").json()["items"]}
        assert wallets_after["Cash"]["tx_count"] == 4
        assert wallets_after["Cash"]["balance"] == 490000.0
        assert wallets_after["Cash"]["total_in"] == 1000000.0
        assert wallets_after["Cash"]["total_out"] == 510000.0


def test_category_dashboard_58_icons_customization_and_click_transactions(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    assert len(VALID_CATEGORY_ICONS) == 58

    db_path = tmp_path / "api_cat_dashboard.db"
    monkeypatch.setenv("LOKAFIN_DB_PATH", str(db_path))
    monkeypatch.delenv("LOKAFIN_AUTH_TOKEN", raising=False)
    init_db(db_path)

    with TestClient(app) as client:
        # Import reference CSV
        parse_res = client.post(
            "/api/ingest/parse",
            files={"files": (REFERENCE_CSV_PATH.name, REFERENCE_CSV_PATH.read_bytes(), "text/csv")},
        )
        assert parse_res.status_code == 200
        assert (
            client.post(
                "/api/ingest/commit",
                json={"rows": parse_res.json()["items"], "source_type": "csv"},
            ).status_code
            == 200
        )

        # GET /api/categories preserves items: list[str] and provides details stats + default styles
        cat_res = client.get("/api/categories")
        assert cat_res.status_code == 200
        payload = cat_res.json()
        assert isinstance(payload["items"], list)
        assert "Makan" in payload["items"]
        assert "Others" in payload["items"]

        details = {d["name"]: d for d in payload["details"]}
        makan = details["Makan"]
        assert makan["color"] == "#EA580C"
        assert makan["icon"] == "utensils"
        assert makan["tx_count"] > 0
        assert makan["total_expense"] > 0
        assert makan["expense_share_pct"] > 0
        assert details["Savings Interest"]["total_income"] > 0

        # Click category card -> fetch all transactions for Makan
        makan_txs = client.get("/api/transactions?category=Makan").json()["items"]
        assert len(makan_txs) == makan["tx_count"]
        assert round(sum(abs(float(t["amount"])) for t in makan_txs), 2) == round(
            makan["total_expense"], 2
        )

        # Create new category with custom color and icon from 58-icon catalog
        create_res = client.post(
            "/api/categories",
            json={
                "name": "Gaming & Hobi",
                "keywords": "steam, valorant",
                "color": "#9333ea",
                "icon": "gamepad",
            },
        )
        assert create_res.status_code == 200
        assert create_res.json()["style"] == {"color": "#9333EA", "icon": "gamepad"}

        # Customize existing category ("Makan") and built-in "Others"
        upd_makan = client.put(
            "/api/categories/Makan",
            json={"color": "#dc2626", "icon": "pizza"},
        )
        assert upd_makan.status_code == 200
        assert upd_makan.json()["category"] == {
            "name": "Makan",
            "color": "#DC2626",
            "icon": "pizza",
        }

        upd_others = client.put(
            "/api/categories/Others",
            json={"color": "#0F766E", "icon": "sparkles"},
        )
        assert upd_others.status_code == 200
        assert upd_others.json()["category"]["icon"] == "sparkles"

        # Invalid color, unknown icon, or Transfer customization returns 400
        assert (
            client.put(
                "/api/categories/Makan",
                json={"color": "not-hex", "icon": "pizza"},
            ).status_code
            == 400
        )
        assert (
            client.put(
                "/api/categories/Makan",
                json={"color": "#12345", "icon": "pizza"},
            ).status_code
            == 400
        )
        assert (
            client.put(
                "/api/categories/Makan",
                json={"color": "#DC2626", "icon": "invalid-icon"},
            ).status_code
            == 400
        )
        assert (
            client.put(
                "/api/categories/Transfer",
                json={"color": "#DC2626", "icon": "tag"},
            ).status_code
            == 400
        )

        # Hex input without leading '#' and 3-digit shorthand (#RGB) work on both wallets & categories
        hex_cat = client.put(
            "/api/categories/Kos",
            json={"color": "ff5733", "icon": "home"},
        )
        assert hex_cat.status_code == 200
        assert hex_cat.json()["category"]["color"] == "#FF5733"

        hex_short_wallet = client.post(
            "/api/wallets",
            json={"name": "Dana Hex", "initial_balance": 0.0, "color": "#f80", "icon": "wallet"},
        )
        assert hex_short_wallet.status_code == 200
        wallets_hex = {w["name"]: w for w in client.get("/api/wallets").json()["items"]}
        assert wallets_hex["Dana Hex"]["color"] == "#FF8800"

        # Updated styles propagate to /api/categories details, /api/dashboard, and /api/budgets
        details_after = {d["name"]: d for d in client.get("/api/categories").json()["details"]}
        assert details_after["Makan"]["color"] == "#DC2626"
        assert details_after["Makan"]["icon"] == "pizza"
        assert details_after["Gaming & Hobi"]["icon"] == "gamepad"
        assert details_after["Others"]["icon"] == "sparkles"

        dash = client.get("/api/dashboard").json()
        assert dash["category_styles"]["Makan"] == {"color": "#DC2626", "icon": "pizza"}
        budgets = client.get("/api/budgets?month=2026-12").json()
        assert budgets["category_styles"]["Gaming & Hobi"] == {
            "color": "#9333EA",
            "icon": "gamepad",
        }
