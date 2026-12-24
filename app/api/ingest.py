"""FastAPI endpoints for multi-format ingest (CSV, PDF, mobile OCR) and staging commit."""

from __future__ import annotations

from pathlib import Path
from typing import Any

from fastapi import APIRouter, File, Form, HTTPException, UploadFile
from pydantic import BaseModel

from app.core.deduplicator import annotate_staging_rows
from app.database import DEFAULT_UPLOADS_DIR, insert_transactions
from app.parsers.csv_handler import parse_csv_content, parse_csv_datetime
from app.parsers.ocr_engine import parse_receipt_image
from app.parsers.pdf_parser import parse_pdf_statement

REFERENCE_CSV_PATH = Path("CSV_2026_12_18_09_00_15.csv")

router = APIRouter(prefix="/api/ingest", tags=["ingest"])


class StagingCommitRow(BaseModel):
    date_display: str
    type: str
    category: str = ""
    amount: float
    currency: str = "IDR"
    memo: str = ""
    wallet_raw: str
    source_file: str = "staging"
    approved: bool = True


class StagingCommitRequest(BaseModel):
    rows: list[StagingCommitRow]
    source_type: str = "staging"


@router.post("/ocr")
async def ingest_ocr_image(
    file: UploadFile = File(...),
    default_wallet: str = Form(default="BCA"),
    save_archive: bool = Form(default=False),
) -> dict[str, Any]:
    """Dedicated mobile camera/gallery OCR endpoint returning annotated staging rows."""
    raw_bytes = await file.read()
    filename = file.filename or "mobile_receipt.jpg"

    if save_archive:
        DEFAULT_UPLOADS_DIR.mkdir(parents=True, exist_ok=True)
        (DEFAULT_UPLOADS_DIR / Path(filename).name).write_bytes(raw_bytes)

    try:
        rows, ocr_info = parse_receipt_image(
            raw_bytes,
            source_name=filename,
            default_wallet=default_wallet,
        )
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"OCR parsing failed: {exc}") from exc

    annotated = annotate_staging_rows(rows)
    return {
        "items": annotated,
        "telemetry": {
            "filename": filename,
            "engine": ocr_info.get("engine"),
            "elapsed_ms": ocr_info.get("elapsed_ms"),
            "raw_text": ocr_info.get("raw_text"),
        },
    }


@router.post("/parse")
async def ingest_multi_files(
    files: list[UploadFile] = File(...),
    default_wallet: str = Form(default="BCA"),
    save_archive: bool = Form(default=False),
) -> dict[str, Any]:
    """Parse multiple CSV, PDF, or receipt image files into staging review rows."""
    staged: list[dict[str, Any]] = []
    summaries: list[str] = []

    for uf in files:
        raw_bytes = await uf.read()
        filename = uf.filename or "upload"
        ext = Path(filename).suffix.lower()

        if save_archive:
            DEFAULT_UPLOADS_DIR.mkdir(parents=True, exist_ok=True)
            (DEFAULT_UPLOADS_DIR / Path(filename).name).write_bytes(raw_bytes)

        try:
            if ext == ".csv":
                rows = parse_csv_content(raw_bytes, source_name=filename)
                staged.extend(rows)
                summaries.append(f"CSV {filename}: {len(rows)} baris")
            elif ext == ".pdf":
                rows, meta = parse_pdf_statement(
                    raw_bytes,
                    source_name=filename,
                    default_wallet=default_wallet,
                )
                staged.extend(rows)
                summaries.append(f"PDF {filename} ({meta['parser_used']}): {len(rows)} baris")
            elif ext in (".png", ".jpg", ".jpeg"):
                rows, ocr_info = parse_receipt_image(
                    raw_bytes,
                    source_name=filename,
                    default_wallet=default_wallet,
                )
                staged.extend(rows)
                summaries.append(
                    f"OCR {filename} ({ocr_info['elapsed_ms']:.0f} ms): {len(rows)} baris"
                )
            else:
                raise HTTPException(
                    status_code=400, detail=f"Unsupported file type: {filename}"
                )
        except HTTPException:
            raise
        except Exception as exc:
            raise HTTPException(status_code=400, detail=f"Error parsing {filename}: {exc}") from exc

    annotated = annotate_staging_rows(staged)
    return {"items": annotated, "summaries": summaries}


@router.post("/reference")
def load_reference_csv_to_staging() -> dict[str, Any]:
    """Convenience endpoint to load CSV_2026_12_18_09_00_15.csv into staging."""
    if not REFERENCE_CSV_PATH.exists():
        raise HTTPException(status_code=404, detail="Reference CSV not found in workspace.")
    rows = parse_csv_content(
        REFERENCE_CSV_PATH.read_bytes(), source_name=REFERENCE_CSV_PATH.name
    )
    annotated = annotate_staging_rows(rows)
    return {
        "items": annotated,
        "summaries": [f"CSV {REFERENCE_CSV_PATH.name}: {len(annotated)} baris"],
    }


@router.post("/commit")
def commit_staging_rows(payload: StagingCommitRequest) -> dict[str, Any]:
    """Commit approved staging rows into SQLite."""
    approved_rows = [r for r in payload.rows if r.approved]
    if not approved_rows:
        return {"inserted": 0, "skipped": 0}

    to_insert: list[dict[str, Any]] = []
    for idx, r in enumerate(approved_rows, start=1):
        try:
            ts_iso = parse_csv_datetime(r.date_display)
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=f"Row {idx}: {exc}") from exc

        to_insert.append(
            {
                "timestamp": ts_iso,
                "type": r.type.strip(),
                "category": r.category.strip(),
                "amount": float(r.amount),
                "currency": (r.currency or "IDR").strip(),
                "memo": r.memo or "",
                "wallet_raw": r.wallet_raw.strip(),
                "source_file": r.source_file or "staging",
            }
        )

    src_names = ", ".join(sorted({row["source_file"] for row in to_insert}))
    try:
        inserted, skipped = insert_transactions(
            to_insert,
            source_file=src_names,
            source_type=payload.source_type,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    return {"inserted": inserted, "skipped": skipped}
