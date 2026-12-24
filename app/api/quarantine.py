"""FastAPI endpoints for Impulse Quarantine (24h cool-off planned purchases)."""

from __future__ import annotations

from typing import Any

from fastapi import APIRouter, Header, HTTPException, Query
from pydantic import BaseModel

from app.core.quarantine_service import (
    create_quarantined_item,
    delete_quarantined_item,
    dismiss_quarantined_item,
    list_quarantined_items,
    promote_quarantined_item,
)
from app.database import resolve_known_category

router = APIRouter(prefix="/api/quarantine", tags=["quarantine"])


class QuarantineCreateRequest(BaseModel):
    title: str
    amount: float
    category: str = "Others"
    wallet: str = "BCA"
    cool_off_hours: int = 24
    cool_off_until: str | None = None


@router.get("")
def get_quarantine_items(status: str | None = Query(default=None)) -> dict[str, Any]:
    items = list_quarantined_items(status=status)
    return {"items": items, "count": len(items)}


@router.post("")
def add_quarantine_item(payload: QuarantineCreateRequest) -> dict[str, Any]:
    try:
        cat = resolve_known_category(payload.category, tx_type="Expense")
        item = create_quarantined_item(
            title=payload.title,
            amount=payload.amount,
            category=cat,
            wallet=payload.wallet,
            cool_off_hours=payload.cool_off_hours,
            cool_off_until=payload.cool_off_until,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    return {"item": item}


@router.post("/{item_id}/promote")
def promote_item(
    item_id: int,
    force: bool = Query(default=False),
    idempotency_key: str | None = Header(default=None, alias="Idempotency-Key"),
) -> dict[str, Any]:
    try:
        return promote_quarantined_item(
            item_id=item_id, force=force, idempotency_key=idempotency_key
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.post("/{item_id}/dismiss")
def dismiss_item(item_id: int) -> dict[str, Any]:
    try:
        item = dismiss_quarantined_item(item_id)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    return {"item": item}


@router.delete("/{item_id}")
def remove_item(item_id: int) -> dict[str, bool]:
    if not delete_quarantined_item(item_id):
        raise HTTPException(status_code=404, detail="Quarantined item not found.")
    return {"deleted": True}
