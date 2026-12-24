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
    name: str = "",
    color: str = "#0F766E",
    period: str = "MONTHLY",
    day_of_month: int = 1,
    is_fix_spending: bool = False,
    db_path: Path | str | None = None,
) -> dict[str, Any]:
    """Create or update a monthly budget limit (variable or fix spending) for a category."""
    resolved = db_path or DEFAULT_DB_PATH
    init_db(resolved)
    clean_cat = (category or "").strip()
    if not clean_cat:
        raise ValueError("Category cannot be empty.")
    mk = validate_month_key(month_key)
    limit_val = float(limit_amount)
    if limit_val <= 0:
        raise ValueError("limit_amount must be greater than 0.")
    clean_period = (period or "MONTHLY").strip().upper()
    if clean_period not in ("WEEKLY", "MONTHLY", "YEARLY"):
        clean_period = "MONTHLY"
    dom = min(31, max(1, int(day_of_month or 1)))
    clean_name = (name or "").strip()
    clean_color = (color or "#0F766E").strip() or "#0F766E"

    with get_connection(resolved) as conn:
        conn.execute(
            """
            INSERT INTO category_budgets (
                category, month_key, limit_amount, rollover_enabled,
                name, color, period, day_of_month, is_fix_spending
            )
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(category, month_key) DO UPDATE SET
                limit_amount = excluded.limit_amount,
                rollover_enabled = excluded.rollover_enabled,
                name = excluded.name,
                color = excluded.color,
                period = excluded.period,
                day_of_month = excluded.day_of_month,
                is_fix_spending = excluded.is_fix_spending
            """,
            (
                clean_cat,
                mk,
                limit_val,
                int(bool(rollover_enabled)),
                clean_name,
                clean_color,
                clean_period,
                dom,
                int(bool(is_fix_spending)),
            ),
        )
        row = conn.execute(
            """
            SELECT id, category, month_key, limit_amount, rollover_enabled,
                   COALESCE(name, '') AS name, COALESCE(color, '#0F766E') AS color,
                   COALESCE(period, 'MONTHLY') AS period,
                   COALESCE(day_of_month, 1) AS day_of_month,
                   COALESCE(is_fix_spending, 0) AS is_fix_spending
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
        "name": str(row["name"] or ""),
        "color": str(row["color"] or "#0F766E"),
        "period": str(row["period"] or "MONTHLY"),
        "day_of_month": int(row["day_of_month"] or 1),
        "is_fix_spending": bool(row["is_fix_spending"]),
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
            SELECT id, category, month_key, limit_amount, rollover_enabled,
                   COALESCE(name, '') AS name, COALESCE(color, '#0F766E') AS color,
                   COALESCE(period, 'MONTHLY') AS period,
                   COALESCE(day_of_month, 1) AS day_of_month,
                   COALESCE(is_fix_spending, 0) AS is_fix_spending
            FROM category_budgets
            WHERE month_key = ?
            ORDER BY COALESCE(is_fix_spending, 0) ASC, category ASC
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
            "name": str(r["name"] or ""),
            "color": str(r["color"] or "#0F766E"),
            "period": str(r["period"] or "MONTHLY"),
            "day_of_month": int(r["day_of_month"] or 1),
            "is_fix_spending": bool(r["is_fix_spending"]),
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
            SELECT id, category, month_key, limit_amount, rollover_enabled,
                   COALESCE(name, '') AS name, COALESCE(color, '#0F766E') AS color,
                   COALESCE(period, 'MONTHLY') AS period,
                   COALESCE(day_of_month, 1) AS day_of_month,
                   COALESCE(is_fix_spending, 0) AS is_fix_spending
            FROM category_budgets
            WHERE month_key = ?
            ORDER BY COALESCE(is_fix_spending, 0) ASC, category ASC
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

        is_fix = bool(row["is_fix_spending"])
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
                "name": str(row["name"] or ""),
                "color": str(row["color"] or "#0F766E"),
                "period": str(row["period"] or "MONTHLY"),
                "day_of_month": int(row["day_of_month"] or 1),
                "is_fix_spending": is_fix,
            }
        )

    variable_items = [it for it in items if not it["is_fix_spending"]]
    fix_items = [it for it in items if it["is_fix_spending"]]
    variable_limit = sum((to_decimal(it["effective_limit"]) for it in variable_items), Decimal("0"))
    variable_spent = sum((to_decimal(it["spent_amount"]) for it in variable_items), Decimal("0"))
    fix_limit = sum((to_decimal(it["effective_limit"]) for it in fix_items), Decimal("0"))
    fix_spent = sum((to_decimal(it["spent_amount"]) for it in fix_items), Decimal("0"))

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
        "variable_items": variable_items,
        "fix_spending_items": fix_items,
        "variable_limit": round_money(variable_limit),
        "variable_spent": round_money(variable_spent),
        "fix_spending_limit": round_money(fix_limit),
        "fix_spending_spent": round_money(fix_spent),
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
            SELECT category, limit_amount, rollover_enabled,
                   COALESCE(name, '') AS name, COALESCE(color, '#0F766E') AS color,
                   COALESCE(period, 'MONTHLY') AS period,
                   COALESCE(day_of_month, 1) AS day_of_month,
                   COALESCE(is_fix_spending, 0) AS is_fix_spending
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
                INSERT INTO category_budgets (
                    category, month_key, limit_amount, rollover_enabled,
                    name, color, period, day_of_month, is_fix_spending
                )
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT(category, month_key) DO UPDATE SET
                    limit_amount = excluded.limit_amount,
                    rollover_enabled = excluded.rollover_enabled,
                    name = excluded.name,
                    color = excluded.color,
                    period = excluded.period,
                    day_of_month = excluded.day_of_month,
                    is_fix_spending = excluded.is_fix_spending
                """,
                (
                    cat,
                    mk,
                    float(row["limit_amount"]),
                    roll_flag,
                    str(row["name"] or ""),
                    str(row["color"] or "#0F766E"),
                    str(row["period"] or "MONTHLY"),
                    int(row["day_of_month"] or 1),
                    int(bool(row["is_fix_spending"])),
                ),
            )
            copied_count += 1

    return {
        "source_month": prev_mk,
        "target_month": mk,
        "copied_count": copied_count,
        "skipped_count": skipped_count,
    }
