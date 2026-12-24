"""Debt, installment, and receivable/cash-advance tracking service."""

from __future__ import annotations

import time
from datetime import datetime
from pathlib import Path
from typing import Any

from decimal import Decimal

from app.database import (
    DEFAULT_DB_PATH,
    compute_fingerprint,
    get_connection,
    init_db,
    round_money,
    to_decimal,
)

VALID_DEBT_TYPES = ("DEBT_OWED", "RECEIVABLE")
VALID_DEBT_STATUSES = ("ACTIVE", "PARTIAL", "PAID")


def _to_optional_date(val: Any) -> str | None:
    if val is None or str(val).strip() == "":
        return None
    if hasattr(val, "isoformat"):
        return str(val.isoformat())[:10]
    return str(val).strip()[:10]


def _format_debt(row: Any, payments: list[dict[str, Any]] | None = None) -> dict[str, Any]:
    principal = round(float(row["principal_amount"]), 2)
    remaining = round(float(row["remaining_amount"]), 2)
    paid_amt = round(max(0.0, principal - remaining), 2)
    pct = round((paid_amt / principal) * 100.0, 1) if principal > 0 else 0.0
    return {
        "id": row["id"],
        "title": row["title"],
        "counterparty": row["counterparty"] or "",
        "debt_type": row["debt_type"],
        "principal_amount": principal,
        "remaining_amount": remaining,
        "paid_amount": paid_amt,
        "progress_pct": min(100.0, pct),
        "due_date": _to_optional_date(row["due_date"]),
        "status": row["status"],
        "memo": row["memo"] or "",
        "color": str(row["color"] or "#0F766E") if "color" in row.keys() else "#0F766E",
        "donot_use_wallet": bool(row["donot_use_wallet"]) if "donot_use_wallet" in row.keys() else False,
        "created_at": str(row["created_at"]),
        "payments": payments or [],
    }


def create_debt(
    title: str,
    debt_type: str,
    principal_amount: float,
    counterparty: str = "",
    remaining_amount: float | None = None,
    due_date: str | None = None,
    memo: str = "",
    color: str = "#0F766E",
    donot_use_wallet: bool = False,
    created_at: str | None = None,
    db_path: Path | str | None = None,
) -> dict[str, Any]:
    """Create a debt or receivable entry."""
    resolved = db_path or DEFAULT_DB_PATH
    init_db(resolved)
    dtype = debt_type.strip().upper()
    if dtype not in VALID_DEBT_TYPES:
        raise ValueError(f"debt_type must be one of {VALID_DEBT_TYPES}")

    principal = float(principal_amount)
    if principal <= 0:
        raise ValueError("principal_amount must be greater than 0.")
    rem = float(remaining_amount) if remaining_amount is not None else principal
    if rem < 0 or rem > principal + 0.01:
        raise ValueError("remaining_amount must be between 0 and principal_amount.")

    if rem <= 0.005:
        status = "PAID"
        rem = 0.0
    elif rem < principal:
        status = "PARTIAL"
    else:
        status = "ACTIVE"

    due_iso = _to_optional_date(due_date)
    clean_color = (color or "#0F766E").strip() or "#0F766E"
    ts_created = (created_at or "").strip() or datetime.now().strftime("%Y-%m-%d %H:%M:%S")
    with get_connection(resolved) as conn:
        cur = conn.execute(
            """
            INSERT INTO debts (
                title, counterparty, debt_type, principal_amount,
                remaining_amount, due_date, status, memo, color, donot_use_wallet, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                title.strip(),
                (counterparty or "").strip(),
                dtype,
                round(principal, 2),
                round(rem, 2),
                due_iso,
                status,
                (memo or "").strip(),
                clean_color,
                int(bool(donot_use_wallet)),
                ts_created,
            ),
        )
        row = conn.execute("SELECT * FROM debts WHERE id = ?", (cur.lastrowid,)).fetchone()
    return _format_debt(row, [])


def update_debt(
    debt_id: int, fields: dict[str, Any], db_path: Path | str | None = None
) -> dict[str, Any] | None:
    """Update metadata fields on a debt/receivable."""
    resolved = db_path or DEFAULT_DB_PATH
    init_db(resolved)
    with get_connection(resolved) as conn:
        existing = conn.execute("SELECT * FROM debts WHERE id = ?", (debt_id,)).fetchone()
        if existing is None:
            return None
        merged = dict(existing)
        merged.update(fields)
        due_iso = _to_optional_date(merged.get("due_date"))
        conn.execute(
            """
            UPDATE debts
            SET title = ?, counterparty = ?, due_date = ?, memo = ?, color = ?, donot_use_wallet = ?
            WHERE id = ?
            """,
            (
                str(merged["title"]).strip(),
                str(merged.get("counterparty") or "").strip(),
                due_iso,
                str(merged.get("memo") or "").strip(),
                str(merged.get("color") or "#0F766E").strip() or "#0F766E",
                int(bool(merged.get("donot_use_wallet", False))),
                debt_id,
            ),
        )
        row = conn.execute("SELECT * FROM debts WHERE id = ?", (debt_id,)).fetchone()
        pay_rows = conn.execute(
            "SELECT * FROM debt_payments WHERE debt_id = ? ORDER BY paid_at DESC, id DESC",
            (debt_id,),
        ).fetchall()
    return _format_debt(row, [dict(p) for p in pay_rows])


def delete_debt(debt_id: int, db_path: Path | str | None = None) -> bool:
    """Delete a debt/receivable and cascade-delete its payment logs."""
    resolved = db_path or DEFAULT_DB_PATH
    init_db(resolved)
    with get_connection(resolved) as conn:
        cur = conn.execute("DELETE FROM debts WHERE id = ?", (debt_id,))
        return cur.rowcount > 0


def list_debts(
    debt_type: str | None = None,
    status: str | None = None,
    db_path: Path | str | None = None,
) -> list[dict[str, Any]]:
    """List debts/receivables with payment history and progress metrics."""
    resolved = db_path or DEFAULT_DB_PATH
    init_db(resolved)
    clauses: list[str] = []
    params: list[Any] = []
    if debt_type and debt_type != "ALL":
        clauses.append("debt_type = ?")
        params.append(debt_type)
    if status and status != "ALL":
        clauses.append("status = ?")
        params.append(status)

    where_sql = f"WHERE {' AND '.join(clauses)}" if clauses else ""
    with get_connection(resolved) as conn:
        rows = conn.execute(
            f"SELECT * FROM debts {where_sql} ORDER BY CASE status WHEN 'ACTIVE' THEN 1 WHEN 'PARTIAL' THEN 2 ELSE 3 END, id DESC",
            params,
        ).fetchall()
        pay_rows = conn.execute(
            "SELECT * FROM debt_payments ORDER BY paid_at DESC, id DESC"
        ).fetchall()

    payments_by_debt: dict[int, list[dict[str, Any]]] = {}
    for p in pay_rows:
        payments_by_debt.setdefault(int(p["debt_id"]), []).append(dict(p))

    return [_format_debt(r, payments_by_debt.get(int(r["id"]), [])) for r in rows]


def get_debts_summary(db_path: Path | str | None = None) -> dict[str, Any]:
    """Return aggregate remaining debt owed, receivable balances, paid totals, and contacts."""
    debts = list_debts(db_path=db_path)
    owed_rem = sum(d["remaining_amount"] for d in debts if d["debt_type"] == "DEBT_OWED")
    owed_paid = sum(d["paid_amount"] for d in debts if d["debt_type"] == "DEBT_OWED")
    recv_rem = sum(d["remaining_amount"] for d in debts if d["debt_type"] == "RECEIVABLE")
    recv_paid = sum(d["paid_amount"] for d in debts if d["debt_type"] == "RECEIVABLE")
    contacts = sorted(
        {str(d["counterparty"]).strip() for d in debts if str(d.get("counterparty") or "").strip()},
        key=str.casefold,
    )
    return {
        "total_debt_owed_remaining": round(owed_rem, 2),
        "total_receivable_remaining": round(recv_rem, 2),
        "not_yet_paid_owed": round(owed_rem, 2),
        "paid_owed": round(owed_paid, 2),
        "not_yet_paid_lent": round(recv_rem, 2),
        "paid_lent": round(recv_paid, 2),
        "net_debt_position": round(recv_rem - owed_rem, 2),
        "contacts": contacts,
        "active_count": sum(1 for d in debts if d["status"] in ("ACTIVE", "PARTIAL")),
        "paid_count": sum(1 for d in debts if d["status"] == "PAID"),
        "total_count": len(debts),
    }


def apply_debt_payment_in_tx(
    conn: Any,
    debt_id: int,
    amount: float,
    wallet: str,
    paid_at: str | None = None,
    note: str = "",
    link_to_transactions: bool = False,
    category_override: str | None = None,
    existing_transaction_id: int | None = None,
    idempotency_key: str | None = None,
) -> dict[str, Any]:
    """Internal atomic helper to record a debt payment inside an active connection (idempotent)."""
    clean_idem = str(idempotency_key).strip() if idempotency_key and str(idempotency_key).strip() else None
    if clean_idem:
        existing_pay = conn.execute(
            "SELECT * FROM debt_payments WHERE idempotency_key = ?", (clean_idem,)
        ).fetchone()
        if existing_pay is not None:
            existing_debt = conn.execute(
                "SELECT * FROM debts WHERE id = ?", (existing_pay["debt_id"],)
            ).fetchone()
            pay_rows = conn.execute(
                "SELECT * FROM debt_payments WHERE debt_id = ? ORDER BY paid_at DESC, id DESC",
                (existing_pay["debt_id"],),
            ).fetchall()
            return {
                "debt": _format_debt(existing_debt, [dict(p) for p in pay_rows]),
                "payment_id": int(existing_pay["id"]),
                "transaction_id": existing_pay["transaction_id"],
                "idempotent_replay": True,
            }

    debt = conn.execute("SELECT * FROM debts WHERE id = ?", (debt_id,)).fetchone()
    if debt is None:
        raise ValueError(f"Debt #{debt_id} not found.")

    pay_amt_dec = abs(to_decimal(amount))
    pay_amt = round_money(pay_amt_dec)
    if pay_amt_dec <= Decimal("0"):
        raise ValueError("Payment amount must be greater than 0.")
    current_rem_dec = to_decimal(debt["remaining_amount"])
    current_rem = round_money(current_rem_dec)
    if pay_amt_dec > current_rem_dec + Decimal("0.01"):
        raise ValueError(
            f"Payment ({pay_amt:.2f}) exceeds remaining amount ({current_rem:.2f})."
        )

    dont_use_wallet = bool(debt["donot_use_wallet"]) if "donot_use_wallet" in debt.keys() else False
    pay_wallet = (wallet or "").strip()
    if dont_use_wallet:
        pay_wallet = pay_wallet or "Tanpa Dompet"
        link_to_transactions = False
    if not pay_wallet:
        raise ValueError("Wallet cannot be empty.")
    ts_iso = (paid_at or datetime.now().strftime("%Y-%m-%d %H:%M:%S")).strip()
    clean_note = (note or "").strip()
    tx_id = existing_transaction_id

    if link_to_transactions and tx_id is None:
        conn.execute(
            "INSERT OR IGNORE INTO wallets (name, initial_balance, is_active) VALUES (?, 0.0, 1)",
            (pay_wallet,),
        )
        dtype = str(debt["debt_type"])
        title = str(debt["title"])
        if dtype == "DEBT_OWED":
            tx_type = "Expense"
            signed_amt = -pay_amt
            category = (category_override or "Cicilan / Hutang").strip()
            memo = clean_note or f"Pembayaran Hutang: {title}"
        else:
            tx_type = "Income"
            signed_amt = pay_amt
            default_cat = (
                "Cash Advance Testing" if "testing" in title.lower() else "Pelunasan Piutang"
            )
            category = (category_override or default_cat).strip()
            memo = clean_note or f"Penerimaan Piutang: {title}"

        fp = compute_fingerprint(ts_iso, signed_amt, pay_wallet, memo)
        if conn.execute("SELECT 1 FROM transactions WHERE fingerprint = ?", (fp,)).fetchone():
            fp = compute_fingerprint(
                ts_iso, signed_amt, pay_wallet, f"{memo}#debt-{debt_id}-{time.time_ns()}"
            )

        cur_tx = conn.execute(
            """
            INSERT INTO transactions (
                timestamp, type, category, amount, currency, memo,
                wallet_raw, source_wallet, target_wallet, source_file, fingerprint
            ) VALUES (?, ?, ?, ?, 'IDR', ?, ?, ?, NULL, ?, ?)
            """,
            (
                ts_iso,
                tx_type,
                category,
                signed_amt,
                memo,
                pay_wallet,
                pay_wallet,
                f"debt_payment:{debt_id}",
                fp,
            ),
        )
        tx_id = int(cur_tx.lastrowid)

    cur_pay = conn.execute(
        """
        INSERT INTO debt_payments (debt_id, amount, paid_at, wallet, transaction_id, note, idempotency_key)
        VALUES (?, ?, ?, ?, ?, ?, ?)
        """,
        (debt_id, pay_amt, ts_iso, pay_wallet, tx_id, clean_note, clean_idem),
    )

    principal_dec = to_decimal(debt["principal_amount"])
    new_rem_dec = max(Decimal("0"), current_rem_dec - pay_amt_dec)
    if new_rem_dec <= Decimal("0.005"):
        new_rem = 0.0
        new_status = "PAID"
    elif new_rem_dec < principal_dec:
        new_rem = round_money(new_rem_dec)
        new_status = "PARTIAL"
    else:
        new_rem = round_money(new_rem_dec)
        new_status = "ACTIVE"

    conn.execute(
        "UPDATE debts SET remaining_amount = ?, status = ? WHERE id = ?",
        (new_rem, new_status, debt_id),
    )

    updated = conn.execute("SELECT * FROM debts WHERE id = ?", (debt_id,)).fetchone()
    pay_rows = conn.execute(
        "SELECT * FROM debt_payments WHERE debt_id = ? ORDER BY paid_at DESC, id DESC",
        (debt_id,),
    ).fetchall()
    return {
        "debt": _format_debt(updated, [dict(p) for p in pay_rows]),
        "payment_id": int(cur_pay.lastrowid),
        "transaction_id": tx_id,
    }


def record_debt_payment(
    debt_id: int,
    amount: float,
    wallet: str,
    paid_at: str | None = None,
    note: str = "",
    link_to_transactions: bool = False,
    category_override: str | None = None,
    idempotency_key: str | None = None,
    db_path: Path | str | None = None,
) -> dict[str, Any]:
    """Record a partial or full debt/receivable payment, optionally posting a linked transaction."""
    resolved = db_path or DEFAULT_DB_PATH
    init_db(resolved)
    with get_connection(resolved) as conn:
        return apply_debt_payment_in_tx(
            conn=conn,
            debt_id=debt_id,
            amount=amount,
            wallet=wallet,
            paid_at=paid_at,
            note=note,
            link_to_transactions=link_to_transactions,
            category_override=category_override,
            idempotency_key=idempotency_key,
        )
