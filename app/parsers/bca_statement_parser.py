"""Modular BCA e-statement PDF parser plugin."""

from __future__ import annotations

import re
from datetime import datetime
from typing import Any

from app.parsers.receipt_regex import parse_rupiah_amount

SKIP_DESCRIPTIONS = ("SALDO AWAL", "SALDO AKHIR", "BERSAMBUNG KE HALAMAN")


def can_parse(text: str) -> bool:
    """Detect whether PDF text originates from a BCA bank statement."""
    upper = (text or "").upper()
    return ("BCA" in upper or "BANK CENTRAL ASIA" in upper) and (
        "MUTASI" in upper or "KETERANGAN" in upper or "REKENING" in upper
    )


def _detect_statement_year(text: str) -> int:
    m = re.search(r"PERIODE\s*:\s*.*?(20\d{2})", text, flags=re.IGNORECASE)
    if m:
        return int(m.group(1))
    m_any = re.search(r"\b(20\d{2})\b", text)
    if m_any:
        return int(m_any.group(1))
    return datetime.now().year


def parse_statement(
    text: str,
    tables: list[list[list[str | None]]] | None = None,
) -> list[dict[str, Any]]:
    """Extract BCA statement transactions as raw dicts (timestamp, type, amount, memo, wallet_raw)."""
    year = _detect_statement_year(text)
    rows: list[dict[str, Any]] = []

    line_re = re.compile(
        r"^\s*(\d{2}/\d{2})(?:/(\d{2,4}))?\s+(.+?)\s+([\d.,]+)\s*(DB|CR)?(?:\s+[\d.,]+)?\s*$",
        flags=re.IGNORECASE,
    )

    for line in (text or "").splitlines():
        clean = line.strip()
        if not clean:
            continue
        upper = clean.upper()
        if any(skip in upper for skip in SKIP_DESCRIPTIONS):
            continue

        m = line_re.match(clean)
        if not m:
            continue

        date_dm = m.group(1)
        yr_str = m.group(2)
        desc = " ".join(m.group(3).split())
        amt_str = m.group(4)
        dc_flag = (m.group(5) or "CR").upper()

        day, month = map(int, date_dm.split("/"))
        tx_year = int(yr_str) if yr_str else year
        if tx_year < 100:
            tx_year += 2000

        amt_val = parse_rupiah_amount(amt_str)
        if amt_val is None or amt_val <= 0:
            continue

        try:
            ts_iso = datetime(tx_year, month, day, 0, 0, 0).strftime("%Y-%m-%d %H:%M:%S")
        except ValueError:
            continue

        tx_type = "Expense" if dc_flag == "DB" else "Income"
        signed_amt = -abs(amt_val) if tx_type == "Expense" else abs(amt_val)
        rows.append(
            {
                "timestamp": ts_iso,
                "type": tx_type,
                "amount": signed_amt,
                "currency": "IDR",
                "memo": desc,
                "wallet_raw": "BCA",
            }
        )

    # Table-based fallback if line regex missed tabular PDF cells
    if not rows and tables:
        for table in tables:
            for row in table:
                cells = [str(c or "").strip() for c in row]
                joined = " ".join(cells).upper()
                if not cells or any(skip in joined for skip in SKIP_DESCRIPTIONS):
                    continue
                if len(cells) >= 3 and re.match(r"^\d{2}/\d{2}", cells[0]):
                    dm = cells[0][:5]
                    day, month = map(int, dm.split("/"))
                    desc = " ".join(cells[1].split())
                    mutasi_cell = cells[-2] if len(cells) >= 4 else cells[-1]
                    dc_flag = "DB" if "DB" in mutasi_cell.upper() or "DB" in joined else "CR"
                    amt_val = parse_rupiah_amount(mutasi_cell)
                    if amt_val and amt_val > 0:
                        try:
                            ts_iso = datetime(year, month, day, 0, 0, 0).strftime(
                                "%Y-%m-%d %H:%M:%S"
                            )
                        except ValueError:
                            continue
                        tx_type = "Expense" if dc_flag == "DB" else "Income"
                        rows.append(
                            {
                                "timestamp": ts_iso,
                                "type": tx_type,
                                "amount": -abs(amt_val) if tx_type == "Expense" else abs(amt_val),
                                "currency": "IDR",
                                "memo": desc,
                                "wallet_raw": "BCA",
                            }
                        )

    return rows
