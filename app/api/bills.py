"""FastAPI endpoints for recurring bills and one-tap bill payment."""

from __future__ import annotations

from datetime import date
from typing import Any

from fastapi import APIRouter, Header, HTTPException, Query
from pydantic import BaseModel

from app.core.bills_service import (
    create_recurring_bill,
    delete_recurring_bill,
    generate_future_bill_occurrences,
    get_upcoming_bills,
    list_recurring_bills,
    pay_recurring_bill,
    update_recurring_bill,
)
from app.core.analytics import _compute_period_bounds
from app.database import fetch_known_categories, get_preferences, resolve_known_category

router = APIRouter(prefix="/api/bills", tags=["bills"])


class BillCreateRequest(BaseModel):
    title: str
    category: str
    wallet: str
    amount: float
    frequency: str = "MONTHLY"
    due_day: int = 1
    next_due_date: str
    auto_remind_days: int = 3
    is_active: bool = True
    future_preview_enabled: bool = True


class BillUpdateRequest(BaseModel):
    title: str | None = None
    category: str | None = None
    wallet: str | None = None
    amount: float | None = None
    frequency: str | None = None
    due_day: int | None = None
    next_due_date: str | None = None
    auto_remind_days: int | None = None
    is_active: bool | None = None
    future_preview_enabled: bool | None = None


class BillPayRequest(BaseModel):
    paid_at: str | None = None
    amount_override: float | None = None
    wallet_override: str | None = None
    memo_override: str | None = None
    debt_id: int | None = None


@router.get("")
def get_bills(
    upcoming_only: bool = Query(default=False),
    active_only: bool = Query(default=False),
    ref_date: str | None = Query(default=None),
) -> dict[str, Any]:
    ref_dt = date.fromisoformat(ref_date) if ref_date else date.today()
    if upcoming_only:
        items = get_upcoming_bills(reference_date=ref_dt)
    else:
        items = list_recurring_bills(active_only=active_only, reference_date=ref_dt)
    return {
        "items": items,
        "count": len(items),
        "categories": fetch_known_categories(include_transfer=False),
    }


@router.get("/future-preview")
def get_future_bills_preview(
    month: str | None = Query(default=None),
    ref_date: str | None = Query(default=None),
) -> dict[str, Any]:
    mk = month or date.today().strftime("%Y-%m")
    prefs = get_preferences()
    start_d, end_d = _compute_period_bounds(mk, int(prefs.get("first_day_of_month", 1)))
    ref_dt = date.fromisoformat(ref_date) if ref_date else date.today()
    items = generate_future_bill_occurrences(start_d, end_d, reference_date=ref_dt)
    return {"month_key": mk, "items": items, "count": len(items)}


@router.post("")
def create_bill(payload: BillCreateRequest) -> dict[str, Any]:
    try:
        data = payload.model_dump()
        data["category"] = resolve_known_category(data["category"], tx_type="Expense")
        item = create_recurring_bill(**data)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    return {"item": item}


@router.put("/{bill_id}")
def update_bill(bill_id: int, payload: BillUpdateRequest) -> dict[str, Any]:
    try:
        fields = payload.model_dump(exclude_none=True)
        if "category" in fields:
            fields["category"] = resolve_known_category(
                str(fields["category"]), tx_type="Expense"
            )
        updated = update_recurring_bill(bill_id, fields)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    if updated is None:
        raise HTTPException(status_code=404, detail="Recurring bill not found.")
    return {"item": updated}


@router.delete("/{bill_id}")
def remove_bill(bill_id: int) -> dict[str, bool]:
    if not delete_recurring_bill(bill_id):
        raise HTTPException(status_code=404, detail="Recurring bill not found.")
    return {"deleted": True}


@router.post("/{bill_id}/pay")
def pay_bill(
    bill_id: int,
    payload: BillPayRequest | None = None,
    idempotency_key: str | None = Header(default=None, alias="Idempotency-Key"),
) -> dict[str, Any]:
    req = payload or BillPayRequest()
    try:
        return pay_recurring_bill(
            bill_id=bill_id,
            paid_at=req.paid_at,
            amount_override=req.amount_override,
            wallet_override=req.wallet_override,
            memo_override=req.memo_override,
            debt_id=req.debt_id,
            idempotency_key=idempotency_key,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
