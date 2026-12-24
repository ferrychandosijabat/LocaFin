"""FastAPI endpoints for savings Goals (ONGOING / ACHIEVED)."""

from __future__ import annotations

from typing import Any

from fastapi import APIRouter, HTTPException, Query
from pydantic import BaseModel

from app.core.goals_service import (
    contribute_to_goal,
    create_goal,
    delete_goal,
    list_goals,
    update_goal,
)

router = APIRouter(prefix="/api/goals", tags=["goals"])


class GoalCreateRequest(BaseModel):
    name: str
    target_amount: float
    current_amount: float = 0.0
    target_date: str | None = None
    color: str = "#0F766E"
    currency: str = "IDR"
    account_id: int = 1
    memo: str = ""


class GoalUpdateRequest(BaseModel):
    name: str | None = None
    target_amount: float | None = None
    current_amount: float | None = None
    target_date: str | None = None
    color: str | None = None
    currency: str | None = None
    account_id: int | None = None
    status: str | None = None
    memo: str | None = None


class GoalContributeRequest(BaseModel):
    amount: float


@router.get("")
def get_goals(
    status: str | None = Query(default=None),
    account_id: int | None = Query(default=None),
) -> dict[str, Any]:
    items = list_goals(status=status, account_id=account_id)
    return {"items": items, "count": len(items)}


@router.post("")
def create_goal_endpoint(payload: GoalCreateRequest) -> dict[str, Any]:
    try:
        item = create_goal(**payload.model_dump())
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    return {"item": item}


@router.put("/{goal_id}")
def update_goal_endpoint(goal_id: int, payload: GoalUpdateRequest) -> dict[str, Any]:
    try:
        item = update_goal(goal_id, payload.model_dump(exclude_none=True))
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    if item is None:
        raise HTTPException(status_code=404, detail="Goal not found.")
    return {"item": item}


@router.post("/{goal_id}/contribute")
def contribute_goal_endpoint(goal_id: int, payload: GoalContributeRequest) -> dict[str, Any]:
    try:
        item = contribute_to_goal(goal_id, payload.amount)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    if item is None:
        raise HTTPException(status_code=404, detail="Goal not found.")
    return {"item": item}


@router.delete("/{goal_id}")
def delete_goal_endpoint(goal_id: int) -> dict[str, bool]:
    if not delete_goal(goal_id):
        raise HTTPException(status_code=404, detail="Goal not found.")
    return {"deleted": True}
