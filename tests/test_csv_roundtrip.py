"""Round-trip fidelity, wallet balance, and duplicate detection tests against reference CSV."""

from __future__ import annotations

import csv
import io
from pathlib import Path

from app.core.analytics import get_cashflow_summary, get_wallet_balances
from app.core.deduplicator import STATUS_EXACT_DB, STATUS_NEW, annotate_staging_rows
from app.database import fetch_transactions, init_db, insert_transactions
from app.parsers.csv_handler import (
    EXPECTED_HEADER,
    export_transactions_to_csv,
    format_csv_datetime,
    generate_export_filename,
    parse_csv_content,
)

REFERENCE_CSV_PATH = Path(__file__).resolve().parent.parent / "CSV_2026_12_18_09_00_15.csv"


def test_import_reference_csv_counts_and_balances(tmp_path: Path) -> None:
    db_path = tmp_path / "lokafin_test.db"
    init_db(db_path)

    raw_bytes = REFERENCE_CSV_PATH.read_bytes()
    parsed = parse_csv_content(raw_bytes, source_name=REFERENCE_CSV_PATH.name, db_path=db_path)
    assert len(parsed) == 90

    staged = annotate_staging_rows(parsed, db_path=db_path)
    assert all(row["dup_status"] == STATUS_NEW and row["approved"] for row in staged)

    inserted, skipped = insert_transactions(
        staged, source_file=REFERENCE_CSV_PATH.name, source_type="csv", db_path=db_path
    )
    assert inserted == 90
    assert skipped == 0

    all_tx = fetch_transactions(db_path=db_path)
    assert len(all_tx) == 90
    assert sum(1 for t in all_tx if t["type"] == "Expense") == 64
    assert sum(1 for t in all_tx if t["type"] == "Income") == 22
    assert sum(1 for t in all_tx if t["type"] == "Transfer") == 4

    summary = get_cashflow_summary(all_tx)
    assert summary["total_income"] == 1756208.00
    assert summary["total_expense_abs"] == 7292023.00
    assert summary["net_cashflow"] == -5535815.00
    assert summary["transfer_volume"] == 1700000.00

    wallet_rows, total_combined = get_wallet_balances(db_path=db_path, active_only=True)
    by_name = {w["name"]: w["balance"] for w in wallet_rows}
    assert by_name["BCA"] == -2417980.00
    assert by_name["Cash"] == 490000.00
    assert by_name["GoPay"] == -2309043.00
    assert by_name["Penjualan Ulos Mama"] == -882500.00
    assert by_name["SeaBank"] == -1065096.00
    assert by_name["Uang Testing"] == 648804.00
    assert total_combined == -5535815.00


def test_csv_roundtrip_byte_identical_and_duplicate_guard(tmp_path: Path) -> None:
    db_path = tmp_path / "lokafin_roundtrip.db"
    init_db(db_path)

    original_text = REFERENCE_CSV_PATH.read_text(encoding="utf-8")
    parsed = parse_csv_content(original_text, source_name=REFERENCE_CSV_PATH.name, db_path=db_path)
    insert_transactions(parsed, source_file=REFERENCE_CSV_PATH.name, source_type="csv", db_path=db_path)

    stored = fetch_transactions(db_path=db_path)
    exported_text = export_transactions_to_csv(stored)

    # Byte-for-byte round-trip fidelity
    assert exported_text == original_text

    # Schema & formatting checks
    reader = list(csv.reader(io.StringIO(exported_text)))
    assert reader[0] == EXPECTED_HEADER
    assert len(reader) == 91
    assert format_csv_datetime("2026-12-18 20:05:00") == "12/18/2026, 8:05 PM"
    assert format_csv_datetime("2026-12-18 00:00:00") == "12/18/2026, 12:00 AM"
    assert generate_export_filename().startswith("CSV_")
    assert generate_export_filename().endswith(".csv")

    # Re-importing same file detects all 90 as exact duplicates and inserts 0
    re_staged = annotate_staging_rows(parsed, db_path=db_path)
    assert all(r["dup_status"] == STATUS_EXACT_DB and not r["approved"] for r in re_staged)

    inserted2, skipped2 = insert_transactions(
        parsed, source_file=REFERENCE_CSV_PATH.name, source_type="csv", db_path=db_path
    )
    assert inserted2 == 0
    assert skipped2 == 90
