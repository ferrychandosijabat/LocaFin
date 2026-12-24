"""Rule-based and fuzzy historical auto-categorization engine (100% local)."""

from __future__ import annotations

import re
from pathlib import Path
from typing import Any

from rapidfuzz import fuzz

from app.database import DEFAULT_DB_PATH, fetch_category_rules, get_connection, init_db

FUZZY_THRESHOLD = 80


def explain_categorization(
    memo: str | None,
    tx_type: str,
    db_path: Path | str | None = None,
) -> dict[str, Any]:
    """Categorize a transaction and explain which rule or historical match triggered."""
    resolved = db_path or DEFAULT_DB_PATH
    init_db(resolved)

    if tx_type == "Transfer":
        return {"category": "Transfer", "method": "transfer_default", "detail": "Type = Transfer"}

    memo_norm = (memo or "").strip()
    if not memo_norm:
        return {"category": "Others", "method": "fallback", "detail": "Empty memo"}

    memo_lower = memo_norm.lower()
    rules = fetch_category_rules(resolved)

    for rule in rules:
        target_type = rule.get("target_type")
        if target_type and target_type != tx_type:
            continue

        keyword = str(rule["keyword"])
        match_type = rule.get("match_type") or "contains"
        matched = False
        if match_type == "regex":
            try:
                matched = bool(re.search(keyword, memo_norm, flags=re.IGNORECASE))
            except re.error:
                matched = keyword.lower() in memo_lower
        else:
            matched = keyword.lower() in memo_lower

        if matched:
            return {
                "category": rule["target_category"],
                "method": f"rule:{match_type}",
                "detail": f"Keyword '{keyword}' (priority {rule['priority']})",
            }

    # Fuzzy match against previously confirmed transactions of the same type
    with get_connection(resolved) as conn:
        hist_rows = conn.execute(
            """
            SELECT DISTINCT memo, category
            FROM transactions
            WHERE type = ? AND TRIM(memo) != '' AND category != 'Others'
            """,
            (tx_type,),
        ).fetchall()

    best_score = 0.0
    best_cat: str | None = None
    best_memo = ""
    for row in hist_rows:
        hist_memo = str(row["memo"]).strip()
        hist_lower = hist_memo.lower()
        score = max(
            fuzz.WRatio(memo_lower, hist_lower),
            fuzz.token_set_ratio(memo_lower, hist_lower),
        )
        if score > best_score:
            best_score = score
            best_cat = str(row["category"])
            best_memo = hist_memo

    if best_cat and best_score >= FUZZY_THRESHOLD:
        return {
            "category": best_cat,
            "method": "fuzzy_history",
            "detail": f"Matched '{best_memo}' ({best_score:.0f}%)",
        }

    return {"category": "Others", "method": "fallback", "detail": "No rule or fuzzy match"}


def categorize_transaction(
    memo: str | None,
    tx_type: str,
    db_path: Path | str | None = None,
) -> str:
    """Return the predicted category for a transaction using local rules and fuzzy history."""
    return str(explain_categorization(memo, tx_type, db_path=db_path)["category"])
