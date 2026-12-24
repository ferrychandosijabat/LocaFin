"""Recurring bills scheduler, due-date reminders, and one-tap payment posting."""

from __future__ import annotations

import calendar
import time
from datetime import date, datetime, timedelta
from pathlib import Path
from typing import Any

from app.core.debts_service import apply_debt_payment_in_tx
from app.database import DEFAULT_DB_PATH, compute_fingerprint, get_connection, init_db

VALID_FREQUENCIES = ("WEEKLY", "MONTHLY", "YEARLY")


def _to_iso_date(val: Any) -> str:
    if hasattr(val, "isoformat"):
        return str(val.isoformat())[:10]
    return str(val)[:10]


def advance_due_date(current_due: date, frequency: str, due_day: int) -> date:
    """Advance next_due_date according to frequency while clamping month-end days."""
    freq = frequency.upper()
    if freq == "WEEKLY":
        return current_due + timedelta(days=7)
    if freq == "MONTHLY":
        year = current_due.year + (current_due.month // 12)
        month = (current_due.month % 12) + 1
        max_day = calendar.monthrange(year, month)[1]
        day = min(max(1, int(due_day)), max_day)
        return date(year, month, day)
    if freq == "YEARLY":
        year = current_due.year + 1
        month = current_due.month
        max_day = calendar.monthrange(year, month)[1]
        day = min(max(1, int(due_day)), max_day)
        return date(year, month, day)
    raise ValueError(f"Unsupported frequency: {frequency!r}")


def _annotate_bill(row: Any, ref_date: date) -> dict[str, Any]:
    due_str = _to_iso_date(row["next_due_date"])
    due_dt = date.fromisoformat(due_str)
    days_until = (due_dt - ref_date).days
    remind_days = int(row["auto_remind_days"])

    if days_until < 0:
        due_status = "OVERDUE"
    elif days_until == 0:
        due_status = "DUE TODAY"
    elif days_until <= remind_days:
        due_status = "UPCOMING"
    else:
        due_status = "SCHEDULED"

    return {
        "id": row["id"],
        "title": row["title"],
        "category": row["category"],
        "wallet": row["wallet"],
        "amount": float(row["amount"]),
        "frequency": row["frequency"],
        "due_day": int(row["due_day"]),
        "next_due_date": due_str,
        "auto_remind_days": remind_days,
        "is_active": bool(row["is_active"]),
        "future_preview_enabled": bool(row["future_preview_enabled"]) if "future_preview_enabled" in row.keys() else True,
        "days_until_due": days_until,
        "due_status": due_status,
    }


def create_recurring_bill(
    title: str,
    category: str,
    wallet: str,
    amount: float,
    frequency: str,
    due_day: int,
    next_due_date: str | date,
    auto_remind_days: int = 3,
    is_active: bool = True,
    future_preview_enabled: bool = True,
    db_path: Path | str | None = None,
) -> dict[str, Any]:
    """Create a recurring bill schedule."""
    resolved = db_path or DEFAULT_DB_PATH
    init_db(resolved)
    freq = frequency.strip().upper()
    if freq not in VALID_FREQUENCIES:
        raise ValueError(f"frequency must be one of {VALID_FREQUENCIES}")
    amt = float(amount)
    if amt <= 0:
        raise ValueError("amount must be greater than 0.")
    due_iso = _to_iso_date(next_due_date)
    date.fromisoformat(due_iso)

    with get_connection(resolved) as conn:
        cur = conn.execute(
            """
            INSERT INTO recurring_bills (
                title, category, wallet, amount, frequency, due_day,
                next_due_date, auto_remind_days, is_active, future_preview_enabled
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                title.strip(),
                category.strip(),
                wallet.strip(),
                amt,
                freq,
                int(due_day),
                due_iso,
                int(auto_remind_days),
                int(bool(is_active)),
                int(bool(future_preview_enabled)),
            ),
        )
        row = conn.execute(
            "SELECT * FROM recurring_bills WHERE id = ?", (cur.lastrowid,)
        ).fetchone()
    return _annotate_bill(row, date.today())


def update_recurring_bill(
    bill_id: int, fields: dict[str, Any], db_path: Path | str | None = None
) -> dict[str, Any] | None:
    """Update fields on an existing recurring bill."""
    resolved = db_path or DEFAULT_DB_PATH
    init_db(resolved)
    with get_connection(resolved) as conn:
        existing = conn.execute(
            "SELECT * FROM recurring_bills WHERE id = ?", (bill_id,)
        ).fetchone()
        if existing is None:
            return None
        merged = dict(existing)
        merged.update(fields)
        freq = str(merged["frequency"]).strip().upper()
        if freq not in VALID_FREQUENCIES:
            raise ValueError(f"frequency must be one of {VALID_FREQUENCIES}")
        due_iso = _to_iso_date(merged["next_due_date"])
        conn.execute(
            """
            UPDATE recurring_bills
            SET title = ?, category = ?, wallet = ?, amount = ?, frequency = ?,
                due_day = ?, next_due_date = ?, auto_remind_days = ?, is_active = ?,
                future_preview_enabled = ?
            WHERE id = ?
            """,
            (
                str(merged["title"]).strip(),
                str(merged["category"]).strip(),
                str(merged["wallet"]).strip(),
                float(merged["amount"]),
                freq,
                int(merged["due_day"]),
                due_iso,
                int(merged["auto_remind_days"]),
                int(bool(merged["is_active"])),
                int(bool(merged.get("future_preview_enabled", True))),
                bill_id,
            ),
        )
        row = conn.execute(
            "SELECT * FROM recurring_bills WHERE id = ?", (bill_id,)
        ).fetchone()
    return _annotate_bill(row, date.today())


def delete_recurring_bill(bill_id: int, db_path: Path | str | None = None) -> bool:
    """Delete a recurring bill by ID."""
    resolved = db_path or DEFAULT_DB_PATH
    init_db(resolved)
    with get_connection(resolved) as conn:
        cur = conn.execute("DELETE FROM recurring_bills WHERE id = ?", (bill_id,))
        return cur.rowcount > 0


def list_recurring_bills(
    active_only: bool = False,
    reference_date: date | None = None,
    db_path: Path | str | None = None,
) -> list[dict[str, Any]]:
    """List recurring bills annotated with days_until_due and due_status."""
    resolved = db_path or DEFAULT_DB_PATH
    init_db(resolved)
    ref_d = reference_date or date.today()
    sql = "SELECT * FROM recurring_bills"
    if active_only:
        sql += " WHERE is_active = 1"
    sql += " ORDER BY next_due_date ASC, id ASC"
    with get_connection(resolved) as conn:
        rows = conn.execute(sql).fetchall()
    return [_annotate_bill(r, ref_d) for r in rows]


def get_upcoming_bills(
    reference_date: date | None = None,
    db_path: Path | str | None = None,
) -> list[dict[str, Any]]:
    """Return active bills that are OVERDUE, DUE TODAY, or within auto_remind_days."""
    bills = list_recurring_bills(active_only=True, reference_date=reference_date, db_path=db_path)
    return [b for b in bills if b["days_until_due"] <= b["auto_remind_days"]]


def generate_future_bill_occurrences(
    start_date: date,
    end_date: date,
    reference_date: date | None = None,
    db_path: Path | str | None = None,
) -> list[dict[str, Any]]:
    """Generate virtual future recurring occurrences without creating real transactions."""
    resolved = db_path or DEFAULT_DB_PATH
    init_db(resolved)
    ref_d = reference_date or date.today()
    bills = list_recurring_bills(active_only=True, reference_date=ref_d, db_path=resolved)
    occurrences: list[dict[str, Any]] = []

    for b in bills:
        if not b.get("future_preview_enabled", True):
            continue
        due_d = date.fromisoformat(str(b["next_due_date"])[:10])
        guard = 0
        while due_d <= end_date and guard < 60:
            guard += 1
            if due_d >= start_date and due_d >= ref_d:
                occurrences.append(
                    {
                        "bill_id": b["id"],
                        "title": b["title"],
                        "category": b["category"],
                        "wallet": b["wallet"],
                        "amount": float(b["amount"]),
                        "frequency": b["frequency"],
                        "due_date": due_d.isoformat(),
                        "is_virtual_preview": True,
                    }
                )
            next_d = advance_due_date(due_d, str(b["frequency"]), int(b["due_day"]))
            if next_d <= due_d:
                break
            due_d = next_d

    occurrences.sort(key=lambda x: (x["due_date"], x["bill_id"]))
    return occurrences


def pay_recurring_bill(
    bill_id: int,
    paid_at: str | None = None,
    amount_override: float | None = None,
    wallet_override: str | None = None,
    memo_override: str | None = None,
    debt_id: int | None = None,
    idempotency_key: str | None = None,
    db_path: Path | str | None = None,
) -> dict[str, Any]:
    """One-tap pay: post Expense transaction, advance next_due_date, and optionally link debt payment (idempotent)."""
    resolved = db_path or DEFAULT_DB_PATH
    init_db(resolved)
    clean_idem = str(idempotency_key).strip() if idempotency_key and str(idempotency_key).strip() else None

    with get_connection(resolved) as conn:
        bill = conn.execute(
            "SELECT * FROM recurring_bills WHERE id = ?", (bill_id,)
        ).fetchone()
        if bill is None:
            raise ValueError(f"Recurring bill #{bill_id} not found.")

        if clean_idem:
            existing_tx = conn.execute(
                "SELECT id FROM transactions WHERE idempotency_key = ?", (clean_idem,)
            ).fetchone()
            if existing_tx is not None:
                return {
                    "bill": _annotate_bill(bill, date.today()),
                    "transaction_id": int(existing_tx["id"]),
                    "debt_payment": None,
                    "idempotent_replay": True,
                }

        pay_amount = abs(
            float(amount_override if amount_override is not None else bill["amount"])
        )
        if pay_amount <= 0:
            raise ValueError("Payment amount must be greater than 0.")
        pay_wallet = (wallet_override or str(bill["wallet"])).strip()
        ts_iso = (paid_at or datetime.now().strftime("%Y-%m-%d %H:%M:%S")).strip()
        memo = (
            memo_override
            if memo_override is not None
            else f"Tagihan Rutin: {bill['title']}"
        )
        signed_amount = -pay_amount

        conn.execute(
            "INSERT OR IGNORE INTO wallets (name, initial_balance, is_active) VALUES (?, 0.0, 1)",
            (pay_wallet,),
        )

        fp = compute_fingerprint(ts_iso, signed_amount, pay_wallet, memo)
        exists = conn.execute(
            "SELECT 1 FROM transactions WHERE fingerprint = ?", (fp,)
        ).fetchone()
        if exists is not None:
            fp = compute_fingerprint(
                ts_iso,
                signed_amount,
                pay_wallet,
                f"{memo}#bill-{bill_id}-{time.time_ns()}",
            )

        cur_tx = conn.execute(
            """
            INSERT INTO transactions (
                timestamp, type, category, amount, currency, memo,
                wallet_raw, source_wallet, target_wallet, source_file, fingerprint, idempotency_key
            ) VALUES (?, 'Expense', ?, ?, 'IDR', ?, ?, ?, NULL, ?, ?, ?)
            """,
            (
                ts_iso,
                str(bill["category"]),
                signed_amount,
                memo,
                pay_wallet,
                pay_wallet,
                f"recurring_bill:{bill_id}",
                fp,
                clean_idem,
            ),
        )
        tx_id = int(cur_tx.lastrowid)

        curr_due = date.fromisoformat(_to_iso_date(bill["next_due_date"]))
        new_due = advance_due_date(curr_due, str(bill["frequency"]), int(bill["due_day"]))
        conn.execute(
            "UPDATE recurring_bills SET next_due_date = ? WHERE id = ?",
            (new_due.isoformat(), bill_id),
        )

        debt_result = None
        if debt_id is not None:
            debt_result = apply_debt_payment_in_tx(
                conn=conn,
                debt_id=int(debt_id),
                amount=pay_amount,
                wallet=pay_wallet,
                paid_at=ts_iso,
                note=memo,
                link_to_transactions=False,  # Transaction already posted above
                existing_transaction_id=tx_id,
            )

        updated_bill = conn.execute(
            "SELECT * FROM recurring_bills WHERE id = ?", (bill_id,)
        ).fetchone()

    return {
        "bill": _annotate_bill(updated_bill, date.today()),
        "transaction_id": tx_id,
        "debt": debt_result["debt"] if debt_result else None,
    }
