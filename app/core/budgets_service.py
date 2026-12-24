"""Monthly category budget calculations, rollover support, and non-truncated status badges."""

from __future__ import annotations

import re
from decimal import Decimal
from pathlib import Path
from typing import Any

from app.database import DEFAULT_DB_PATH, get_connection, init_db, round_money, to_decimal

MONTH_KEY_RE = re.compile(r"^\d{4}-(0[1-9]|1[0-2])$")


def validate_month_key(month_key: str) -> str:
    clean = (month_key or "").strip()
    if not MONTH_KEY_RE.fullmatch(clean):
        raise ValueError(f"month_key must match YYYY-MM, got: {month_key!r}")
    return clean


def _previous_month_key(month_key: str) -> str:
    year_s, month_s = month_key.split("-")
    year, month = int(year_s), int(month_s)
    if month == 1:
        return f"{year - 1:04d}-12"
    return f"{year:04d}-{month - 1:02d}"


def compute_budget_status_label(
    utilization_pct: float,
    spent_amount: float | None = None,
    effective_limit: float | None = None,
) -> str:
    """Return non-truncated status label; exact 100% (pas) is NEAR LIMIT, not OVER BUDGET."""
    if spent_amount is not None and effective_limit is not None:
        if spent_amount > effective_limit + 0.005:
            return "OVER BUDGET"
    elif utilization_pct > 100.0:
        return "OVER BUDGET"

    if utilization_pct >= 75.0:
        return "NEAR LIMIT"
    return "SAFE"


def upsert_category_budget(
    category: str,
    month_key: str,
    limit_amount: float,
    rollover_enabled: bool = False,
    db_path: Path | str | None = None,
) -> dict[str, Any]:
    """Create or update a monthly budget limit for a category."""
    resolved = db_path or DEFAULT_DB_PATH
    init_db(resolved)
    clean_cat = (category or "").strip()
    if not clean_cat:
        raise ValueError("Category cannot be empty.")
    mk = validate_month_key(month_key)
    limit_val = float(limit_amount)
    if limit_val <= 0:
        raise ValueError("limit_amount must be greater than 0.")

    with get_connection(resolved) as conn:
        conn.execute(
            """
            INSERT INTO category_budgets (category, month_key, limit_amount, rollover_enabled)
            VALUES (?, ?, ?, ?)
            ON CONFLICT(category, month_key) DO UPDATE SET
                limit_amount = excluded.limit_amount,
                rollover_enabled = excluded.rollover_enabled
            """,
            (clean_cat, mk, limit_val, int(bool(rollover_enabled))),
        )
        row = conn.execute(
            """
            SELECT id, category, month_key, limit_amount, rollover_enabled
            FROM category_budgets
            WHERE category = ? AND month_key = ?
            """,
            (clean_cat, mk),
        ).fetchone()
    return {
        "id": row["id"],
        "category": row["category"],
        "month_key": row["month_key"],
        "limit_amount": float(row["limit_amount"]),
        "rollover_enabled": bool(row["rollover_enabled"]),
    }


def delete_category_budget(budget_id: int, db_path: Path | str | None = None) -> bool:
    """Delete a category budget entry by ID."""
    resolved = db_path or DEFAULT_DB_PATH
    init_db(resolved)
    with get_connection(resolved) as conn:
        cur = conn.execute("DELETE FROM category_budgets WHERE id = ?", (budget_id,))
        return cur.rowcount > 0


def list_category_budgets(
    month_key: str, db_path: Path | str | None = None
) -> list[dict[str, Any]]:
    """List raw budget rows for a month_key."""
    resolved = db_path or DEFAULT_DB_PATH
    init_db(resolved)
    mk = validate_month_key(month_key)
    with get_connection(resolved) as conn:
        rows = conn.execute(
            """
            SELECT id, category, month_key, limit_amount, rollover_enabled
            FROM category_budgets
            WHERE month_key = ?
            ORDER BY category ASC
            """,
            (mk,),
        ).fetchall()
    return [
        {
            "id": r["id"],
            "category": r["category"],
            "month_key": r["month_key"],
            "limit_amount": float(r["limit_amount"]),
            "rollover_enabled": bool(r["rollover_enabled"]),
        }
        for r in rows
    ]


def get_monthly_budget_status(
    month_key: str, db_path: Path | str | None = None
) -> dict[str, Any]:
    """Compute monthly category budget realization strictly from Expense rows (excluding Transfer)."""
    resolved = db_path or DEFAULT_DB_PATH
    init_db(resolved)
    mk = validate_month_key(month_key)
    prev_mk = _previous_month_key(mk)

    with get_connection(resolved) as conn:
        budget_rows = conn.execute(
            """
            SELECT id, category, month_key, limit_amount, rollover_enabled
            FROM category_budgets
            WHERE month_key = ?
            ORDER BY category ASC
            """,
            (mk,),
        ).fetchall()

        prev_budget_rows = conn.execute(
            """
            SELECT category, limit_amount
            FROM category_budgets
            WHERE month_key = ?
            """,
            (prev_mk,),
        ).fetchall()

        curr_spend_rows = conn.execute(
            """
            SELECT category, SUM(ABS(amount)) AS total_spent
            FROM transactions
            WHERE substr(timestamp, 1, 7) = ? AND type = 'Expense'
            GROUP BY category
            """,
            (mk,),
        ).fetchall()

        prev_spend_rows = conn.execute(
            """
            SELECT category, SUM(ABS(amount)) AS total_spent
            FROM transactions
            WHERE substr(timestamp, 1, 7) = ? AND type = 'Expense'
            GROUP BY category
            """,
            (prev_mk,),
        ).fetchall()

    curr_spend = {str(r["category"]): to_decimal(r["total_spent"]) for r in curr_spend_rows}
    prev_spend = {str(r["category"]): to_decimal(r["total_spent"]) for r in prev_spend_rows}
    prev_limits = {str(r["category"]): to_decimal(r["limit_amount"]) for r in prev_budget_rows}

    items: list[dict[str, Any]] = []
    budgeted_categories: set[str] = set()
    total_limit = Decimal("0")
    total_effective_limit = Decimal("0")
    total_spent_budgeted = Decimal("0")

    for row in budget_rows:
        cat = str(row["category"])
        budgeted_categories.add(cat)
        base_limit = to_decimal(row["limit_amount"])
        rollover_on = bool(row["rollover_enabled"])

        rollover_amt = Decimal("0")
        if rollover_on and cat in prev_limits:
            rollover_amt = max(Decimal("0"), prev_limits[cat] - prev_spend.get(cat, Decimal("0")))

        effective_limit = base_limit + rollover_amt
        spent = curr_spend.get(cat, Decimal("0"))
        remaining = effective_limit - spent
        pct = (
            float((spent / effective_limit) * Decimal("100"))
            if effective_limit > Decimal("0")
            else 0.0
        )
        pct_rounded = round(pct, 1)
        status = compute_budget_status_label(pct_rounded, float(spent), float(effective_limit))

        total_limit += base_limit
        total_effective_limit += effective_limit
        total_spent_budgeted += spent

        items.append(
            {
                "id": row["id"],
                "category": cat,
                "month_key": mk,
                "limit_amount": round_money(base_limit),
                "rollover_enabled": rollover_on,
                "rollover_amount": round_money(rollover_amt),
                "effective_limit": round_money(effective_limit),
                "spent_amount": round_money(spent),
                "remaining_amount": round_money(remaining),
                "utilization_pct": pct_rounded,
                "status": status,
            }
        )

    unbudgeted = [
        {"category": cat, "spent_amount": round_money(amt)}
        for cat, amt in sorted(curr_spend.items(), key=lambda x: x[1], reverse=True)
        if cat not in budgeted_categories
    ]

    overall_pct = (
        round(float((total_spent_budgeted / total_effective_limit) * Decimal("100")), 1)
        if total_effective_limit > Decimal("0")
        else 0.0
    )

    return {
        "month_key": mk,
        "items": items,
        "unbudgeted_expenses": unbudgeted,
        "total_limit": round_money(total_limit),
        "total_effective_limit": round_money(total_effective_limit),
        "total_spent": round_money(total_spent_budgeted),
        "total_all_expenses": round_money(sum(curr_spend.values(), Decimal("0"))),
        "overall_pct": overall_pct,
        "overall_status": (
            compute_budget_status_label(
                overall_pct, float(total_spent_budgeted), float(total_effective_limit)
            )
            if total_effective_limit > Decimal("0")
            else "SAFE"
        ),
    }


def copy_previous_month_budgets(
    target_month_key: str,
    rollover_override: bool | None = None,
    overwrite: bool = False,
    db_path: Path | str | None = None,
) -> dict[str, Any]:
    """Copy category budgets from the previous month into target_month_key."""
    resolved = db_path or DEFAULT_DB_PATH
    init_db(resolved)
    mk = validate_month_key(target_month_key)
    prev_mk = _previous_month_key(mk)

    with get_connection(resolved) as conn:
        prev_rows = conn.execute(
            """
            SELECT category, limit_amount, rollover_enabled
            FROM category_budgets
            WHERE month_key = ?
            ORDER BY category ASC
            """,
            (prev_mk,),
        ).fetchall()

        existing_cats = {
            str(r["category"])
            for r in conn.execute(
                "SELECT category FROM category_budgets WHERE month_key = ?",
                (mk,),
            ).fetchall()
        }

        copied_count = 0
        skipped_count = 0
        for row in prev_rows:
            cat = str(row["category"]).strip()
            if not cat or cat.lower() == "transfer":
                continue
            if cat in existing_cats and not overwrite:
                skipped_count += 1
                continue
            roll_flag = (
                int(bool(rollover_override))
                if rollover_override is not None
                else int(bool(row["rollover_enabled"]))
            )
            conn.execute(
                """
                INSERT INTO category_budgets (category, month_key, limit_amount, rollover_enabled)
                VALUES (?, ?, ?, ?)
                ON CONFLICT(category, month_key) DO UPDATE SET
                    limit_amount = excluded.limit_amount,
                    rollover_enabled = excluded.rollover_enabled
                """,
                (cat, mk, float(row["limit_amount"]), roll_flag),
            )
            copied_count += 1

    return {
        "source_month": prev_mk,
        "target_month": mk,
        "copied_count": copied_count,
        "skipped_count": skipped_count,
    }
