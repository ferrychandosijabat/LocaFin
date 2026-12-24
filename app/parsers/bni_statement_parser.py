"""Modular BNI and generic Indonesian bank e-statement parser."""

from __future__ import annotations

import re
from typing import Any

from app.parsers.receipt_regex import extract_datetime_id, parse_rupiah_amount

SKIP_KEYWORDS = ("SALDO AWAL", "SALDO AKHIR", "TANGGAL", "DESCRIPTION", "KETERANGAN", "HALAMAN")


def can_parse(text: str) -> bool:
    """Detect whether PDF text originates from a BNI statement."""
    upper = (text or "").upper()
    return "BNI" in upper or "BANK NEGARA INDONESIA" in upper


def parse_statement(
    text: str,
    tables: list[list[list[str | None]]] | None = None,
    default_wallet: str = "BNI",
) -> list[dict[str, Any]]:
    """Parse BNI or generic Indonesian bank statement rows."""
    rows: list[dict[str, Any]] = []
    line_re = re.compile(
        r"^\s*(\d{1,2}[-/]\d{1,2}[-/]\d{2,4}(?:\s+\d{1,2}:\d{2})?)\s+(.+?)\s+([+-]?(?:Rp\s*)?[\d.,]+)\s*(DB|CR|DEBIT|KREDIT)?(?:\s+[\d.,]+)?\s*$",
        flags=re.IGNORECASE,
    )

    for line in (text or "").splitlines():
        clean = line.strip()
        if not clean:
            continue
        upper = clean.upper()
        if any(k in upper for k in SKIP_KEYWORDS):
            continue

        m = line_re.match(clean)
        if not m:
            continue

        date_str = m.group(1)
        desc = " ".join(m.group(2).split())
        amt_token = m.group(3)
        dc = (m.group(4) or "").upper()
        amt_val = parse_rupiah_amount(amt_token)
        if amt_val is None or amt_val <= 0:
            continue

        is_expense = amt_token.startswith("-") or dc in ("DB", "DEBIT")
        tx_type = "Expense" if is_expense else "Income"
        rows.append(
            {
                "timestamp": extract_datetime_id(date_str),
                "type": tx_type,
                "amount": -abs(amt_val) if tx_type == "Expense" else abs(amt_val),
                "currency": "IDR",
                "memo": desc,
                "wallet_raw": default_wallet,
            }
        )

    if not rows and tables:
        for table in tables:
            for row in table:
                cells = [str(c or "").strip() for c in row]
                if len(cells) < 3:
                    continue
                joined = " ".join(cells).upper()
                if any(k in joined for k in SKIP_KEYWORDS):
                    continue
                if re.match(r"^\d{1,2}[-/]\d{1,2}[-/]\d{2,4}", cells[0]):
                    ts_iso = extract_datetime_id(cells[0])
                    desc = " ".join(cells[1].split())
                    amt_val = parse_rupiah_amount(cells[2])
                    if amt_val and amt_val > 0:
                        is_exp = "-" in cells[2] or "DB" in joined or "DEBIT" in joined
                        tx_type = "Expense" if is_exp else "Income"
                        rows.append(
                            {
                                "timestamp": ts_iso,
                                "type": tx_type,
                                "amount": -abs(amt_val) if tx_type == "Expense" else abs(amt_val),
                                "currency": "IDR",
                                "memo": desc,
                                "wallet_raw": default_wallet,
                            }
                        )

    return rows
