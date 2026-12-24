"""Unit tests for rule-based categorization, fuzzy history matching, and +-1 day deduplication."""

from __future__ import annotations

from pathlib import Path

import pytest

from app.core.categorizer import categorize_transaction
from app.core.deduplicator import STATUS_POTENTIAL_DUP, annotate_staging_rows
from app.database import init_db, insert_transactions


@pytest.mark.parametrize(
    ("memo", "tx_type", "expected"),
    [
        ("pangsit(2)+mi goreng+pangsit jumbo", "Expense", "Makan"),
        ("Tianlala Da Hong Pao", "Expense", "Makan"),
        ("Grab Car Rawa Buaya", "Expense", "Transportasi"),
        ("Savings Interest SeaBank", "Income", "Savings Interest"),
        ("Admin Bank BCA", "Expense", "Admin Bank BCA"),
        ("Im3 Platinum", "Expense", "Pulsa/Kuota"),
        ("Token Listrik PLN", "Expense", "Listrik"),
        ("IndiHome", "Expense", "IndiHome"),
        ("Laundry Kilat", "Expense", "Laundry"),
        ("Obat Halodoc", "Expense", "Obat"),
        ("YT Premium", "Expense", "YouTube Premium"),
        ("Kos Bulanan", "Expense", "Kos"),
        ("Pengembalian uang testing BHI", "Income", "Cash Advance Testing"),
        ("Penjualan ulos", "Income", "Penjualan Ulos Mama"),
        ("", "Transfer", "Transfer"),
        ("Acara Pernikahan Teman", "Expense", "Others"),
    ],
)
def test_seed_category_rules(
    tmp_path: Path, memo: str, tx_type: str, expected: str
) -> None:
    db_path = tmp_path / "cat_test.db"
    init_db(db_path)
    assert categorize_transaction(memo, tx_type, db_path=db_path) == expected


def test_fuzzy_history_categorization(tmp_path: Path) -> None:
    db_path = tmp_path / "fuzzy_test.db"
    init_db(db_path)

    # Confirm a merchant not in seed rules
    insert_transactions(
        [
            {
                "timestamp": "2026-12-10 11:25:00",
                "type": "Expense",
                "category": "Makan",
                "amount": -68000.0,
                "currency": "IDR",
                "memo": "Burger Bangor Kemanggisan",
                "wallet_raw": "BCA",
            }
        ],
        source_file="manual",
        db_path=db_path,
    )

    assert categorize_transaction("Burger Bangor", "Expense", db_path=db_path) == "Makan"


def test_potential_duplicate_within_one_day(tmp_path: Path) -> None:
    db_path = tmp_path / "dup_test.db"
    init_db(db_path)

    insert_transactions(
        [
            {
                "timestamp": "2026-12-18 10:00:00",
                "type": "Expense",
                "category": "Makan",
                "amount": -22000.0,
                "currency": "IDR",
                "memo": "Tianlala",
                "wallet_raw": "SeaBank",
            }
        ],
        source_file="csv",
        db_path=db_path,
    )

    # 10 hours later, identical amount & wallet, slightly different OCR memo
    staged = annotate_staging_rows(
        [
            {
                "timestamp": "2026-12-18 20:05:00",
                "type": "Expense",
                "category": "Makan",
                "amount": -22000.0,
                "currency": "IDR",
                "memo": "Tianlala Da Hong Pao",
                "wallet_raw": "SeaBank",
            }
        ],
        db_path=db_path,
    )
    assert len(staged) == 1
    assert staged[0]["dup_status"] == STATUS_POTENTIAL_DUP
    assert staged[0]["is_duplicate"] is True
