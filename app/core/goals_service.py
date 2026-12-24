"""Goals (tabungan target) service with progress percentage and auto-achieved transition."""

from __future__ import annotations

from pathlib import Path
from typing import Any

from decimal import Decimal

from app.database import (
    DEFAULT_DB_PATH,
    get_connection,
    init_db,
    normalize_wallet_color,
    round_money,
    to_decimal,
)

VALID_GOAL_STATUSES = ("ONGOING", "ACHIEVED")


def _to_optional_date(val: Any) -> str | None:
    if val is None or str(val).strip() == "":
        return None
    if hasattr(val, "isoformat"):
        return str(val.isoformat())[:10]
    return str(val).strip()[:10]


def _format_goal(row: Any) -> dict[str, Any]:
    target = to_decimal(row["target_amount"])
    current = to_decimal(row["current_amount"])
    rem = max(Decimal("0"), target - current)
    pct = (
        min(100.0, round(float((current / target) * Decimal("100")), 1))
        if target > Decimal("0")
        else 0.0
    )
    return {
        "id": int(row["id"]),
        "account_id": int(row["account_id"] or 1),
        "name": str(row["name"]),
        "target_amount": round_money(target),
        "current_amount": round_money(current),
        "remaining_amount": round_money(rem),
        "progress_pct": pct,
        "target_date": _to_optional_date(row["target_date"]),
        "color": str(row["color"] or "#0F766E"),
        "currency": str(row["currency"] or "IDR"),
        "status": str(row["status"] or "ONGOING"),
        "memo": str(row["memo"] or ""),
        "created_at": str(row["created_at"]),
    }


def _resolve_goal_status(current: Decimal, target: Decimal, explicit: str | None = None) -> str:
    if current >= target - Decimal("0.005"):
        return "ACHIEVED"
    if explicit and explicit.strip().upper() in VALID_GOAL_STATUSES:
        return explicit.strip().upper()
    return "ONGOING"


def create_goal(
    name: str,
    target_amount: float,
    current_amount: float = 0.0,
    target_date: str | None = None,
    color: str = "#0F766E",
    currency: str = "IDR",
    account_id: int = 1,
    memo: str = "",
    db_path: Path | str | None = None,
) -> dict[str, Any]:
    """Create a savings goal."""
    resolved = db_path or DEFAULT_DB_PATH
    init_db(resolved)
    clean_name = (name or "").strip()
    if not clean_name:
        raise ValueError("Nama target (Goal) tidak boleh kosong.")
    tgt = to_decimal(target_amount)
    if tgt <= Decimal("0"):
        raise ValueError("Target nominal harus lebih dari 0.")
    curr = max(Decimal("0"), to_decimal(current_amount))
    status = _resolve_goal_status(curr, tgt)
    res_color = normalize_wallet_color(color, fallback="#0F766E")

    with get_connection(resolved) as conn:
        cur = conn.execute(
            """
            INSERT INTO goals (
                account_id, name, target_amount, current_amount,
                target_date, color, currency, status, memo
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                int(account_id or 1),
                clean_name,
                round_money(tgt),
                round_money(curr),
                _to_optional_date(target_date),
                res_color,
                (currency or "IDR").strip() or "IDR",
                status,
                (memo or "").strip(),
            ),
        )
        row = conn.execute("SELECT * FROM goals WHERE id = ?", (cur.lastrowid,)).fetchone()
    return _format_goal(row)


def list_goals(
    status: str | None = None,
    account_id: int | None = None,
    db_path: Path | str | None = None,
) -> list[dict[str, Any]]:
    """List goals optionally filtered by status (ONGOING/ACHIEVED) and account_id."""
    resolved = db_path or DEFAULT_DB_PATH
    init_db(resolved)
    clauses: list[str] = []
    params: list[Any] = []
    if status and status.upper() not in ("ALL", "SEMUA"):
        st = status.upper()
        if st == "ACHIEVE":
            st = "ACHIEVED"
        clauses.append("status = ?")
        params.append(st)
    if account_id is not None:
        clauses.append("COALESCE(account_id, 1) = ?")
        params.append(int(account_id))
    where_sql = f"WHERE {' AND '.join(clauses)}" if clauses else ""
    with get_connection(resolved) as conn:
        rows = conn.execute(
            f"""
            SELECT * FROM goals {where_sql}
            ORDER BY CASE status WHEN 'ONGOING' THEN 1 ELSE 2 END, id DESC
            """,
            params,
        ).fetchall()
    return [_format_goal(r) for r in rows]


def update_goal(
    goal_id: int,
    fields: dict[str, Any],
    db_path: Path | str | None = None,
) -> dict[str, Any] | None:
    """Update fields on an existing goal."""
    resolved = db_path or DEFAULT_DB_PATH
    init_db(resolved)
    with get_connection(resolved) as conn:
        existing = conn.execute("SELECT * FROM goals WHERE id = ?", (goal_id,)).fetchone()
        if existing is None:
            return None
        merged = dict(existing)
        merged.update(fields)
        tgt = to_decimal(merged["target_amount"])
        if tgt <= Decimal("0"):
            raise ValueError("Target nominal harus lebih dari 0.")
        curr = max(Decimal("0"), to_decimal(merged["current_amount"]))
        status = _resolve_goal_status(curr, tgt, str(merged.get("status") or ""))
        res_color = normalize_wallet_color(merged.get("color"), fallback="#0F766E")
        conn.execute(
            """
            UPDATE goals
            SET account_id = ?, name = ?, target_amount = ?, current_amount = ?,
                target_date = ?, color = ?, currency = ?, status = ?, memo = ?
            WHERE id = ?
            """,
            (
                int(merged.get("account_id") or 1),
                str(merged["name"]).strip(),
                round_money(tgt),
                round_money(curr),
                _to_optional_date(merged.get("target_date")),
                res_color,
                str(merged.get("currency") or "IDR").strip() or "IDR",
                status,
                str(merged.get("memo") or "").strip(),
                goal_id,
            ),
        )
        row = conn.execute("SELECT * FROM goals WHERE id = ?", (goal_id,)).fetchone()
    return _format_goal(row)


def contribute_to_goal(
    goal_id: int,
    amount_delta: float,
    db_path: Path | str | None = None,
) -> dict[str, Any] | None:
    """Add (or subtract) funds from a goal and auto-update ONGOING/ACHIEVED status."""
    resolved = db_path or DEFAULT_DB_PATH
    init_db(resolved)
    with get_connection(resolved) as conn:
        existing = conn.execute("SELECT * FROM goals WHERE id = ?", (goal_id,)).fetchone()
        if existing is None:
            return None
        tgt = to_decimal(existing["target_amount"])
        new_curr = max(Decimal("0"), to_decimal(existing["current_amount"]) + to_decimal(amount_delta))
        new_status = _resolve_goal_status(new_curr, tgt)
        conn.execute(
            "UPDATE goals SET current_amount = ?, status = ? WHERE id = ?",
            (round_money(new_curr), new_status, goal_id),
        )
        row = conn.execute("SELECT * FROM goals WHERE id = ?", (goal_id,)).fetchone()
    return _format_goal(row)


def delete_goal(goal_id: int, db_path: Path | str | None = None) -> bool:
    """Delete a goal by ID."""
    resolved = db_path or DEFAULT_DB_PATH
    init_db(resolved)
    with get_connection(resolved) as conn:
        cur = conn.execute("DELETE FROM goals WHERE id = ?", (goal_id,))
        return cur.rowcount > 0
