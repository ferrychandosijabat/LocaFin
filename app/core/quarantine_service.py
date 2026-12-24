"""Impulse Quarantine (24h cool-off) service for non-essential planned purchases."""

from __future__ import annotations

import time
from datetime import datetime, timedelta
from pathlib import Path
from typing import Any

from app.database import (
    DEFAULT_DB_PATH,
    compute_fingerprint,
    get_connection,
    init_db,
    round_money,
)

VALID_QUARANTINE_STATUSES = ("PENDING", "APPROVED", "DISMISSED")


def _parse_dt(val: str) -> datetime:
    for fmt in ("%Y-%m-%d %H:%M:%S", "%Y-%m-%dT%H:%M:%S", "%Y-%m-%d %H:%M"):
        try:
            return datetime.strptime(val.strip()[:19], fmt)
        except ValueError:
            continue
    return datetime.fromisoformat(val.strip())


def _format_item(row: Any, now: datetime) -> dict[str, Any]:
    cool_str = str(row["cool_off_until"])
    cool_dt = _parse_dt(cool_str)
    remaining_sec = max(0, int((cool_dt - now).total_seconds()))
    return {
        "id": int(row["id"]),
        "title": str(row["title"]),
        "amount": round_money(row["amount"]),
        "category": str(row["category"]),
        "wallet": str(row["wallet"]),
        "cool_off_until": cool_dt.strftime("%Y-%m-%d %H:%M:%S"),
        "status": str(row["status"]),
        "can_promote": str(row["status"]) == "PENDING" and now >= cool_dt,
        "remaining_seconds": remaining_sec,
        "created_at": str(row["created_at"]),
    }


def create_quarantined_item(
    title: str,
    amount: float,
    category: str,
    wallet: str,
    cool_off_hours: int = 24,
    cool_off_until: str | None = None,
    db_path: Path | str | None = None,
) -> dict[str, Any]:
    """Place a planned non-essential expense into 24h (or custom) cool-off quarantine."""
    resolved = db_path or DEFAULT_DB_PATH
    init_db(resolved)
    clean_title = (title or "").strip()
    if not clean_title:
        raise ValueError("Judul item karantina wajib diisi.")
    amt = round_money(abs(float(amount)))
    if amt <= 0:
        raise ValueError("Nominal harus lebih dari 0.")
    clean_cat = (category or "Others").strip() or "Others"
    clean_wallet = (wallet or "BCA").strip() or "BCA"
    now = datetime.now()
    if cool_off_until:
        target_dt = _parse_dt(cool_off_until)
    else:
        target_dt = now + timedelta(hours=max(1, int(cool_off_hours)))
    cool_str = target_dt.strftime("%Y-%m-%d %H:%M:%S")

    with get_connection(resolved) as conn:
        cur = conn.execute(
            """
            INSERT INTO quarantined_items (title, amount, category, wallet, cool_off_until, status)
            VALUES (?, ?, ?, ?, ?, 'PENDING')
            """,
            (clean_title, amt, clean_cat, clean_wallet, cool_str),
        )
        row = conn.execute(
            "SELECT * FROM quarantined_items WHERE id = ?", (cur.lastrowid,)
        ).fetchone()
    return _format_item(row, now)


def list_quarantined_items(
    status: str | None = None,
    db_path: Path | str | None = None,
) -> list[dict[str, Any]]:
    """List quarantined items optionally filtered by status."""
    resolved = db_path or DEFAULT_DB_PATH
    init_db(resolved)
    now = datetime.now()
    sql = "SELECT * FROM quarantined_items"
    params: list[Any] = []
    if status and status != "ALL":
        sql += " WHERE status = ?"
        params.append(status.upper())
    sql += " ORDER BY CASE status WHEN 'PENDING' THEN 1 WHEN 'APPROVED' THEN 2 ELSE 3 END, cool_off_until ASC, id DESC"
    with get_connection(resolved) as conn:
        rows = conn.execute(sql, params).fetchall()
    return [_format_item(r, now) for r in rows]


def promote_quarantined_item(
    item_id: int,
    force: bool = False,
    idempotency_key: str | None = None,
    db_path: Path | str | None = None,
) -> dict[str, Any]:
    """Promote a PENDING quarantined item into an Expense transaction after cool-off ends."""
    resolved = db_path or DEFAULT_DB_PATH
    init_db(resolved)
    now = datetime.now()
    clean_idem = (
        str(idempotency_key).strip()
        if idempotency_key and str(idempotency_key).strip()
        else None
    )

    with get_connection(resolved) as conn:
        row = conn.execute(
            "SELECT * FROM quarantined_items WHERE id = ?", (item_id,)
        ).fetchone()
        if row is None:
            raise ValueError(f"Quarantined item #{item_id} not found.")

        if clean_idem:
            dup_tx = conn.execute(
                "SELECT id FROM transactions WHERE idempotency_key = ?", (clean_idem,)
            ).fetchone()
            if dup_tx is not None:
                return {
                    "item": _format_item(row, now),
                    "transaction_id": int(dup_tx["id"]),
                    "idempotent_replay": True,
                }

        if str(row["status"]) != "PENDING":
            raise ValueError(f"Item sudah berstatus {row['status']}.")

        cool_dt = _parse_dt(str(row["cool_off_until"]))
        if not force and now < cool_dt:
            raise ValueError(
                f"Masa tunggu (cool-off) belum selesai sampai {cool_dt.strftime('%Y-%m-%d %H:%M:%S')}."
            )

        ts_iso = now.strftime("%Y-%m-%d %H:%M:%S")
        signed_amt = -abs(round_money(row["amount"]))
        wallet = str(row["wallet"]).strip()
        memo = f"Karantina disetujui: {row['title']}"

        conn.execute(
            "INSERT OR IGNORE INTO wallets (name, initial_balance, is_active) VALUES (?, 0.0, 1)",
            (wallet,),
        )
        fp = compute_fingerprint(ts_iso, signed_amt, wallet, memo)
        if conn.execute("SELECT 1 FROM transactions WHERE fingerprint = ?", (fp,)).fetchone():
            fp = compute_fingerprint(
                ts_iso, signed_amt, wallet, f"{memo}#q-{item_id}-{time.time_ns()}"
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
                str(row["category"]),
                signed_amt,
                memo,
                wallet,
                wallet,
                f"quarantine:{item_id}",
                fp,
                clean_idem,
            ),
        )
        conn.execute(
            "UPDATE quarantined_items SET status = 'APPROVED' WHERE id = ?", (item_id,)
        )
        updated = conn.execute(
            "SELECT * FROM quarantined_items WHERE id = ?", (item_id,)
        ).fetchone()
    return {
        "item": _format_item(updated, now),
        "transaction_id": int(cur_tx.lastrowid),
        "idempotent_replay": False,
    }


def dismiss_quarantined_item(
    item_id: int, db_path: Path | str | None = None
) -> dict[str, Any]:
    """Dismiss a quarantined impulse item without creating an Expense."""
    resolved = db_path or DEFAULT_DB_PATH
    init_db(resolved)
    now = datetime.now()
    with get_connection(resolved) as conn:
        row = conn.execute(
            "SELECT * FROM quarantined_items WHERE id = ?", (item_id,)
        ).fetchone()
        if row is None:
            raise ValueError(f"Quarantined item #{item_id} not found.")
        conn.execute(
            "UPDATE quarantined_items SET status = 'DISMISSED' WHERE id = ?", (item_id,)
        )
        updated = conn.execute(
            "SELECT * FROM quarantined_items WHERE id = ?", (item_id,)
        ).fetchone()
    return _format_item(updated, now)


def delete_quarantined_item(item_id: int, db_path: Path | str | None = None) -> bool:
    """Delete a quarantined item by ID."""
    resolved = db_path or DEFAULT_DB_PATH
    init_db(resolved)
    with get_connection(resolved) as conn:
        cur = conn.execute("DELETE FROM quarantined_items WHERE id = ?", (item_id,))
        return cur.rowcount > 0
