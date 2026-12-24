"""Wallet ledger balance calculation and cashflow analytics (excluding Transfer distortion)."""

from __future__ import annotations

import calendar
from datetime import date, datetime, timedelta
from decimal import Decimal
from pathlib import Path
from typing import Any

import pandas as pd

from app.database import (
    DEFAULT_DB_PATH,
    fetch_category_styles,
    fetch_wallets,
    get_app_setting,
    get_connection,
    get_preferences,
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
    include_archived: bool = True,
    account_id: int | None = None,
    reference_time: str | None = None,
    ignore_future: bool | None = None,
) -> tuple[list[dict[str, Any]], float]:
    """Compute accurate per-wallet balances accounting for Income, Expense, Transfer, exclude & future rules."""
    resolved = db_path or DEFAULT_DB_PATH
    init_db(resolved)
    wallets = fetch_wallets(
        active_only=active_only,
        include_archived=include_archived,
        account_id=account_id,
        db_path=resolved,
    )

    if ignore_future is None:
        use_ignore_future = get_app_setting("ignore_future_balance", "0", db_path=resolved) == "1"
    else:
        use_ignore_future = bool(ignore_future)

    cutoff_ts = reference_time or datetime.now().strftime("%Y-%m-%d %H:%M:%S")

    with get_connection(resolved) as conn:
        if use_ignore_future:
            rows = conn.execute(
                """
                SELECT type, amount, source_wallet, target_wallet
                FROM transactions
                WHERE timestamp <= ?
                """,
                (cutoff_ts,),
            ).fetchall()
        else:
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
        is_archived = bool(w.get("is_archived", False))
        exclude_bal = bool(w.get("exclude_from_balance", False))
        results.append(
            {
                "id": w["id"],
                "name": name,
                "initial_balance": round_money(init_bal),
                "balance": round_money(bal),
                "is_active": bool(w["is_active"]),
                "color": w.get("color") or "#0F766E",
                "icon": w.get("icon") or "wallet",
                "account_id": int(w.get("account_id") or 1),
                "exclude_from_balance": exclude_bal,
                "is_archived": is_archived,
                "sort_order": int(w.get("sort_order") or 0),
                "tx_count": tx_counts.get(name, 0),
                "total_in": round_money(total_in.get(name, Decimal("0"))),
                "total_out": round_money(total_out.get(name, Decimal("0"))),
            }
        )
        if w["is_active"] and not is_archived and not exclude_bal:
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


def _compute_period_bounds(month_key: str, first_day_of_month: int = 1) -> tuple[date, date]:
    year_s, month_s = month_key.split("-")
    year, month = int(year_s), int(month_s)
    fdm = min(28, max(1, int(first_day_of_month)))
    if fdm == 1:
        last_day = calendar.monthrange(year, month)[1]
        return date(year, month, 1), date(year, month, last_day)
    start_dt = date(year, month, min(fdm, calendar.monthrange(year, month)[1]))
    next_year = year + (month // 12)
    next_month = (month % 12) + 1
    next_start = date(next_year, next_month, min(fdm, calendar.monthrange(next_year, next_month)[1]))
    return start_dt, next_start - timedelta(days=1)


def get_monthly_overview(
    month_key: str,
    account_id: int | None = None,
    wallet_filter: str | None = None,
    reference_date: date | None = None,
    db_path: Path | str | None = None,
) -> dict[str, Any]:
    """Compute Opening/Ending balance, Carry over, Expense Structure & Calendar day summaries."""
    from app.core.bills_service import generate_future_bill_occurrences

    resolved = db_path or DEFAULT_DB_PATH
    init_db(resolved)
    prefs = get_preferences(db_path=resolved)
    fdm = int(prefs.get("first_day_of_month", 1))
    carry_over_enabled = bool(prefs.get("carry_over", False))
    ignore_future = bool(prefs.get("ignore_future_balance", False))

    start_d, end_d = _compute_period_bounds(month_key, fdm)
    period_start_iso = f"{start_d.isoformat()} 00:00:00"
    period_end_iso = f"{end_d.isoformat()} 23:59:59"

    ref_d = reference_date or date.today()
    now_iso = f"{ref_d.isoformat()} 23:59:59"
    effective_end_iso = min(period_end_iso, now_iso) if ignore_future else period_end_iso

    all_wallets = fetch_wallets(
        active_only=False, include_archived=True, account_id=account_id, db_path=resolved
    )
    included_names: set[str] = set()
    excluded_names: set[str] = set()
    init_included = Decimal("0")
    use_wallet_filter = bool(wallet_filter and wallet_filter != "Semua")

    for w in all_wallets:
        wname = str(w["name"])
        if use_wallet_filter and wname != wallet_filter:
            continue
        is_excluded = (
            (not w["is_active"])
            or bool(w.get("is_archived", False))
            or bool(w.get("exclude_from_balance", False))
        )
        if is_excluded:
            excluded_names.add(wname)
        else:
            included_names.add(wname)
            init_included += to_decimal(w["initial_balance"])

    with get_connection(resolved) as conn:
        all_tx = [
            dict(r)
            for r in conn.execute(
                """
                SELECT id, timestamp, type, category, amount, source_wallet, target_wallet
                FROM transactions
                ORDER BY timestamp ASC, id ASC
                """
            ).fetchall()
        ]

    opening_bal = init_included
    ending_delta = Decimal("0")
    carry_over_net = Decimal("0")
    period_income = Decimal("0")
    period_expense = Decimal("0")
    cat_totals: dict[str, Decimal] = {}
    day_map: dict[str, dict[str, Any]] = {}

    cur_d = start_d
    while cur_d <= end_d:
        ds = cur_d.isoformat()
        day_map[ds] = {
            "date": ds,
            "day": cur_d.day,
            "income": Decimal("0"),
            "expense": Decimal("0"),
            "tx_count": 0,
            "future_recurring": [],
        }
        cur_d += timedelta(days=1)

    for tx in all_tx:
        ts = str(tx["timestamp"])
        tx_type = str(tx["type"]).strip()
        amt = abs(to_decimal(tx["amount"]))
        src = str(tx["source_wallet"] or "").strip()
        dst = str(tx["target_wallet"]).strip() if tx.get("target_wallet") else None

        # Balance delta strictly before period_start_iso
        if ts < period_start_iso:
            if tx_type == "Income":
                if src in included_names:
                    opening_bal += amt
                    carry_over_net += amt
            elif tx_type == "Expense":
                if src in included_names:
                    opening_bal -= amt
                    carry_over_net -= amt
            elif tx_type == "Transfer":
                if src in included_names:
                    opening_bal -= amt
                if dst and dst in included_names:
                    opening_bal += amt
            continue

        # Balance delta inside [period_start_iso, effective_end_iso]
        if ts <= effective_end_iso:
            if tx_type == "Income" and src in included_names:
                ending_delta += amt
            elif tx_type == "Expense" and src in included_names:
                ending_delta -= amt
            elif tx_type == "Transfer":
                if src in included_names:
                    ending_delta -= amt
                if dst and dst in included_names:
                    ending_delta += amt

        # Period cashflow & calendar entries
        if period_start_iso <= ts <= period_end_iso:
            if use_wallet_filter:
                in_scope = src == wallet_filter or (tx_type == "Transfer" and dst == wallet_filter)
            elif account_id is not None:
                in_scope = (
                    src in included_names
                    or src in excluded_names
                    or (tx_type == "Transfer" and dst is not None and (dst in included_names or dst in excluded_names))
                )
            else:
                in_scope = True

            if not in_scope:
                continue

            ds = ts[:10]
            if tx_type == "Income":
                period_income += amt
                if ds in day_map:
                    day_map[ds]["income"] += amt
                    day_map[ds]["tx_count"] += 1
            elif tx_type == "Expense":
                period_expense += amt
                cat = str(tx.get("category") or "Others")
                cat_totals[cat] = cat_totals.get(cat, Decimal("0")) + amt
                if ds in day_map:
                    day_map[ds]["expense"] += amt
                    day_map[ds]["tx_count"] += 1
            elif tx_type == "Transfer":
                if ds in day_map:
                    day_map[ds]["tx_count"] += 1

    # Virtual future recurring previews
    future_items = generate_future_bill_occurrences(
        start_d, end_d, reference_date=ref_d, db_path=resolved
    )
    for fi in future_items:
        fds = str(fi["due_date"])[:10]
        if fds in day_map:
            day_map[fds]["future_recurring"].append(fi)

    # Excluded / archived wallet snapshot
    bal_rows, _ = get_wallet_balances(
        db_path=resolved,
        active_only=False,
        include_archived=True,
        account_id=account_id,
        reference_time=now_iso if ignore_future else None,
        ignore_future=ignore_future,
    )
    excluded_wallets = [
        {
            "id": w["id"],
            "name": w["name"],
            "balance": w["balance"],
            "is_archived": w["is_archived"],
            "exclude_from_balance": w["exclude_from_balance"],
            "is_active": w["is_active"],
        }
        for w in bal_rows
        if (not use_wallet_filter or w["name"] == wallet_filter)
        and (not w["is_active"] or w["is_archived"] or w["exclude_from_balance"])
    ]
    excluded_total = sum((to_decimal(w["balance"]) for w in excluded_wallets), Decimal("0"))

    cat_styles = fetch_category_styles(db_path=resolved)
    total_exp_f = float(period_expense) if period_expense > Decimal("0") else 1.0
    expense_structure = [
        {
            "category": cat,
            "amount": round_money(amt),
            "pct": round(float(amt) / total_exp_f * 100.0, 1),
            "color": cat_styles.get(cat, {}).get("color", "#0F766E"),
            "icon": cat_styles.get(cat, {}).get("icon", "tag"),
        }
        for cat, amt in sorted(cat_totals.items(), key=lambda x: x[1], reverse=True)
    ]

    calendar_days = [
        {
            "date": d["date"],
            "day": d["day"],
            "income": round_money(d["income"]),
            "expense": round_money(d["expense"]),
            "net": round_money(d["income"] - d["expense"]),
            "tx_count": d["tx_count"],
            "future_recurring": d["future_recurring"],
        }
        for d in day_map.values()
    ]

    net = period_income - period_expense
    carry_val = carry_over_net if carry_over_enabled else Decimal("0")
    ending_bal = opening_bal + ending_delta

    return {
        "month_key": month_key,
        "period_start": start_d.isoformat(),
        "period_end": end_d.isoformat(),
        "first_day_of_month": fdm,
        "carry_over_enabled": carry_over_enabled,
        "ignore_future_balance": ignore_future,
        "carry_over_amount": round_money(carry_val),
        "opening_balance": round_money(opening_bal),
        "ending_balance": round_money(ending_bal),
        "income": round_money(period_income),
        "expense": round_money(period_expense),
        "net": round_money(net),
        "total_with_carry_over": round_money(net + carry_val),
        "excluded_wallets": excluded_wallets,
        "excluded_balance_total": round_money(excluded_total),
        "expense_structure": expense_structure,
        "calendar_days": calendar_days,
    }
