"""Modular PDF bank e-statement parser with automatic offline OCR fallback for scanned PDFs."""

from __future__ import annotations

import re
from io import BytesIO
from pathlib import Path
from typing import Any

import pdfplumber

from app.core.categorizer import categorize_transaction
from app.database import DEFAULT_DB_PATH, compute_fingerprint, normalize_amount, parse_wallet_field
from app.parsers import bca_statement_parser, bni_statement_parser, seabank_statement_parser
from app.parsers.csv_handler import format_csv_datetime
from app.parsers.ocr_engine import extract_text_from_image
from app.parsers.receipt_regex import extract_receipt_fields


def _dispatch_statement_text(
    text: str,
    tables: list[list[list[str | None]]],
    default_wallet: str,
) -> tuple[list[dict[str, Any]], str]:
    if bca_statement_parser.can_parse(text):
        return bca_statement_parser.parse_statement(text, tables=tables), "BCA e-Statement"
    if seabank_statement_parser.can_parse(text):
        return seabank_statement_parser.parse_statement(text, tables=tables), "SeaBank e-Statement"
    if bni_statement_parser.can_parse(text):
        return bni_statement_parser.parse_statement(text, tables=tables, default_wallet="BNI"), "BNI e-Statement"
    return (
        bni_statement_parser.parse_statement(text, tables=tables, default_wallet=default_wallet),
        "Generic Bank Statement",
    )


def parse_pdf_statement(
    pdf_input: bytes | str | Path,
    source_name: str = "statement.pdf",
    default_wallet: str = "BCA",
    db_path: Path | str | None = None,
) -> tuple[list[dict[str, Any]], dict[str, Any]]:
    """Parse a digital or scanned PDF bank statement into normalized staging transaction rows."""
    resolved_db = db_path or DEFAULT_DB_PATH
    pdf_source: Any = BytesIO(pdf_input) if isinstance(pdf_input, (bytes, bytearray)) else pdf_input

    all_text_parts: list[str] = []
    all_tables: list[list[list[str | None]]] = []
    used_ocr = False

    with pdfplumber.open(pdf_source) as pdf:
        for page in pdf.pages:
            page_text = page.extract_text() or ""
            all_text_parts.append(page_text)
            page_tables = page.extract_tables() or []
            all_tables.extend(page_tables)

        combined_text = "\n".join(all_text_parts).strip()
        alnum_count = len(re.findall(r"[A-Za-z0-9]", combined_text))

        # Scanned PDF automatic fallback -> render each page and run local OCR
        if alnum_count < 30:
            used_ocr = True
            ocr_pages: list[str] = []
            for page in pdf.pages:
                pil_img = page.to_image(resolution=200).original
                ocr_res = extract_text_from_image(pil_img)
                if ocr_res["raw_text"]:
                    ocr_pages.append(ocr_res["raw_text"])
            combined_text = "\n".join(ocr_pages).strip()

    raw_rows, parser_used = _dispatch_statement_text(combined_text, all_tables, default_wallet)

    # If scanned PDF is a single receipt rather than tabular mutasi, fallback to receipt extractor
    if not raw_rows and combined_text:
        fields = extract_receipt_fields(combined_text.splitlines(), default_wallet=default_wallet)
        if abs(float(fields["amount"])) > 0:
            raw_rows = [fields]
            parser_used = "Scanned PDF Receipt OCR"

    normalized: list[dict[str, Any]] = []
    for item in raw_rows:
        tx_type = item["type"]
        wallet_norm, src_wallet, dst_wallet = parse_wallet_field(tx_type, item["wallet_raw"])
        amount_norm = normalize_amount(tx_type, float(item["amount"]))
        memo = item.get("memo") or ""
        ts_iso = item["timestamp"]
        category = (
            "Transfer"
            if tx_type == "Transfer"
            else categorize_transaction(memo, tx_type, db_path=resolved_db)
        )
        fp = compute_fingerprint(ts_iso, amount_norm, wallet_norm, memo)
        normalized.append(
            {
                "timestamp": ts_iso,
                "date_display": format_csv_datetime(ts_iso),
                "type": tx_type,
                "category": category,
                "amount": amount_norm,
                "currency": item.get("currency") or "IDR",
                "memo": memo,
                "wallet_raw": wallet_norm,
                "source_wallet": src_wallet,
                "target_wallet": dst_wallet,
                "source_file": source_name,
                "fingerprint": fp,
            }
        )

    meta = {
        "parser_used": parser_used,
        "used_ocr_fallback": used_ocr,
        "row_count": len(normalized),
    }
    return normalized, meta
