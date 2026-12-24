"""Batch 1 delta tests for LocaFin v2.2: multi-account, Transfer Fee, Carry over, Ignore future, Goals, Subcategories, Wallet Archive/Exclude, Fix Spending & Future recurring."""

from __future__ import annotations

from datetime import date, timedelta
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from app.api.main import app
from app.core.analytics import get_monthly_overview, get_wallet_balances
from app.core.bills_service import create_recurring_bill, generate_future_bill_occurrences
from app.core.budgets_service import get_monthly_budget_status, upsert_category_budget
from app.core.debts_service import create_debt, get_debts_summary, record_debt_payment
from app.core.goals_service import contribute_to_goal, create_goal, list_goals
from app.database import (
    create_account,
    create_subcategory,
    delete_account,
    delete_subcategory,
    fetch_accounts,
    fetch_subcategories,
    fetch_transactions,
    init_db,
    insert_transactions,
    reorder_categories,
    reorder_wallets,
    update_preferences,
    upsert_category,
    upsert_wallet,
)


def _setup_db(tmp_path: Path, monkeypatch: pytest.MonkeyPatch, name: str) -> Path:
    db_path = tmp_path / name
    monkeypatch.setenv("LOKAFIN_DB_PATH", str(db_path))
    monkeypatch.delenv("LOKAFIN_AUTH_TOKEN", raising=False)
    init_db(db_path)
    return db_path


def test_multi_account_crud_and_wallet_scope(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    db_path = _setup_db(tmp_path, monkeypatch, "multi_acc.db")
    accs = fetch_accounts(db_path)
    assert len(accs) == 1
    assert accs[0]["name"] == "Ferry"
    assert accs[0]["is_default"] is True

    biz = create_account("Bisnis", db_path=db_path)
    upsert_wallet("Kas Toko", initial_balance=500000.0, account_id=biz["id"], db_path=db_path)
    upsert_wallet("BCA", initial_balance=1000000.0, account_id=1, db_path=db_path)

    _, ferry_total = get_wallet_balances(account_id=1, db_path=db_path)
    _, biz_total = get_wallet_balances(account_id=biz["id"], db_path=db_path)
    assert ferry_total == 1000000.0
    assert biz_total == 500000.0

    # Deleting Bisnis reassigns Kas Toko safely to Ferry
    assert delete_account(biz["id"], db_path=db_path) is True
    _, ferry_after = get_wallet_balances(account_id=1, db_path=db_path)
    assert ferry_after == 1500000.0


def test_transfer_with_fee_and_idempotency(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    db_path = _setup_db(tmp_path, monkeypatch, "tx_fee.db")
    upsert_wallet("BCA", initial_balance=1000000.0, db_path=db_path)
    upsert_wallet("SeaBank", initial_balance=200000.0, db_path=db_path)

    with TestClient(app) as client:
        headers = {"Idempotency-Key": "tf-fee-001"}
        payload = {
            "timestamp": "12/20/2026, 10:00 AM",
            "type": "Transfer",
            "category": "Transfer",
            "amount": 300000.0,
            "currency": "IDR",
            "memo": "Top up SeaBank",
            "wallet_raw": "BCA -> SeaBank",
            "fee_amount": 2500.0,
            "fee_category": "Admin Bank BCA",
        }
        r1 = client.post("/api/transactions", json=payload, headers=headers)
        assert r1.status_code == 200
        assert r1.json()["inserted"] == 2
        assert r1.json()["fee_recorded"] is True

        # Retry with same Idempotency-Key must not duplicate either leg
        r2 = client.post("/api/transactions", json=payload, headers=headers)
        assert r2.status_code == 200
        assert r2.json()["inserted"] == 0
        assert r2.json()["idempotent_replay"] is True

        # Self-transfer still rejected
        bad = client.post(
            "/api/transactions",
            json={**payload, "wallet_raw": "BCA -> BCA"},
        )
        assert bad.status_code == 400

    wallets, total = get_wallet_balances(db_path=db_path)
    wmap = {w["name"]: w["balance"] for w in wallets}
    assert wmap["BCA"] == 697500.0  # 1,000,000 - 300,000 - 2,500
    assert wmap["SeaBank"] == 500000.0  # 200,000 + 300,000
    assert total == 1197500.0

    overview = get_monthly_overview("2026-12", reference_date=date(2026, 12, 25), db_path=db_path)
    assert overview["income"] == 0.0
    assert overview["expense"] == 2500.0


def test_wallet_exclude_archive_and_reorder(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    db_path = _setup_db(tmp_path, monkeypatch, "wallet_rules.db")
    upsert_wallet("BCA", initial_balance=1000000.0, db_path=db_path)
    upsert_wallet("Kartu Kredit", initial_balance=-200000.0, exclude_from_balance=True, db_path=db_path)
    upsert_wallet("Dompet Lama", initial_balance=50000.0, is_archived=True, db_path=db_path)

    active_rows, combined = get_wallet_balances(active_only=True, db_path=db_path)
    assert combined == 1000000.0
    assert all(w["name"] != "Dompet Lama" for w in active_rows)

    all_rows, _ = get_wallet_balances(active_only=False, include_archived=True, db_path=db_path)
    cc_id = next(w["id"] for w in all_rows if w["name"] == "Kartu Kredit")
    bca_id = next(w["id"] for w in all_rows if w["name"] == "BCA")
    reorder_wallets([cc_id, bca_id], db_path=db_path)
    reordered, _ = get_wallet_balances(active_only=False, include_archived=True, db_path=db_path)
    assert reordered[0]["name"] == "Kartu Kredit"


def test_categories_type_reorder_and_subcategories(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    db_path = _setup_db(tmp_path, monkeypatch, "cats_sub.db")
    c_inc = upsert_category("Freelance", cat_type="INCOME", db_path=db_path)
    assert c_inc["type"] == "INCOME"
    upsert_category("Makan", cat_type="EXPENSE", db_path=db_path)
    sub = create_subcategory("Makan", "Kopi Pagi", db_path=db_path)
    assert sub["name"] == "Kopi Pagi"
    assert len(fetch_subcategories("Makan", db_path=db_path)) == 1
    reorder_categories(["Freelance", "Makan"], db_path=db_path)
    assert delete_subcategory(sub["id"], db_path=db_path) is True
    assert fetch_subcategories("Makan", db_path=db_path) == []


def test_carry_over_and_ignore_future_balance(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    db_path = _setup_db(tmp_path, monkeypatch, "balance_prefs.db")
    upsert_wallet("BCA", initial_balance=0.0, db_path=db_path)
    insert_transactions(
        [
            {
                "timestamp": "2026-11-10 12:00:00",
                "type": "Income",
                "category": "Gaji",
                "amount": 1000000.0,
                "wallet_raw": "BCA",
                "memo": "Nov income",
            },
            {
                "timestamp": "2026-11-20 12:00:00",
                "type": "Expense",
                "category": "Makan",
                "amount": -400000.0,
                "wallet_raw": "BCA",
                "memo": "Nov spend",
            },
            {
                "timestamp": "2026-12-05 12:00:00",
                "type": "Expense",
                "category": "Kos",
                "amount": -100000.0,
                "wallet_raw": "BCA",
                "memo": "Dec spend",
            },
            {
                "timestamp": "2026-12-30 12:00:00",
                "type": "Expense",
                "category": "Belanja",
                "amount": -250000.0,
                "wallet_raw": "BCA",
                "memo": "Future spend",
            },
        ],
        db_path=db_path,
    )

    update_preferences({"carry_over": False, "ignore_future_balance": False}, db_path=db_path)
    ov_off = get_monthly_overview("2026-12", reference_date=date(2026, 12, 25), db_path=db_path)
    assert ov_off["opening_balance"] == 600000.0
    assert ov_off["ending_balance"] == 250000.0
    assert ov_off["carry_over_amount"] == 0.0

    update_preferences({"carry_over": True, "ignore_future_balance": True}, db_path=db_path)
    ov_on = get_monthly_overview("2026-12", reference_date=date(2026, 12, 25), db_path=db_path)
    assert ov_on["carry_over_amount"] == 600000.0
    assert ov_on["ending_balance"] == 500000.0  # Ignores 2026-12-30 expense
    assert ov_on["total_with_carry_over"] == 250000.0  # 600,000 + (0 - 350,000)

    _, bal_now = get_wallet_balances(
        active_only=True, reference_time="2026-12-25 23:59:59", db_path=db_path
    )
    assert bal_now == 500000.0


def test_fix_spending_vs_variable_budget(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    db_path = _setup_db(tmp_path, monkeypatch, "fix_vs_var.db")
    upsert_category_budget(
        "Makan", "2026-12", 1000000.0, name="Makan Bulanan", is_fix_spending=False, db_path=db_path
    )
    upsert_category_budget(
        "Kos", "2026-12", 1400000.0, name="Sewa Kos", day_of_month=1, is_fix_spending=True, db_path=db_path
    )
    insert_transactions(
        [
            {
                "timestamp": "2026-12-01 09:00:00",
                "type": "Expense",
                "category": "Kos",
                "amount": -1400000.0,
                "wallet_raw": "BCA",
                "memo": "Bayar Kos",
            }
        ],
        db_path=db_path,
    )
    st = get_monthly_budget_status("2026-12", db_path=db_path)
    assert st["variable_limit"] == 1000000.0
    assert st["fix_spending_limit"] == 1400000.0
    assert st["fix_spending_spent"] == 1400000.0
    kos = next(it for it in st["fix_spending_items"] if it["category"] == "Kos")
    assert kos["status"] == "NEAR LIMIT"  # Exact 100% is NEAR LIMIT


def test_goals_lifecycle_and_auto_achieved(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    db_path = _setup_db(tmp_path, monkeypatch, "goals.db")
    g = create_goal(
        name="Dana Darurat",
        target_amount=1000000.0,
        current_amount=250000.0,
        target_date="2027-06-30",
        color="#2563EB",
        db_path=db_path,
    )
    assert g["status"] == "ONGOING"
    assert g["remaining_amount"] == 750000.0
    assert g["progress_pct"] == 25.0

    g2 = contribute_to_goal(g["id"], 750000.0, db_path=db_path)
    assert g2 is not None
    assert g2["status"] == "ACHIEVED"
    assert g2["remaining_amount"] == 0.0
    assert g2["progress_pct"] == 100.0
    assert len(list_goals(status="ACHIEVED", db_path=db_path)) == 1


def test_debt_dont_use_wallet_and_future_recurring_preview(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    db_path = _setup_db(tmp_path, monkeypatch, "debt_future.db")
    d = create_debt(
        title="ShopeePayLater HP",
        debt_type="DEBT_OWED",
        principal_amount=600000.0,
        counterparty="Shopee",
        color="#EA580C",
        donot_use_wallet=True,
        db_path=db_path,
    )
    record_debt_payment(
        debt_id=d["id"],
        amount=200000.0,
        wallet="",
        link_to_transactions=True,  # Must be forced False when donot_use_wallet=True
        db_path=db_path,
    )
    assert fetch_transactions(db_path=db_path) == []
    summary = get_debts_summary(db_path=db_path)
    assert summary["not_yet_paid_owed"] == 400000.0
    assert summary["paid_owed"] == 200000.0
    assert "Shopee" in summary["contacts"]

    ref = date(2026, 12, 10)
    create_recurring_bill(
        title="Internet IndiHome",
        category="IndiHome",
        wallet="BCA",
        amount=300000.0,
        frequency="WEEKLY",
        due_day=15,
        next_due_date=(ref + timedelta(days=5)).isoformat(),
        future_preview_enabled=True,
        db_path=db_path,
    )
    preview = generate_future_bill_occurrences(
        start_date=date(2026, 12, 1),
        end_date=date(2026, 12, 31),
        reference_date=ref,
        db_path=db_path,
    )
    assert len(preview) >= 2
    assert all(p["is_virtual_preview"] is True for p in preview)
    assert fetch_transactions(db_path=db_path) == []  # Never creates real transactions
