"""FastAPI endpoints for dashboard summary, transactions, wallets, and category rules."""

from __future__ import annotations

import socket
from datetime import date, datetime, timedelta
from typing import Any

from fastapi import APIRouter, Header, HTTPException, Query
from pydantic import BaseModel, Field

from app.core.analytics import (
    get_cashflow_summary,
    get_expense_by_category,
    get_monthly_overview,
    get_time_series_cashflow,
    get_wallet_balances,
)
from app.core.bills_service import get_upcoming_bills
from app.core.budgets_service import get_monthly_budget_status
from app.core.categorizer import categorize_transaction, explain_categorization
from app.core.debts_service import get_debts_summary
from app.database import (
    VALID_TYPES,
    add_category_rule,
    create_subcategory,
    delete_category,
    delete_category_rule,
    delete_subcategory,
    delete_transaction,
    delete_wallet,
    fetch_categories_with_stats,
    fetch_category_rules,
    fetch_category_styles,
    fetch_custom_categories,
    fetch_known_categories,
    fetch_subcategories,
    fetch_transactions,
    insert_transactions,
    parse_wallet_field,
    reorder_categories,
    reorder_wallets,
    resolve_known_category,
    update_category_rule,
    update_category_style,
    update_subcategory,
    update_transaction,
    update_wallet,
    upsert_category,
    upsert_wallet,
)
from app.parsers.csv_handler import format_csv_datetime, parse_csv_datetime

router = APIRouter(prefix="/api", tags=["transactions"])


class TransactionCreate(BaseModel):
    timestamp: str
    type: str
    category: str = ""
    subcategory: str = ""
    amount: float
    currency: str = "IDR"
    memo: str = ""
    wallet_raw: str
    fee_amount: float = 0.0
    fee_category: str = "Admin Bank BCA"


class TransactionUpdate(BaseModel):
    timestamp: str | None = None
    type: str | None = None
    category: str | None = None
    subcategory: str | None = None
    amount: float | None = None
    currency: str | None = None
    memo: str | None = None
    wallet_raw: str | None = None


class WalletCreate(BaseModel):
    name: str
    initial_balance: float = 0.0
    is_active: bool = True
    color: str | None = None
    icon: str | None = None
    account_id: int | None = None
    exclude_from_balance: bool | None = None
    is_archived: bool | None = None
    sort_order: int | None = None


class WalletUpdate(BaseModel):
    initial_balance: float
    is_active: bool = True
    color: str | None = None
    icon: str | None = None
    account_id: int | None = None
    exclude_from_balance: bool | None = None
    is_archived: bool | None = None
    sort_order: int | None = None


class WalletReorderRequest(BaseModel):
    ordered_ids: list[int]


class CategoryCreate(BaseModel):
    name: str
    keywords: str = ""
    target_type: str | None = None
    type: str | None = None
    color: str | None = None
    icon: str | None = None


class CategoryStyleUpdate(BaseModel):
    color: str | None = None
    icon: str | None = None
    type: str | None = None
    sort_order: int | None = None


class CategoryReorderRequest(BaseModel):
    ordered_names: list[str]


class SubcategoryPayload(BaseModel):
    category_name: str
    name: str
    sort_order: int = 0


class SubcategoryUpdatePayload(BaseModel):
    name: str | None = None
    sort_order: int | None = None


class RulePayload(BaseModel):
    keyword: str
    match_type: str = "contains"
    target_category: str
    target_type: str | None = None
    priority: int = Field(default=10, ge=1, le=100)


class RuleTestPayload(BaseModel):
    memo: str = ""
    type: str = "Expense"


def _detect_lan_ip() -> str:
    try:
        sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        sock.connect(("10.255.255.255", 1))
        ip = sock.getsockname()[0]
        sock.close()
        return str(ip)
    except Exception:
        return "127.0.0.1"


def _resolve_period(
    period: str,
    anchor_date: date,
    start_dt: str | None,
    end_dt: str | None,
) -> tuple[str | None, str | None]:
    if start_dt or end_dt:
        return start_dt, end_dt
    if period == "Bulan Ini":
        s = anchor_date.replace(day=1)
        return f"{s.isoformat()} 00:00:00", f"{anchor_date.isoformat()} 23:59:59"
    if period == "Bulan Lalu":
        first_this = anchor_date.replace(day=1)
        last_prev = first_this - timedelta(days=1)
        first_prev = last_prev.replace(day=1)
        return f"{first_prev.isoformat()} 00:00:00", f"{last_prev.isoformat()} 23:59:59"
    if period == "30 Hari Terakhir":
        s = anchor_date - timedelta(days=29)
        return f"{s.isoformat()} 00:00:00", f"{anchor_date.isoformat()} 23:59:59"
    return None, None


@router.get("/dashboard")
def get_dashboard(
    period: str = Query(default="Semua"),
    wallet: str = Query(default="Semua"),
    month_key: str | None = Query(default=None),
    granularity: str = Query(default="auto"),
    start_dt: str | None = Query(default=None),
    end_dt: str | None = Query(default=None),
    account_id: int | None = Query(default=None),
) -> dict[str, Any]:
    all_tx = fetch_transactions(account_id=account_id)
    if all_tx:
        latest_date = date.fromisoformat(str(all_tx[0]["timestamp"])[:10])
        anchor_date = max(date.today(), latest_date)
    else:
        anchor_date = date.today()

    s_dt, e_dt = _resolve_period(period, anchor_date, start_dt, end_dt)
    filtered_tx = fetch_transactions(
        start_dt=s_dt, end_dt=e_dt, wallet=wallet, account_id=account_id
    )
    summary = get_cashflow_summary(filtered_tx, wallet_filter=wallet)
    ts_df = get_time_series_cashflow(filtered_tx, granularity=granularity, wallet_filter=wallet)
    cat_df = get_expense_by_category(filtered_tx, wallet_filter=wallet)
    wallet_balances, total_combined = get_wallet_balances(
        active_only=True, account_id=account_id
    )

    active_month = month_key or anchor_date.strftime("%Y-%m")
    budget_status = get_monthly_budget_status(active_month)
    upcoming_bills = get_upcoming_bills(reference_date=date.today())
    debts_summary = get_debts_summary()

    return {
        "period": period,
        "wallet": wallet,
        "month_key": active_month,
        "total_transactions_db": len(all_tx),
        "filtered_count": len(filtered_tx),
        "summary": summary,
        "total_combined_balance": total_combined,
        "wallet_balances": wallet_balances,
        "time_series": ts_df.to_dict(orient="records"),
        "expense_by_category": cat_df.to_dict(orient="records"),
        "budget_status": budget_status,
        "upcoming_bills": upcoming_bills,
        "debts_summary": debts_summary,
        "categories": fetch_known_categories(include_transfer=False),
        "category_styles": fetch_category_styles(),
        "lan_hint": f"http://{_detect_lan_ip()}:8000",
    }


@router.get("/categories")
def list_categories_endpoint(
    include_transfer: bool = Query(default=False),
    period: str = Query(default="Semua"),
    start_dt: str | None = Query(default=None),
    end_dt: str | None = Query(default=None),
) -> dict[str, Any]:
    s_dt, e_dt = start_dt, end_dt
    if period != "Semua" and not (start_dt or end_dt):
        all_tx = fetch_transactions()
        if all_tx:
            latest_date = date.fromisoformat(str(all_tx[0]["timestamp"])[:10])
            anchor_date = max(date.today(), latest_date)
        else:
            anchor_date = date.today()
        s_dt, e_dt = _resolve_period(period, anchor_date, start_dt, end_dt)

    return {
        "items": fetch_known_categories(include_transfer=include_transfer),
        "custom_items": fetch_custom_categories(),
        "details": fetch_categories_with_stats(start_dt=s_dt, end_dt=e_dt),
        "period": period,
    }


@router.post("/categories")
def create_category_endpoint(payload: CategoryCreate) -> dict[str, Any]:
    try:
        res = upsert_category(
            payload.name,
            color=payload.color,
            icon=payload.icon,
            cat_type=payload.type or payload.target_type,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    cat_name = res["name"]
    if payload.keywords.strip():
        target_type = payload.target_type.strip() if payload.target_type else None
        for kw in payload.keywords.split(","):
            clean_kw = kw.strip()
            if clean_kw:
                add_category_rule(
                    clean_kw,
                    cat_name,
                    match_type="contains",
                    target_type=target_type,
                    priority=15,
                )

    return {
        "category": cat_name,
        "style": {"color": res["color"], "icon": res["icon"]},
        "type": res.get("type", "EXPENSE"),
        "items": fetch_known_categories(include_transfer=False),
    }


@router.put("/categories/reorder")
def reorder_categories_endpoint(payload: CategoryReorderRequest) -> dict[str, Any]:
    reorder_categories(payload.ordered_names)
    return {"items": fetch_categories_with_stats()}


@router.put("/categories/{category_name}")
def update_category_style_endpoint(
    category_name: str, payload: CategoryStyleUpdate
) -> dict[str, Any]:
    try:
        res = update_category_style(
            category_name,
            color=payload.color,
            icon=payload.icon,
            cat_type=payload.type,
            sort_order=payload.sort_order,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    out: dict[str, Any] = {
        "name": res["name"],
        "color": res["color"],
        "icon": res["icon"],
    }
    if payload.type is not None:
        out["type"] = res["type"]
    if payload.sort_order is not None:
        out["sort_order"] = res["sort_order"]
    return {"updated": True, "category": out}


@router.get("/subcategories")
def list_subcategories_endpoint(category_name: str | None = Query(default=None)) -> dict[str, Any]:
    items = fetch_subcategories(category_name=category_name)
    return {"items": items, "count": len(items)}


@router.post("/subcategories")
def create_subcategory_endpoint(payload: SubcategoryPayload) -> dict[str, Any]:
    try:
        item = create_subcategory(payload.category_name, payload.name, sort_order=payload.sort_order)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    return {"item": item}


@router.put("/subcategories/{sub_id}")
def update_subcategory_endpoint(sub_id: int, payload: SubcategoryUpdatePayload) -> dict[str, Any]:
    item = update_subcategory(sub_id, name=payload.name, sort_order=payload.sort_order)
    if item is None:
        raise HTTPException(status_code=404, detail="Subcategory not found.")
    return {"item": item}


@router.delete("/subcategories/{sub_id}")
def delete_subcategory_endpoint(sub_id: int) -> dict[str, bool]:
    if not delete_subcategory(sub_id):
        raise HTTPException(status_code=404, detail="Subcategory not found.")
    return {"deleted": True}


@router.get("/monthly-overview")
def monthly_overview_endpoint(
    month_key: str | None = Query(default=None),
    account_id: int | None = Query(default=None),
    wallet: str | None = Query(default=None),
    ref_date: str | None = Query(default=None),
) -> dict[str, Any]:
    mk = month_key or date.today().strftime("%Y-%m")
    ref_dt = date.fromisoformat(ref_date) if ref_date else date.today()
    try:
        return get_monthly_overview(
            mk, account_id=account_id, wallet_filter=wallet, reference_date=ref_dt
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.delete("/categories/{category_name}")
def delete_category_endpoint(category_name: str) -> dict[str, Any]:
    try:
        res = delete_category(category_name)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    res["items"] = fetch_known_categories(include_transfer=False)
    return res


@router.get("/transactions")
def list_transactions(
    start_dt: str | None = None,
    end_dt: str | None = None,
    wallet: str | None = None,
    tx_type: str | None = None,
    category: str | None = None,
    search_memo: str | None = None,
    account_id: int | None = None,
) -> dict[str, Any]:
    rows = fetch_transactions(
        start_dt=start_dt,
        end_dt=end_dt,
        wallet=wallet,
        tx_type=tx_type,
        category=category,
        search_memo=search_memo,
        account_id=account_id,
    )
    for r in rows:
        r["date_display"] = format_csv_datetime(str(r["timestamp"]))
        if wallet and wallet != "Semua":
            amt = float(r["amount"])
            if r["type"] == "Transfer":
                if r["source_wallet"] == wallet:
                    r["wallet_effect"] = -abs(amt)
                    r["wallet_direction"] = f"Transfer Keluar → {r['target_wallet']}"
                else:
                    r["wallet_effect"] = abs(amt)
                    r["wallet_direction"] = f"Transfer Masuk ← {r['source_wallet']}"
            else:
                r["wallet_effect"] = amt
                r["wallet_direction"] = r["type"]
    return {"items": rows, "count": len(rows)}


@router.post("/transactions")
def create_transaction(
    payload: TransactionCreate,
    idempotency_key: str | None = Header(default=None, alias="Idempotency-Key"),
) -> dict[str, Any]:
    tx_type = payload.type.strip()
    if tx_type not in VALID_TYPES:
        raise HTTPException(status_code=400, detail=f"Invalid type {tx_type!r}")
    try:
        ts_iso = parse_csv_datetime(payload.timestamp)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    raw_cat = payload.category.strip()
    if tx_type == "Transfer":
        category = "Transfer"
    elif not raw_cat:
        predicted = categorize_transaction(payload.memo, tx_type)
        category = resolve_known_category(predicted, tx_type=tx_type)
    else:
        category = resolve_known_category(raw_cat, tx_type=tx_type)

    clean_idem = idempotency_key.strip() if idempotency_key and idempotency_key.strip() else None
    batch_rows: list[dict[str, Any]] = [
        {
            "timestamp": ts_iso,
            "type": tx_type,
            "category": category,
            "subcategory": (payload.subcategory or "").strip(),
            "amount": payload.amount,
            "currency": payload.currency,
            "memo": payload.memo,
            "wallet_raw": payload.wallet_raw,
            "idempotency_key": clean_idem,
        }
    ]
    fee_val = abs(float(payload.fee_amount or 0.0))
    fee_recorded = False
    if tx_type == "Transfer" and fee_val > 0.0:
        try:
            _, src_w, dst_w = parse_wallet_field(tx_type, payload.wallet_raw)
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc
        fee_cat = resolve_known_category(payload.fee_category or "Admin Bank BCA", tx_type="Expense")
        fee_memo = f"Transfer Fee ({src_w} -> {dst_w})"
        if payload.memo.strip():
            fee_memo = f"{fee_memo}: {payload.memo.strip()}"
        batch_rows.append(
            {
                "timestamp": ts_iso,
                "type": "Expense",
                "category": fee_cat,
                "subcategory": "",
                "amount": fee_val,
                "currency": payload.currency,
                "memo": fee_memo,
                "wallet_raw": src_w,
                "idempotency_key": f"{clean_idem}:fee" if clean_idem else None,
            }
        )
        fee_recorded = True

    try:
        inserted, skipped = insert_transactions(
            batch_rows,
            source_file="api_manual",
            source_type="manual",
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    return {
        "inserted": inserted,
        "skipped": skipped,
        "fee_recorded": fee_recorded and inserted > 0,
        "idempotent_replay": bool(clean_idem and inserted == 0 and skipped >= 1),
    }


@router.put("/transactions/{tx_id}")
def edit_transaction(tx_id: int, payload: TransactionUpdate) -> dict[str, bool]:
    fields: dict[str, Any] = {}
    raw = payload.model_dump(exclude_none=True)
    if "timestamp" in raw:
        try:
            raw["timestamp"] = parse_csv_datetime(str(raw["timestamp"]))
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc
    if "category" in raw:
        raw["category"] = resolve_known_category(
            str(raw["category"]), tx_type=str(raw.get("type") or "Expense")
        )
    fields.update(raw)
    try:
        ok = update_transaction(tx_id, fields)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    if not ok:
        raise HTTPException(status_code=404, detail="Transaction not found.")
    return {"updated": True}


@router.delete("/transactions/{tx_id}")
def remove_transaction(tx_id: int) -> dict[str, bool]:
    if not delete_transaction(tx_id):
        raise HTTPException(status_code=404, detail="Transaction not found.")
    return {"deleted": True}


@router.get("/wallets")
def list_wallets_endpoint(
    active_only: bool = False,
    include_archived: bool = True,
    account_id: int | None = None,
) -> dict[str, Any]:
    rows, total = get_wallet_balances(
        active_only=active_only,
        include_archived=include_archived,
        account_id=account_id,
    )
    return {"items": rows, "total_combined_balance": total}


@router.put("/wallets/reorder")
def reorder_wallets_endpoint(payload: WalletReorderRequest) -> dict[str, Any]:
    reorder_wallets(payload.ordered_ids)
    rows, total = get_wallet_balances(active_only=False, include_archived=True)
    return {"items": rows, "total_combined_balance": total}


@router.post("/wallets")
def create_or_update_wallet_endpoint(payload: WalletCreate) -> dict[str, bool]:
    try:
        upsert_wallet(
            payload.name,
            initial_balance=payload.initial_balance,
            is_active=payload.is_active,
            color=payload.color,
            icon=payload.icon,
            account_id=payload.account_id,
            exclude_from_balance=payload.exclude_from_balance,
            is_archived=payload.is_archived,
            sort_order=payload.sort_order,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    return {"saved": True}


@router.put("/wallets/{wallet_id}")
def update_wallet_endpoint(wallet_id: int, payload: WalletUpdate) -> dict[str, bool]:
    try:
        update_wallet(
            wallet_id,
            payload.initial_balance,
            payload.is_active,
            color=payload.color,
            icon=payload.icon,
            account_id=payload.account_id,
            exclude_from_balance=payload.exclude_from_balance,
            is_archived=payload.is_archived,
            sort_order=payload.sort_order,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    return {"updated": True}


@router.delete("/wallets/{wallet_id}")
def delete_wallet_endpoint(wallet_id: int) -> dict[str, bool]:
    try:
        ok = delete_wallet(wallet_id)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    if not ok:
        raise HTTPException(status_code=404, detail="Wallet not found.")
    return {"deleted": True}


@router.get("/rules")
def list_rules_endpoint() -> dict[str, Any]:
    return {"items": fetch_category_rules()}


@router.post("/rules")
def add_rule_endpoint(payload: RulePayload) -> dict[str, int]:
    try:
        rid = add_category_rule(
            payload.keyword,
            payload.target_category,
            match_type=payload.match_type,
            target_type=payload.target_type,
            priority=payload.priority,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    return {"id": rid}


@router.put("/rules/{rule_id}")
def update_rule_endpoint(rule_id: int, payload: RulePayload) -> dict[str, bool]:
    update_category_rule(
        rule_id,
        payload.keyword,
        payload.match_type,
        payload.target_category,
        payload.target_type,
        payload.priority,
    )
    return {"updated": True}


@router.delete("/rules/{rule_id}")
def delete_rule_endpoint(rule_id: int) -> dict[str, bool]:
    delete_category_rule(rule_id)
    return {"deleted": True}


@router.post("/rules/test")
def test_rule_endpoint(payload: RuleTestPayload) -> dict[str, Any]:
    return explain_categorization(payload.memo, payload.type)
