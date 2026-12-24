"""Unit tests for Rupiah/date regexes, offline receipt OCR (<3s), and PDF bank parsers."""

from __future__ import annotations

from io import BytesIO
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

from app.core.deduplicator import STATUS_POTENTIAL_DUP, annotate_staging_rows
from app.database import init_db, insert_transactions
from app.parsers import bca_statement_parser, seabank_statement_parser
from app.parsers.ocr_engine import parse_receipt_image, warmup_ocr
from app.parsers.pdf_parser import parse_pdf_statement
from app.parsers.receipt_regex import extract_datetime_id, parse_rupiah_amount


def test_parse_rupiah_amount_variants() -> None:
    assert parse_rupiah_amount("Rp 50.000") == 50000.0
    assert parse_rupiah_amount("IDR 50,000.00") == 50000.0
    assert parse_rupiah_amount("Rp 1.400.000,00") == 1400000.0
    assert parse_rupiah_amount("Rp189.200,-") == 189200.0
    assert parse_rupiah_amount("379.00") == 379.0


def test_extract_datetime_id_formats() -> None:
    assert extract_datetime_id("18 Des 2026 20:05 WIB") == "2026-12-18 20:05:00"
    assert extract_datetime_id("18/12/2026 20:05") == "2026-12-18 20:05:00"
    assert extract_datetime_id("18 Desember 2026, 08:15") == "2026-12-18 08:15:00"


def test_offline_receipt_ocr_under_3_seconds_and_dup_warning(tmp_path: Path) -> None:
    db_path = tmp_path / "ocr_test.db"
    init_db(db_path)

    # Insert an existing SeaBank Rp 22.000 transaction on the same day to verify duplicate flagging
    insert_transactions(
        [
            {
                "timestamp": "2026-12-18 14:00:00",
                "type": "Expense",
                "category": "Makan",
                "amount": -22000.0,
                "currency": "IDR",
                "memo": "Tianlala Outlet",
                "wallet_raw": "SeaBank",
            }
        ],
        source_file="seed",
        db_path=db_path,
    )

    # Create high-contrast synthetic Indonesian QRIS receipt PNG
    img = Image.new("RGB", (900, 620), color="white")
    draw = ImageDraw.Draw(img)
    try:
        font = ImageFont.truetype("arial.ttf", 32)
    except OSError:
        font = ImageFont.load_default()

    lines = [
        "TRANSAKSI BERHASIL",
        "SeaBank",
        "18 Des 2026 20:05",
        "Merchant: Tianlala Da Hong Pao",
        "Biaya Admin: Rp 0",
        "Total Bayar: Rp 22.000",
    ]
    y = 40
    for ln in lines:
        draw.text((50, y), ln, fill="black", font=font)
        y += 75

    buf = BytesIO()
    img.save(buf, format="PNG")
    png_bytes = buf.getvalue()

    warmup_ocr()
    rows, info = parse_receipt_image(
        png_bytes, source_name="struk_qris.png", default_wallet="BCA", db_path=db_path
    )

    assert info["elapsed_ms"] < 3000.0
    assert len(rows) == 1
    row = rows[0]
    assert row["amount"] == -22000.0
    assert row["wallet_raw"] == "SeaBank"
    assert row["category"] == "Makan"
    assert row["timestamp"].startswith("2026-12-18 20:05")

    annotated = annotate_staging_rows(rows, db_path=db_path)
    assert annotated[0]["dup_status"] == STATUS_POTENTIAL_DUP


def test_bca_and_seabank_statement_parsers() -> None:
    bca_text = """
    PT BANK CENTRAL ASIA TBK
    MUTASI REKENING
    PERIODE : DESEMBER 2026
    01/12 SALDO AWAL 5.000.000,00
    02/12 QRIS TIANLALA 22.000,00 DB 4.978.000,00
    05/12 TRANSFER MASUK ULOS 580.000,00 CR 5.558.000,00
    """
    assert bca_statement_parser.can_parse(bca_text)
    bca_rows = bca_statement_parser.parse_statement(bca_text)
    assert len(bca_rows) == 2
    assert bca_rows[0]["type"] == "Expense" and bca_rows[0]["amount"] == -22000.0
    assert bca_rows[1]["type"] == "Income" and bca_rows[1]["amount"] == 580000.0

    sb_text = """
    SeaBank Indonesia
    18 Des 2026 00:00 Bunga Tabungan +379.00
    18 Des 2026 20:05 Bayar QRIS Pangsit -189.200
    """
    assert seabank_statement_parser.can_parse(sb_text)
    sb_rows = seabank_statement_parser.parse_statement(sb_text)
    assert len(sb_rows) == 2
    assert sb_rows[0]["type"] == "Income" and sb_rows[0]["amount"] == 379.0
    assert sb_rows[1]["type"] == "Expense" and sb_rows[1]["amount"] == -189200.0


def test_scanned_pdf_ocr_fallback(tmp_path: Path) -> None:
    db_path = tmp_path / "pdf_test.db"
    init_db(db_path)

    # Render an image-only PDF (zero embedded text) to test pdfplumber -> OCR fallback
    img = Image.new("RGB", (900, 620), color="white")
    draw = ImageDraw.Draw(img)
    try:
        font = ImageFont.truetype("arial.ttf", 32)
    except OSError:
        font = ImageFont.load_default()

    y = 40
    for ln in [
        "TRANSAKSI BERHASIL",
        "myBCA",
        "16 Des 2026 09:35",
        "Merchant: Grab Car Rawa Buaya",
        "Total Bayar: Rp 15.000",
    ]:
        draw.text((50, y), ln, fill="black", font=font)
        y += 80

    pdf_path = tmp_path / "scanned_receipt.pdf"
    img.save(pdf_path, "PDF", resolution=150.0)

    warmup_ocr()
    rows, meta = parse_pdf_statement(pdf_path, source_name="scanned_receipt.pdf", db_path=db_path)
    assert meta["used_ocr_fallback"] is True
    assert len(rows) == 1
    assert rows[0]["amount"] == -15000.0
    assert rows[0]["wallet_raw"] == "BCA"
    assert rows[0]["category"] == "Transportasi"
