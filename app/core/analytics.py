"""Wallet ledger balance calculation and cashflow analytics (excluding Transfer distortion)."""

from __future__ import annotations

from datetime import datetime
from decimal import Decimal
from pathlib import Path
from typing import Any

import pandas as pd

from app.database import (
    DEFAULT_DB_PATH,
    fetch_wallets,
    get_connection,
    init_db,
    parse_wallet_field,
    round_money,
    to_decimal,
)


def _resolve_tx_wallets(tx: dict[str, Any]) -> tuple[str, str | None]:
    """Extract (source_wallet, target_wallet) consistently from DB rows or raw dicts."""
    tx_type = str(tx.get("type") or "").strip()
    src = str(tx.get("source_wallet") or "").strip()
    dst_raw = tx.get("target_wallet")
    dst = str(dst_raw).strip() if dst_raw is not None and str(dst_raw).strip() else None
    if src:
        return src, dst

    wallet_raw = str(tx.get("wallet_raw") or "").strip()
    if not wallet_raw:
        return "", None
    if tx_type == "Transfer" and "->" in wallet_raw:
        try:
            _, p_src, p_dst = parse_wallet_field(tx_type, wallet_raw)
            return p_src, p_dst
        except ValueError:
            parts = wallet_raw.split("->", 1)
            return parts[0].strip(), parts[1].strip() or None
    return wallet_raw, None


def get_wallet_balances(
    db_path: Path | str | None = None,
    active_only: bool = True,
) -> tuple[list[dict[str, Any]], float]:
    """Compute accurate per-wallet balances accounting for Income, Expense, and Transfer legs."""
    resolved = db_path or DEFAULT_DB_PATH
    init_db(resolved)
    wallets = fetch_wallets(active_only=active_only, db_path=resolved)

    with get_connection(resolved) as conn:
        rows = conn.execute(
            """
            SELECT type, amount, source_wallet, target_wallet
            FROM transactions
            """
        ).fetchall()

    deltas: dict[str, Decimal] = {}
    tx_counts: dict[str, int] = {}
    total_in: dict[str, Decimal] = {}
    total_out: dict[str, Decimal] = {}

    for row in rows:
        tx_type = str(row["type"] or "").strip()
        amt = abs(to_decimal(row["amount"]))
        src = str(row["source_wallet"] or "").strip()
        dst = str(row["target_wallet"]).strip() if row["target_wallet"] else None

        if tx_type == "Income":
            deltas[src] = deltas.get(src, Decimal("0")) + amt
            total_in[src] = total_in.get(src, Decimal("0")) + amt
            tx_counts[src] = tx_counts.get(src, 0) + 1
        elif tx_type == "Expense":
            deltas[src] = deltas.get(src, Decimal("0")) - amt
            total_out[src] = total_out.get(src, Decimal("0")) + amt
            tx_counts[src] = tx_counts.get(src, 0) + 1
        elif tx_type == "Transfer":
            deltas[src] = deltas.get(src, Decimal("0")) - amt
            total_out[src] = total_out.get(src, Decimal("0")) + amt
            tx_counts[src] = tx_counts.get(src, 0) + 1
            if dst:
                deltas[dst] = deltas.get(dst, Decimal("0")) + amt
                total_in[dst] = total_in.get(dst, Decimal("0")) + amt
                if dst != src:
                    tx_counts[dst] = tx_counts.get(dst, 0) + 1

    results: list[dict[str, Any]] = []
    total_combined = Decimal("0")
    for w in wallets:
        name = w["name"]
        init_bal = to_decimal(w["initial_balance"])
        bal = init_bal + deltas.get(name, Decimal("0"))
        results.append(
            {
                "id": w["id"],
                "name": name,
                "initial_balance": round_money(init_bal),
                "balance": round_money(bal),
                "is_active": bool(w["is_active"]),
                "color": w.get("color") or "#0F766E",
                "icon": w.get("icon") or "wallet",
                "tx_count": tx_counts.get(name, 0),
                "total_in": round_money(total_in.get(name, Decimal("0"))),
                "total_out": round_money(total_out.get(name, Decimal("0"))),
            }
        )
        if w["is_active"]:
            total_combined += bal

    return results, round_money(total_combined)


def get_cashflow_summary(
    transactions: list[dict[str, Any]],
    wallet_filter: str | None = None,
) -> dict[str, float]:
    """Calculate Income, Expense, Net Cashflow, and Transfer volume without inflating cashflow."""
    use_filter = wallet_filter and wallet_filter != "Semua"

    total_income = Decimal("0")
    total_expense_raw = Decimal("0")
    transfer_volume = Decimal("0")
    expense_count = 0
    income_count = 0
    transfer_count = 0

    for tx in transactions:
        tx_type = str(tx["type"]).strip()
        amt = abs(to_decimal(tx["amount"]))
        src, dst = _resolve_tx_wallets(tx)

        if tx_type == "Transfer":
            if not use_filter or src == wallet_filter or dst == wallet_filter:
                transfer_volume += amt
                transfer_count += 1
            continue

        if use_filter and src != wallet_filter:
            continue

        if tx_type == "Income":
            total_income += amt
            income_count += 1
        elif tx_type == "Expense":
            total_expense_raw -= amt
            expense_count += 1

    total_expense_abs = abs(total_expense_raw)
    net_cashflow = total_income + total_expense_raw

    return {
        "total_income": round_money(total_income),
        "total_expense_raw": round_money(total_expense_raw),
        "total_expense_abs": round_money(total_expense_abs),
        "net_cashflow": round_money(net_cashflow),
        "transfer_volume": round_money(transfer_volume),
        "income_count": income_count,
        "expense_count": expense_count,
        "transfer_count": transfer_count,
    }


def get_time_series_cashflow(
    transactions: list[dict[str, Any]],
    granularity: str = "auto",
    wallet_filter: str | None = None,
) -> pd.DataFrame:
    """Aggregate Income vs Expense by day or month, strictly excluding Transfer rows."""
    use_filter = wallet_filter and wallet_filter != "Semua"
    records: list[dict[str, Any]] = []

    for tx in transactions:
        tx_type = str(tx.get("type") or "").strip()
        if tx_type not in ("Income", "Expense"):
            continue
        src, _ = _resolve_tx_wallets(tx)
        if use_filter and src != wallet_filter:
            continue

        dt = datetime.strptime(str(tx["timestamp"])[:19], "%Y-%m-%d %H:%M:%S")
        amt = abs(float(tx["amount"]))
        records.append(
            {
                "dt": dt,
                "date_str": dt.strftime("%Y-%m-%d"),
                "month_str": dt.strftime("%Y-%m"),
                "income": amt if tx_type == "Income" else 0.0,
                "expense": amt if tx_type == "Expense" else 0.0,
            }
        )

    if not records:
        return pd.DataFrame(columns=["Periode", "Pemasukan", "Pengeluaran"])

    df = pd.DataFrame(records)
    if granularity == "auto":
        span_days = (df["dt"].max() - df["dt"].min()).days
        granularity = "daily" if span_days <= 62 else "monthly"

    group_col = "date_str" if granularity == "daily" else "month_str"
    grouped = (
        df.groupby(group_col, as_index=False)[["income", "expense"]]
        .sum()
        .sort_values(group_col)
        .rename(
            columns={
                group_col: "Periode",
                "income": "Pemasukan",
                "expense": "Pengeluaran",
            }
        )
    )
    return grouped


def get_expense_by_category(
    transactions: list[dict[str, Any]],
    wallet_filter: str | None = None,
) -> pd.DataFrame:
    """Aggregate Expense totals by Category sorted largest-first."""
    use_filter = wallet_filter and wallet_filter != "Semua"
    totals: dict[str, float] = {}

    for tx in transactions:
        if str(tx.get("type") or "").strip() != "Expense":
            continue
        src, _ = _resolve_tx_wallets(tx)
        if use_filter and src != wallet_filter:
            continue
        cat = str(tx.get("category") or "Others")
        totals[cat] = totals.get(cat, 0.0) + abs(float(tx["amount"]))

    if not totals:
        return pd.DataFrame(columns=["Kategori", "Total", "Persentase"])

    grand_total = sum(totals.values()) or 1.0
    rows = [
        {
            "Kategori": cat,
            "Total": round(val, 2),
            "Persentase": round((val / grand_total) * 100.0, 1),
        }
        for cat, val in totals.items()
    ]
    return pd.DataFrame(rows).sort_values("Total", ascending=False).reset_index(drop=True)


def format_idr(value: float, include_sign: bool = False) -> str:
    """Format a numeric Rupiah value with dot thousand separators."""
    rounded = round(float(value))
    formatted = f"{abs(rounded):,}".replace(",", ".")
    if rounded < 0:
        return f"-Rp {formatted}"
    if include_sign and rounded > 0:
        return f"+Rp {formatted}"
    return f"Rp {formatted}"


def get_monthly_budget_status(*args: Any, **kwargs: Any) -> dict[str, Any]:
    """Re-export v2 monthly budget status helper from budgets_service."""
    from app.core.budgets_service import get_monthly_budget_status as _impl

    return _impl(*args, **kwargs)
