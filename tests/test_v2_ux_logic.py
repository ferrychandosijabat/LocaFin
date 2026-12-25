"""Unit & integration tests for LokaFin v2 UX/logic sync, copy budgets, income isolation, and UI bundle."""

from __future__ import annotations

from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from app.api.main import app
from app.core.analytics import (
    get_cashflow_summary,
    get_expense_by_category,
    get_time_series_cashflow,
    get_wallet_balances,
)
from app.core.budgets_service import get_monthly_budget_status, upsert_category_budget
from app.core.categorizer import categorize_transaction
from app.database import (
    fetch_categories_with_stats,
    fetch_transactions,
    init_db,
    insert_transactions,
    upsert_wallet,
)
from app.parsers.csv_handler import export_transactions_to_csv, parse_csv_content

REFERENCE_CSV_PATH = Path(__file__).resolve().parent.parent / "CSV_2026_12_18_09_00_15.csv"
FRONTEND_DIST_DIR = Path(__file__).resolve().parent.parent / "frontend" / "dist"


def test_wallet_initial_balance_and_transfer_logic_consistency(tmp_path: Path) -> None:
    db_path = tmp_path / "ux_wallet_logic.db"
    init_db(db_path)

    upsert_wallet("BCA", initial_balance=1000000.0, is_active=True, db_path=db_path)
    upsert_wallet("SeaBank", initial_balance=500000.0, is_active=True, db_path=db_path)

    insert_transactions(
        [
            {
                "timestamp": "2026-12-10 09:00:00",
                "type": "Income",
                "category": "Gaji",
                "amount": 2000000.0,
                "currency": "IDR",
                "memo": "Bonus",
                "wallet_raw": "BCA",
            },
            {
                "timestamp": "2026-12-10 12:00:00",
                "type": "Expense",
                "category": "Makan",
                "amount": -100000.0,
                "currency": "IDR",
                "memo": "Nasi goreng",
                "wallet_raw": "BCA",
            },
            {
                "timestamp": "2026-12-10 15:00:00",
                "type": "Transfer",
                "category": "Transfer",
                "amount": 300000.0,
                "currency": "IDR",
                "memo": "Top up tabungan",
                "wallet_raw": "BCA -> SeaBank",
            },
        ],
        source_file="manual",
        db_path=db_path,
    )

    wallets, total_combined = get_wallet_balances(db_path=db_path, active_only=True)
    by_name = {w["name"]: w["balance"] for w in wallets}
    # BCA: 1,000,000 + 2,000,000 - 100,000 - 300,000 = 2,600,000
    assert by_name["BCA"] == 2600000.0
    # SeaBank: 500,000 + 300,000 = 800,000
    assert by_name["SeaBank"] == 800000.0
    # Combined: 1,500,000 initial + 1,900,000 net = 3,400,000 (transfer cancels out)
    assert total_combined == 3400000.0

    # Transfer excluded from cashflow & time series
    txs = fetch_transactions(db_path=db_path)
    summary = get_cashflow_summary(txs)
    assert summary["total_income"] == 2000000.0
    assert summary["total_expense_abs"] == 100000.0
    assert summary["net_cashflow"] == 1900000.0
    assert summary["transfer_volume"] == 300000.0

    ts_df = get_time_series_cashflow(txs)
    assert float(ts_df["Pemasukan"].sum()) == 2000000.0
    assert float(ts_df["Pengeluaran"].sum()) == 100000.0

    # Raw dict without pre-split source_wallet/target_wallet also resolves Transfer filter properly
    raw_list = [
        {
            "timestamp": "2026-12-10 15:00:00",
            "type": "Transfer",
            "category": "Transfer",
            "amount": 300000.0,
            "wallet_raw": "BCA -> SeaBank",
        }
    ]
    assert get_cashflow_summary(raw_list, wallet_filter="SeaBank")["transfer_volume"] == 300000.0
    assert get_cashflow_summary(raw_list, wallet_filter="SeaBank")["total_income"] == 0.0
    assert get_cashflow_summary(raw_list, wallet_filter="BCA")["total_expense_abs"] == 0.0


def test_income_categories_isolated_from_expense_totals_and_csv_preserved(
    tmp_path: Path,
) -> None:
    db_path = tmp_path / "ux_income_isolation.db"
    init_db(db_path)

    original_text = REFERENCE_CSV_PATH.read_text(encoding="utf-8")
    parsed = parse_csv_content(original_text, source_name=REFERENCE_CSV_PATH.name, db_path=db_path)
    insert_transactions(parsed, source_file=REFERENCE_CSV_PATH.name, source_type="csv", db_path=db_path)

    txs = fetch_transactions(db_path=db_path)
    # CSV round-trip stays byte-identical
    assert export_transactions_to_csv(txs) == original_text

    # Neither Penjualan Ulos Mama nor Cash Advance Testing enters Expense totals
    cat_df = get_expense_by_category(txs)
    expense_cats = set(cat_df["Kategori"].tolist())
    assert "Penjualan Ulos Mama" not in expense_cats
    assert "Cash Advance Testing" not in expense_cats

    # Budgets unbudgeted_expenses excludes Income-only categories
    b_status = get_monthly_budget_status("2026-12", db_path=db_path)
    unbudgeted_cats = {u["category"] for u in b_status["unbudgeted_expenses"]}
    assert "Penjualan Ulos Mama" not in unbudgeted_cats
    assert "Cash Advance Testing" not in unbudgeted_cats

    # Category dashboard stats show 0 expense and positive income for both
    stats = {d["name"]: d for d in fetch_categories_with_stats(db_path=db_path)}
    assert stats["Penjualan Ulos Mama"]["total_expense"] == 0.0
    assert stats["Penjualan Ulos Mama"]["total_income"] > 0.0
    assert stats["Cash Advance Testing"]["total_expense"] == 0.0
    assert stats["Cash Advance Testing"]["total_income"] > 0.0

    # Rule engine only maps ulos & cash advance to those categories when Type = Income
    assert categorize_transaction("Penjualan ulos", "Income", db_path=db_path) == "Penjualan Ulos Mama"
    assert categorize_transaction("Beli ulos hadiah", "Expense", db_path=db_path) == "Others"
    assert categorize_transaction("Cash advance testing", "Income", db_path=db_path) == "Cash Advance Testing"
    assert categorize_transaction("Cash advance testing", "Expense", db_path=db_path) == "Others"


def test_copy_previous_month_budgets_api(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    db_path = tmp_path / "ux_copy_budgets.db"
    monkeypatch.setenv("LOKAFIN_DB_PATH", str(db_path))
    monkeypatch.delenv("LOKAFIN_AUTH_TOKEN", raising=False)
    init_db(db_path)

    # Seed November 2026 budgets and spend (200k spent out of 500k Makan -> 300k rollover)
    upsert_category_budget("Makan", "2026-11", 500000.0, rollover_enabled=False, db_path=db_path)
    upsert_category_budget("Kos", "2026-11", 1400000.0, rollover_enabled=False, db_path=db_path)
    insert_transactions(
        [
            {
                "timestamp": "2026-11-10 12:00:00",
                "type": "Expense",
                "category": "Makan",
                "amount": -200000.0,
                "currency": "IDR",
                "memo": "Makan Nov",
                "wallet_raw": "BCA",
            }
        ],
        source_file="manual",
        db_path=db_path,
    )

    with TestClient(app) as client:
        res = client.post(
            "/api/budgets/copy-previous",
            json={"month_key": "2026-12", "enable_rollover": True, "overwrite": False},
        )
        assert res.status_code == 200
        body = res.json()
        assert body["source_month"] == "2026-11"
        assert body["target_month"] == "2026-12"
        assert body["copied_count"] == 2
        assert body["skipped_count"] == 0

        items = {it["category"]: it for it in body["status"]["items"]}
        assert items["Makan"]["rollover_enabled"] is True
        assert items["Makan"]["rollover_amount"] == 300000.0
        assert items["Makan"]["effective_limit"] == 800000.0
        assert items["Kos"]["limit_amount"] == 1400000.0

        # Calling again without overwrite skips existing entries safely
        res2 = client.post(
            "/api/budgets/copy-previous",
            json={"month_key": "2026-12", "enable_rollover": False, "overwrite": False},
        )
        assert res2.status_code == 200
        assert res2.json()["copied_count"] == 0
        assert res2.json()["skipped_count"] == 2


def test_built_frontend_contains_ux_mobile_and_dark_mode_features(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    db_path = tmp_path / "ux_ui_smoke.db"
    monkeypatch.setenv("LOKAFIN_DB_PATH", str(db_path))
    monkeypatch.delenv("LOKAFIN_AUTH_TOKEN", raising=False)
    init_db(db_path)

    with TestClient(app) as client:
        home = client.get("/")
        assert home.status_code == 200
        assert "Money Compass" in home.text

    js_files = list((FRONTEND_DIST_DIR / "assets").glob("*.js"))
    css_files = list((FRONTEND_DIST_DIR / "assets").glob("*.css"))
    assert js_files, "Compiled JS bundle missing in frontend/dist/assets"
    assert css_files, "Compiled CSS bundle missing in frontend/dist/assets"

    js_bundle = "\n".join(p.read_text(encoding="utf-8") for p in js_files)
    css_bundle = "\n".join(p.read_text(encoding="utf-8") for p in css_files)

    for marker in (
        "lokafin_theme",
        "lokafin_draft_dashboard_manual",
        "lokafin_draft_staging_session",
        "lokafin_draft_budgets_form",
        "lokafin_last_wallet",
        "Pilih Semua Non-Duplikat",
        "Salin Anggaran Bulan Lalu",
        "Foto Struk",
        "w-[5.5rem]",
        "sticky top-0 z-20",
    ):
        assert marker in js_bundle, f"Expected UI marker missing from JS bundle: {marker}"

    assert ".dark" in css_bundle
    assert "scrollbar-gutter" in css_bundle
