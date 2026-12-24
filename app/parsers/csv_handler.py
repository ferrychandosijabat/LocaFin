"""Bidirectional CSV importer and exporter with 100% reference schema fidelity."""

from __future__ import annotations

import csv
import io
from datetime import datetime
from pathlib import Path
from typing import Any

from app.core.categorizer import categorize_transaction
from app.database import (
    DEFAULT_DB_PATH,
    VALID_TYPES,
    compute_fingerprint,
    normalize_amount,
    parse_wallet_field,
)

EXPECTED_HEADER = ["Date", "Type", "Category", "Amount", "Currency", "Memo", "Wallet"]


def parse_csv_datetime(value: str) -> str:
    """Parse 'MM/DD/YYYY, H:MM AM/PM' (or ISO fallback) into 'YYYY-MM-DD HH:MM:SS'."""
    text = (value or "").strip()
    if not text:
        raise ValueError("Empty Date field in CSV row.")

    formats = (
        "%m/%d/%Y, %I:%M %p",
        "%m/%d/%Y %I:%M %p",
        "%m/%d/%Y, %I:%M:%S %p",
        "%Y-%m-%d %H:%M:%S",
        "%Y-%m-%d %H:%M",
        "%Y-%m-%d",
        "%d/%m/%Y %H:%M",
        "%d/%m/%Y, %H:%M",
    )
    for fmt in formats:
        try:
            dt = datetime.strptime(text, fmt)
            return dt.strftime("%Y-%m-%d %H:%M:%S")
        except ValueError:
            continue

    raise ValueError(f"Unsupported CSV Date format: {value!r}")


def format_csv_datetime(iso_str: str) -> str:
    """Format ISO 'YYYY-MM-DD HH:MM:SS' strictly as 'MM/DD/YYYY, H:MM AM/PM' (no leading zero hour)."""
    dt = datetime.strptime(str(iso_str).strip()[:19], "%Y-%m-%d %H:%M:%S")
    hour_12 = dt.hour % 12 or 12
    ampm = "AM" if dt.hour < 12 else "PM"
    return f"{dt.month:02d}/{dt.day:02d}/{dt.year}, {hour_12}:{dt.minute:02d} {ampm}"


def _decode_csv_bytes(content: bytes | str) -> str:
    if isinstance(content, str):
        return content.lstrip("\ufeff")
    for enc in ("utf-8-sig", "utf-8", "latin-1"):
        try:
            return content.decode(enc)
        except UnicodeDecodeError:
            continue
    raise ValueError("Unable to decode CSV file encoding.")


def _parse_numeric_amount(raw: str) -> float:
    text = (raw or "").strip().replace(" ", "")
    if not text:
        raise ValueError("Empty Amount field.")
    try:
        return float(text)
    except ValueError:
        # Handle localized formats gracefully if encountered
        if "," in text and "." in text:
            if text.rfind(",") > text.rfind("."):
                text = text.replace(".", "").replace(",", ".")
            else:
                text = text.replace(",", "")
        elif "," in text:
            text = text.replace(",", ".")
        return float(text)


def parse_csv_content(
    content: bytes | str,
    source_name: str = "csv_import",
    db_path: Path | str | None = None,
) -> list[dict[str, Any]]:
    """Parse reference-compatible CSV bytes/text into normalized staging transaction dicts."""
    text = _decode_csv_bytes(content)
    reader = csv.reader(io.StringIO(text, newline=""))
    rows_raw = [row for row in reader if any(cell.strip() for cell in row)]
    if not rows_raw:
        raise ValueError("CSV file is empty.")

    header = [col.strip() for col in rows_raw[0]]
    if header != EXPECTED_HEADER:
        raise ValueError(
            f"CSV header mismatch. Expected {EXPECTED_HEADER}, got {header}."
        )

    resolved_db = db_path or DEFAULT_DB_PATH
    parsed: list[dict[str, Any]] = []

    for line_no, raw_row in enumerate(rows_raw[1:], start=2):
        row = list(raw_row)
        # Resilience: handle unquoted Date containing a comma ("12/18/2026, 8:05 PM")
        if len(row) == 8 and row[2].strip() in VALID_TYPES:
            row = [f"{row[0].strip()}, {row[1].strip()}"] + row[2:]

        if len(row) != 7:
            raise ValueError(
                f"CSV line {line_no}: expected 7 columns, got {len(row)} ({row!r})."
            )

        date_raw, type_raw, cat_raw, amount_raw, curr_raw, memo_raw, wallet_raw = row
        tx_type = type_raw.strip()
        if tx_type not in VALID_TYPES:
            raise ValueError(
                f"CSV line {line_no}: invalid Type {tx_type!r}. Must be one of {VALID_TYPES}."
            )

        ts_iso = parse_csv_datetime(date_raw)
        amount_val = normalize_amount(tx_type, _parse_numeric_amount(amount_raw))
        wallet_norm, src_wallet, dst_wallet = parse_wallet_field(tx_type, wallet_raw)
        currency = curr_raw.strip() or "IDR"
        memo = "" if memo_raw is None else str(memo_raw)

        # Preserve existing non-empty CSV category for 100% round-trip fidelity
        category = cat_raw.strip()
        if not category:
            if tx_type == "Transfer":
                category = "Transfer"
            else:
                category = categorize_transaction(memo, tx_type, db_path=resolved_db)

        fp = compute_fingerprint(ts_iso, amount_val, wallet_norm, memo)
        parsed.append(
            {
                "timestamp": ts_iso,
                "date_display": format_csv_datetime(ts_iso),
                "type": tx_type,
                "category": category,
                "amount": amount_val,
                "currency": currency,
                "memo": memo,
                "wallet_raw": wallet_norm,
                "source_wallet": src_wallet,
                "target_wallet": dst_wallet,
                "source_file": source_name,
                "fingerprint": fp,
            }
        )

    return parsed


def export_transactions_to_csv(transactions: list[dict[str, Any]]) -> str:
    """Export transactions into exact reference CSV format (QUOTE_ALL, LF, .2f)."""
    ordered = sorted(
        transactions,
        key=lambda tx: (-datetime.strptime(str(tx["timestamp"])[:19], "%Y-%m-%d %H:%M:%S").timestamp(), int(tx.get("id") or 0)),
    )

    buf = io.StringIO(newline="")
    writer = csv.writer(buf, quoting=csv.QUOTE_ALL, lineterminator="\n")
    writer.writerow(EXPECTED_HEADER)

    for tx in ordered:
        tx_type = str(tx["type"]).strip()
        amt = normalize_amount(tx_type, float(tx["amount"]))
        memo = "" if tx.get("memo") is None else str(tx.get("memo"))
        writer.writerow(
            [
                format_csv_datetime(str(tx["timestamp"])),
                tx_type,
                str(tx["category"]),
                f"{amt:.2f}",
                str(tx.get("currency") or "IDR"),
                memo,
                str(tx["wallet_raw"]),
            ]
        )

    return buf.getvalue()


def generate_export_filename(now: datetime | None = None) -> str:
    """Generate export filename following pattern CSV_YYYY_MM_DD_HH_MM_SS.csv."""
    dt = now or datetime.now()
    return f"CSV_{dt.strftime('%Y_%m_%d_%H_%M_%S')}.csv"
