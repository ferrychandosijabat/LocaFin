"""Duplicate detection engine for staging rows before database commit."""

from __future__ import annotations

from datetime import datetime, timedelta
from pathlib import Path
from typing import Any

from rapidfuzz import fuzz

from app.database import (
    DEFAULT_DB_PATH,
    compute_fingerprint,
    get_connection,
    init_db,
    normalize_amount,
    parse_wallet_field,
)

STATUS_NEW = "✅ Baru"
STATUS_POTENTIAL_DUP = "⚠️ Potensi Duplikat"
STATUS_EXACT_DB = "⛔ Duplikat Persis"
STATUS_EXACT_BATCH = "⛔ Duplikat di File"


def _parse_iso(ts: str) -> datetime:
    for fmt in ("%Y-%m-%d %H:%M:%S", "%Y-%m-%d %H:%M", "%Y-%m-%d"):
        try:
            return datetime.strptime(ts.strip(), fmt)
        except ValueError:
            continue
    return datetime.fromisoformat(ts.strip())


def annotate_staging_rows(
    rows: list[dict[str, Any]],
    db_path: Path | str | None = None,
) -> list[dict[str, Any]]:
    """Annotate candidate staging rows with duplicate warnings without altering valid CSV batches."""
    resolved = db_path or DEFAULT_DB_PATH
    init_db(resolved)

    with get_connection(resolved) as conn:
        db_rows = conn.execute(
            """
            SELECT id, timestamp, type, amount, wallet_raw, source_wallet, memo, fingerprint
            FROM transactions
            """
        ).fetchall()

    existing_fps: set[str] = set()
    existing_records: list[dict[str, Any]] = []
    for r in db_rows:
        fp = r["fingerprint"]
        if fp:
            existing_fps.add(fp)
        existing_records.append(
            {
                "id": r["id"],
                "dt": _parse_iso(str(r["timestamp"])),
                "amount": float(r["amount"]),
                "wallet_raw": str(r["wallet_raw"]),
                "source_wallet": str(r["source_wallet"]),
                "memo": str(r["memo"] or ""),
            }
        )

    batch_fps: set[str] = set()
    annotated: list[dict[str, Any]] = []

    for row in rows:
        item = dict(row)
        tx_type = str(item["type"]).strip()
        ts_iso = str(item["timestamp"]).strip()
        wallet_norm, src_wallet, dst_wallet = parse_wallet_field(
            tx_type, str(item["wallet_raw"])
        )
        amount_norm = normalize_amount(tx_type, float(item["amount"]))
        memo = "" if item.get("memo") is None else str(item.get("memo"))
        fp = compute_fingerprint(ts_iso, amount_norm, wallet_norm, memo)

        item["wallet_raw"] = wallet_norm
        item["source_wallet"] = src_wallet
        item["target_wallet"] = dst_wallet
        item["amount"] = amount_norm
        item["memo"] = memo
        item["fingerprint"] = fp

        if fp in existing_fps:
            item["dup_status"] = STATUS_EXACT_DB
            item["dup_detail"] = "Identik dengan transaksi yang sudah tersimpan di database."
            item["is_duplicate"] = True
            item["approved"] = False
        elif fp in batch_fps:
            item["dup_status"] = STATUS_EXACT_BATCH
            item["dup_detail"] = "Duplikat persis dengan baris sebelumnya di file impor ini."
            item["is_duplicate"] = True
            item["approved"] = False
        else:
            cand_dt = _parse_iso(ts_iso)
            fuzzy_match = None
            for rec in existing_records:
                if abs(cand_dt - rec["dt"]) <= timedelta(days=1):
                    if abs(amount_norm - rec["amount"]) < 0.01:
                        if wallet_norm == rec["wallet_raw"] or src_wallet == rec["source_wallet"]:
                            fuzzy_match = rec
                            break

            if fuzzy_match is not None:
                sim_score = 0
                if memo.strip() and fuzzy_match["memo"].strip():
                    sim_score = int(
                        round(
                            fuzz.WRatio(memo.strip().lower(), fuzzy_match["memo"].strip().lower())
                        )
                    )
                score_note = f", kemiripan memo {sim_score}%" if sim_score else ""
                item["dup_status"] = STATUS_POTENTIAL_DUP
                item["dup_detail"] = (
                    f"Mirip transaksi #{fuzzy_match['id']} ({fuzzy_match['dt'].strftime('%d/%m/%Y %H:%M')}, "
                    f"{fuzzy_match['wallet_raw']}{score_note})"
                )
                item["is_duplicate"] = True
                item["approved"] = True
            else:
                item["dup_status"] = STATUS_NEW
                item["dup_detail"] = ""
                item["is_duplicate"] = False
                item["approved"] = True

        batch_fps.add(fp)
        annotated.append(item)

    return annotated
