"""Modular SeaBank e-statement PDF parser plugin."""

from __future__ import annotations

import re
from typing import Any

from app.parsers.receipt_regex import MONTH_MAP, extract_datetime_id, parse_rupiah_amount

SKIP_KEYWORDS = ("SALDO AWAL", "SALDO AKHIR", "RINGKASAN", "HALAMAN", "TANGGAL TRANSAKSI")


def can_parse(text: str) -> bool:
    """Detect whether PDF text originates from a SeaBank e-statement."""
    return "seabank" in (text or "").lower()


def parse_statement(
    text: str,
    tables: list[list[list[str | None]]] | None = None,
) -> list[dict[str, Any]]:
    """Extract SeaBank e-statement rows from text or PDF tables."""
    rows: list[dict[str, Any]] = []
    month_pat = "|".join(sorted(MONTH_MAP.keys(), key=len, reverse=True))

    line_re = re.compile(
        rf"^\s*(\d{{1,2}}(?:\s+(?:{month_pat})\s+|[-/]\d{{1,2}}[-/])\d{{2,4}}(?:\s+\d{{1,2}}:\d{{2}}(?::\d{{2}})?)?)\s+(.+?)\s+([+-]?(?:Rp\s*)?[\d.,]+)(?:\s+(?:Rp\s*)?[\d.,]+)?\s*$",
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
        amt_token = m.group(3).strip()
        amt_val = parse_rupiah_amount(amt_token)
        if amt_val is None or amt_val <= 0:
            continue

        is_expense = amt_token.startswith("-") or any(
            kw in desc.lower() for kw in ("bayar", "qris", "keluar", "debit", "transfer ke", "pembayaran")
        )
        if amt_token.startswith("+") or any(
            kw in desc.lower() for kw in ("bunga", "interest", "masuk", "kredit", "terima")
        ):
            is_expense = False

        tx_type = "Expense" if is_expense else "Income"
        ts_iso = extract_datetime_id(date_str)
        rows.append(
            {
                "timestamp": ts_iso,
                "type": tx_type,
                "amount": -abs(amt_val) if tx_type == "Expense" else abs(amt_val),
                "currency": "IDR",
                "memo": desc,
                "wallet_raw": "SeaBank",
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
                if re.search(r"\d{1,2}[-/\s](?:\d{1,2}|[A-Za-z]{3,})[-/\s]\d{2,4}", cells[0]):
                    ts_iso = extract_datetime_id(cells[0])
                    desc = " ".join(cells[1].split())
                    amt_cell = cells[2]
                    amt_val = parse_rupiah_amount(amt_cell)
                    if amt_val and amt_val > 0:
                        is_exp = "-" in amt_cell or "debit" in joined.lower()
                        tx_type = "Expense" if is_exp else "Income"
                        rows.append(
                            {
                                "timestamp": ts_iso,
                                "type": tx_type,
                                "amount": -abs(amt_val) if tx_type == "Expense" else abs(amt_val),
                                "currency": "IDR",
                                "memo": desc,
                                "wallet_raw": "SeaBank",
                            }
                        )

    return rows
