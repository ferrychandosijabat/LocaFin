"""FastAPI endpoints for monthly category budgets."""

from __future__ import annotations

from datetime import datetime
from typing import Any

from fastapi import APIRouter, HTTPException, Query
from pydantic import BaseModel

from app.core.budgets_service import (
    copy_previous_month_budgets,
    delete_category_budget,
    get_monthly_budget_status,
    upsert_category_budget,
)
from app.database import (
    fetch_category_styles,
    fetch_known_categories,
    resolve_known_category,
)

router = APIRouter(prefix="/api/budgets", tags=["budgets"])


class BudgetUpsertRequest(BaseModel):
    category: str
    month_key: str
    limit_amount: float
    rollover_enabled: bool = False
    name: str = ""
    color: str = "#0F766E"
    period: str = "MONTHLY"
    day_of_month: int = 1
    is_fix_spending: bool = False


class BudgetCopyPreviousRequest(BaseModel):
    month_key: str
    enable_rollover: bool | None = None
    overwrite: bool = False


@router.get("")
def get_budgets(month: str | None = Query(default=None)) -> dict[str, Any]:
    mk = month or datetime.now().strftime("%Y-%m")
    try:
        res = get_monthly_budget_status(mk)
        res["categories"] = fetch_known_categories(include_transfer=False)
        res["category_styles"] = fetch_category_styles()
        return res
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.post("")
def upsert_budget(payload: BudgetUpsertRequest) -> dict[str, Any]:
    try:
        resolved_cat = resolve_known_category(payload.category, tx_type="Expense")
        item = upsert_category_budget(
            category=resolved_cat,
            month_key=payload.month_key,
            limit_amount=payload.limit_amount,
            rollover_enabled=payload.rollover_enabled,
            name=payload.name,
            color=payload.color,
            period=payload.period,
            day_of_month=payload.day_of_month,
            is_fix_spending=payload.is_fix_spending,
        )
        status = get_monthly_budget_status(payload.month_key)
        status["categories"] = fetch_known_categories(include_transfer=False)
        status["category_styles"] = fetch_category_styles()
        return {"item": item, "status": status}
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.post("/copy-previous")
def copy_previous_budgets(payload: BudgetCopyPreviousRequest) -> dict[str, Any]:
    try:
        copy_res = copy_previous_month_budgets(
            target_month_key=payload.month_key,
            rollover_override=payload.enable_rollover,
            overwrite=payload.overwrite,
        )
        status = get_monthly_budget_status(payload.month_key)
        status["categories"] = fetch_known_categories(include_transfer=False)
        status["category_styles"] = fetch_category_styles()
        return {**copy_res, "status": status}
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.delete("/{budget_id}")
def delete_budget(budget_id: int) -> dict[str, bool]:
    if not delete_category_budget(budget_id):
        raise HTTPException(status_code=404, detail="Budget not found.")
    return {"deleted": True}
