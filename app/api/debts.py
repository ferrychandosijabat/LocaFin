"""FastAPI endpoints for debts, receivables, and linked payment recording."""

from __future__ import annotations

from typing import Any

from fastapi import APIRouter, Header, HTTPException, Query
from pydantic import BaseModel

from app.core.debts_service import (
    create_debt,
    delete_debt,
    get_debts_summary,
    list_debts,
    record_debt_payment,
    update_debt,
)

router = APIRouter(prefix="/api/debts", tags=["debts"])


class DebtCreateRequest(BaseModel):
    title: str
    debt_type: str
    principal_amount: float
    counterparty: str = ""
    remaining_amount: float | None = None
    due_date: str | None = None
    memo: str = ""
    color: str = "#0F766E"
    donot_use_wallet: bool = False
    created_at: str | None = None


class DebtUpdateRequest(BaseModel):
    title: str | None = None
    counterparty: str | None = None
    due_date: str | None = None
    memo: str | None = None
    color: str | None = None
    donot_use_wallet: bool | None = None


class DebtPaymentRequest(BaseModel):
    amount: float
    wallet: str
    paid_at: str | None = None
    note: str = ""
    link_to_transactions: bool = False
    category_override: str | None = None


@router.get("")
def get_debts(
    debt_type: str | None = Query(default=None),
    status: str | None = Query(default=None),
) -> dict[str, Any]:
    items = list_debts(debt_type=debt_type, status=status)
    return {"items": items, "summary": get_debts_summary()}


@router.post("")
def create_debt_endpoint(payload: DebtCreateRequest) -> dict[str, Any]:
    try:
        item = create_debt(**payload.model_dump())
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    return {"item": item, "summary": get_debts_summary()}


@router.put("/{debt_id}")
def update_debt_endpoint(debt_id: int, payload: DebtUpdateRequest) -> dict[str, Any]:
    updated = update_debt(debt_id, payload.model_dump(exclude_none=True))
    if updated is None:
        raise HTTPException(status_code=404, detail="Debt not found.")
    return {"item": updated}


@router.delete("/{debt_id}")
def remove_debt_endpoint(debt_id: int) -> dict[str, bool]:
    if not delete_debt(debt_id):
        raise HTTPException(status_code=404, detail="Debt not found.")
    return {"deleted": True}


@router.post("/{debt_id}/payments")
def record_payment_endpoint(
    debt_id: int,
    payload: DebtPaymentRequest,
    idempotency_key: str | None = Header(default=None, alias="Idempotency-Key"),
) -> dict[str, Any]:
    try:
        result = record_debt_payment(
            debt_id=debt_id,
            amount=payload.amount,
            wallet=payload.wallet,
            paid_at=payload.paid_at,
            note=payload.note,
            link_to_transactions=payload.link_to_transactions,
            category_override=payload.category_override,
            idempotency_key=idempotency_key,
        )
        result["summary"] = get_debts_summary()
        return result
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
