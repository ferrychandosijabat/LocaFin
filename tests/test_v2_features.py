"""Unit tests for LokaFin v2 core features: WAL migration, budgets, recurring bills, and debts."""

from __future__ import annotations

from datetime import date
from pathlib import Path

import pytest

from app.core.analytics import get_wallet_balances
from app.core.bills_service import (
    advance_due_date,
    create_recurring_bill,
    get_upcoming_bills,
    pay_recurring_bill,
)
from app.core.budgets_service import (
    get_monthly_budget_status,
    upsert_category_budget,
)
from app.core.debts_service import (
    create_debt,
    get_debts_summary,
    list_debts,
    record_debt_payment,
)
from app.database import (
    fetch_transactions,
    get_connection,
    get_sqlite_pragmas,
    init_db,
    insert_transactions,
)
from app.parsers.csv_handler import parse_csv_content

REFERENCE_CSV_PATH = Path(__file__).resolve().parent.parent / "CSV_2026_12_18_09_00_15.csv"


def test_incremental_migration_preserves_v1_data_and_enables_wal(tmp_path: Path) -> None:
    db_path = tmp_path / "migration_v2.db"
    init_db(db_path)

    parsed = parse_csv_content(
        REFERENCE_CSV_PATH.read_bytes(), source_name=REFERENCE_CSV_PATH.name, db_path=db_path
    )
    inserted, _ = insert_transactions(
        parsed, source_file=REFERENCE_CSV_PATH.name, source_type="csv", db_path=db_path
    )
    assert inserted == 90

    # Re-run init_db (non-destructive incremental migration check)
    init_db(db_path)
    assert len(fetch_transactions(db_path=db_path)) == 90

    pragmas = get_sqlite_pragmas(db_path)
    assert pragmas["journal_mode"] == "wal"
    assert pragmas["busy_timeout"] == 5000
    assert pragmas["foreign_keys"] is True

    with get_connection(db_path) as conn:
        tables = {
            r[0]
            for r in conn.execute(
                "SELECT name FROM sqlite_master WHERE type='table'"
            ).fetchall()
        }
    assert {"category_budgets", "recurring_bills", "debts", "debt_payments"} <= tables


def test_budget_thresholds_rollover_and_transfer_exclusion(tmp_path: Path) -> None:
    db_path = tmp_path / "budgets_v2.db"
    init_db(db_path)

    # Import all 90 reference rows for Dec 2026 (includes 4 Transfers totaling 1,700,000.00)
    parsed = parse_csv_content(
        REFERENCE_CSV_PATH.read_bytes(), source_name=REFERENCE_CSV_PATH.name, db_path=db_path
    )
    insert_transactions(parsed, source_file=REFERENCE_CSV_PATH.name, source_type="csv", db_path=db_path)

    # Also seed Nov 2026 Makan spend (300,000) under a 500,000 Nov budget -> 200,000 rollover
    insert_transactions(
        [
            {
                "timestamp": "2026-11-15 12:00:00",
                "type": "Expense",
                "category": "Makan",
                "amount": -300000.0,
                "currency": "IDR",
                "memo": "Makan Nov",
                "wallet_raw": "BCA",
            }
        ],
        source_file="nov_seed",
        db_path=db_path,
    )
    upsert_category_budget("Makan", "2026-11", 500000.0, rollover_enabled=False, db_path=db_path)

    # Dec 2026 Makan actual spend in reference CSV: compute from DB
    dec_makan_spent = sum(
        abs(t["amount"])
        for t in fetch_transactions(
            start_dt="2026-12-01 00:00:00",
            end_dt="2026-12-31 23:59:59",
            category="Makan",
            db_path=db_path,
        )
        if t["type"] == "Expense"
    )
    # Set Dec Makan base limit to 1,000,000 + 200,000 rollover = 1,200,000 effective (1,101,789 / 1,200,000 = 91.8% -> NEAR LIMIT)
    upsert_category_budget("Makan", "2026-12", 1000000.0, rollover_enabled=True, db_path=db_path)
    # Set Belanja (actual 256,499) limit 250,000 -> OVER BUDGET (>= 100%)
    upsert_category_budget("Belanja", "2026-12", 250000.0, rollover_enabled=False, db_path=db_path)
    # Set Transportasi (actual 197,600) limit 240,000 -> NEAR LIMIT (82.3%)
    upsert_category_budget("Transportasi", "2026-12", 240000.0, rollover_enabled=False, db_path=db_path)
    # Set Laundry (actual 125,000) limit 250,000 -> SAFE (50.0%)
    upsert_category_budget("Laundry", "2026-12", 250000.0, rollover_enabled=False, db_path=db_path)
    # Set Kos (actual 1,400,000) limit exact 1,400,000 -> pas 100% is NEAR LIMIT, NOT OVER BUDGET
    upsert_category_budget("Kos", "2026-12", 1400000.0, rollover_enabled=False, db_path=db_path)
    # Set Transfer category budget just to verify Transfer rows are excluded (0 spent)
    upsert_category_budget("Transfer", "2026-12", 100000.0, rollover_enabled=False, db_path=db_path)

    status = get_monthly_budget_status("2026-12", db_path=db_path)
    by_cat = {it["category"]: it for it in status["items"]}

    assert by_cat["Makan"]["rollover_amount"] == 200000.0
    assert by_cat["Makan"]["effective_limit"] == 1200000.0
    assert by_cat["Makan"]["spent_amount"] == round(dec_makan_spent, 2)
    assert by_cat["Makan"]["status"] == "NEAR LIMIT"

    assert by_cat["Belanja"]["status"] == "OVER BUDGET"
    assert by_cat["Transportasi"]["status"] == "NEAR LIMIT"
    assert by_cat["Laundry"]["status"] == "SAFE"
    assert by_cat["Kos"]["utilization_pct"] == 100.0
    assert by_cat["Kos"]["remaining_amount"] == 0.0
    assert by_cat["Kos"]["status"] == "NEAR LIMIT"
    assert by_cat["Transfer"]["spent_amount"] == 0.0
    assert by_cat["Transfer"]["status"] == "SAFE"

    # Strictly exceeding budget (1,400,001 > 1,400,000) becomes OVER BUDGET
    insert_transactions(
        [
            {
                "timestamp": "2026-12-19 10:00:00",
                "type": "Expense",
                "category": "Kos",
                "amount": -1.0,
                "currency": "IDR",
                "memo": "Kelebihan Rp 1",
                "wallet_raw": "BCA",
            }
        ],
        source_file="over_test",
        db_path=db_path,
    )
    status_over = get_monthly_budget_status("2026-12", db_path=db_path)
    kos_over = next(it for it in status_over["items"] if it["category"] == "Kos")
    assert kos_over["status"] == "OVER BUDGET"


def test_recurring_bills_upcoming_and_one_tap_pay(tmp_path: Path) -> None:
    db_path = tmp_path / "bills_v2.db"
    init_db(db_path)

    assert advance_due_date(date(2026, 1, 31), "MONTHLY", 31) == date(2026, 2, 28)

    bill_due = create_recurring_bill(
        title="IndiHome",
        category="IndiHome",
        wallet="GoPay",
        amount=247365.0,
        frequency="MONTHLY",
        due_day=20,
        next_due_date="2026-12-20",
        auto_remind_days=3,
        db_path=db_path,
    )
    create_recurring_bill(
        title="YouTube Premium",
        category="YouTube Premium",
        wallet="GoPay",
        amount=154290.0,
        frequency="MONTHLY",
        due_day=28,
        next_due_date="2026-12-28",
        auto_remind_days=3,
        db_path=db_path,
    )

    upcoming = get_upcoming_bills(reference_date=date(2026, 12, 18), db_path=db_path)
    assert len(upcoming) == 1
    assert upcoming[0]["title"] == "IndiHome"
    assert upcoming[0]["due_status"] == "UPCOMING"

    paid = pay_recurring_bill(
        bill_due["id"], paid_at="2026-12-18 21:00:00", db_path=db_path
    )
    assert paid["bill"]["next_due_date"] == "2027-01-20"
    assert paid["transaction_id"] > 0

    txs = fetch_transactions(db_path=db_path)
    assert len(txs) == 1
    assert txs[0]["type"] == "Expense"
    assert txs[0]["amount"] == -247365.0

    wallets, _ = get_wallet_balances(db_path=db_path)
    gopay = next(w for w in wallets if w["name"] == "GoPay")
    assert gopay["balance"] == -247365.0


def test_debt_and_receivable_payments_with_transaction_linking(tmp_path: Path) -> None:
    db_path = tmp_path / "debts_v2.db"
    init_db(db_path)

    debt = create_debt(
        title="Cicilan Laptop",
        debt_type="DEBT_OWED",
        principal_amount=1000000.0,
        counterparty="Toko ABC",
        due_date="2027-02-01",
        db_path=db_path,
    )
    recv = create_debt(
        title="Talangan Uang Testing",
        debt_type="RECEIVABLE",
        principal_amount=500000.0,
        counterparty="Kantor",
        db_path=db_path,
    )

    # 1. Partial payment WITHOUT linking to transactions
    res1 = record_debt_payment(
        debt["id"],
        amount=400000.0,
        wallet="BCA",
        paid_at="2026-12-10 10:00:00",
        note="Cicilan 1",
        link_to_transactions=False,
        db_path=db_path,
    )
    assert res1["transaction_id"] is None
    assert res1["debt"]["remaining_amount"] == 600000.0
    assert res1["debt"]["status"] == "PARTIAL"
    assert len(fetch_transactions(db_path=db_path)) == 0

    # 2. Final payment WITH link_to_transactions=True -> exactly 1 Expense, no double counting
    res2 = record_debt_payment(
        debt["id"],
        amount=600000.0,
        wallet="BCA",
        paid_at="2026-12-18 11:00:00",
        note="Pelunasan",
        link_to_transactions=True,
        db_path=db_path,
    )
    assert res2["transaction_id"] is not None
    assert res2["debt"]["remaining_amount"] == 0.0
    assert res2["debt"]["status"] == "PAID"

    # 3. Receivable payment WITH link_to_transactions=True -> creates 1 Income
    res3 = record_debt_payment(
        recv["id"],
        amount=500000.0,
        wallet="Uang Testing",
        paid_at="2026-12-18 12:00:00",
        note="Reimburse cair",
        link_to_transactions=True,
        db_path=db_path,
    )
    assert res3["transaction_id"] is not None
    assert res3["debt"]["status"] == "PAID"

    # Overpayment must raise ValueError
    with pytest.raises(ValueError):
        record_debt_payment(recv["id"], amount=1000.0, wallet="BCA", db_path=db_path)

    txs = fetch_transactions(db_path=db_path)
    assert len(txs) == 2
    wallets, _ = get_wallet_balances(db_path=db_path)
    by_w = {w["name"]: w["balance"] for w in wallets}
    assert by_w["BCA"] == -600000.0
    assert by_w["Uang Testing"] == 500000.0

    summary = get_debts_summary(db_path=db_path)
    assert summary["total_debt_owed_remaining"] == 0.0
    assert summary["total_receivable_remaining"] == 0.0
    assert summary["paid_count"] == 2
    assert len(list_debts(db_path=db_path)) == 2
