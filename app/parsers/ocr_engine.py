"""100% offline local OCR engine using OpenCV preprocessing + RapidOCR (PaddleOCR ONNX)."""

from __future__ import annotations

import shutil
import time
from io import BytesIO
from pathlib import Path
from typing import Any

import numpy as np
from PIL import Image

from app.core.categorizer import categorize_transaction
from app.database import DEFAULT_DB_PATH, compute_fingerprint, parse_wallet_field
from app.parsers.csv_handler import format_csv_datetime
from app.parsers.receipt_regex import extract_receipt_fields

_RAPID_OCR_INSTANCE: Any = None


def _get_cv2() -> Any:
    """Lazy-import OpenCV so serverless environments without libxcb.so.1 can still boot."""
    try:
        import cv2  # type: ignore[import-not-found]
    except ImportError as exc:
        raise RuntimeError(
            "OpenCV (cv2) tidak tersedia di runtime server ini (shared library grafis tidak terpasang). "
            "Gunakan mode lokal (laptop) untuk OCR struk, atau unggah CSV/PDF teks."
        ) from exc
    return cv2


def _get_rapid_ocr() -> Any:
    """Lazy-load and cache RapidOCR ONNX model weights in memory."""
    global _RAPID_OCR_INSTANCE
    if _RAPID_OCR_INSTANCE is None:
        from rapidocr_onnxruntime import RapidOCR

        _RAPID_OCR_INSTANCE = RapidOCR()
    return _RAPID_OCR_INSTANCE


def warmup_ocr() -> None:
    """Pre-initialize the local OCR engine."""
    try:
        _get_rapid_ocr()
    except Exception:
        pass


def _decode_to_bgr(image_input: bytes | str | Path | Image.Image) -> np.ndarray:
    cv2 = _get_cv2()
    if isinstance(image_input, Image.Image):
        rgb = np.array(image_input.convert("RGB"))
        return cv2.cvtColor(rgb, cv2.COLOR_RGB2BGR)
    if isinstance(image_input, (str, Path)):
        pil_img = Image.open(image_input).convert("RGB")
        return cv2.cvtColor(np.array(pil_img), cv2.COLOR_RGB2BGR)
    if isinstance(image_input, (bytes, bytearray)):
        pil_img = Image.open(BytesIO(image_input)).convert("RGB")
        return cv2.cvtColor(np.array(pil_img), cv2.COLOR_RGB2BGR)
    raise TypeError(f"Unsupported image input type: {type(image_input)}")


def _deskew_image(gray: np.ndarray) -> np.ndarray:
    """Correct slight receipt tilt angles (> 1 deg and < 45 deg)."""
    cv2 = _get_cv2()
    edges = cv2.Canny(gray, 50, 150)
    coords = np.column_stack(np.where(edges > 0))
    if len(coords) < 50:
        return gray
    rect = cv2.minAreaRect(coords)
    angle = rect[-1]
    if angle < -45:
        angle = -(90 + angle)
    else:
        angle = -angle
    if abs(angle) <= 1.0 or abs(angle) >= 45.0:
        return gray
    h, w = gray.shape[:2]
    center = (w // 2, h // 2)
    mat = cv2.getRotationMatrix2D(center, angle, 1.0)
    return cv2.warpAffine(
        gray, mat, (w, h), flags=cv2.INTER_CUBIC, borderMode=cv2.BORDER_REPLICATE
    )


def preprocess_receipt_image(img_bgr: np.ndarray, mode: str = "neural") -> np.ndarray:
    """Preprocess receipt/screenshot using OpenCV (resize, deskew, denoise, CLAHE or binary)."""
    cv2 = _get_cv2()
    h, w = img_bgr.shape[:2]
    max_dim = max(h, w)
    if w < 900:
        scale = min(2.0, 1000.0 / max(w, 1))
        img_bgr = cv2.resize(img_bgr, None, fx=scale, fy=scale, interpolation=cv2.INTER_CUBIC)
    elif max_dim > 2200:
        scale = 2200.0 / max_dim
        img_bgr = cv2.resize(img_bgr, None, fx=scale, fy=scale, interpolation=cv2.INTER_AREA)

    gray = cv2.cvtColor(img_bgr, cv2.COLOR_BGR2GRAY)
    gray = _deskew_image(gray)

    if mode == "binary":
        blurred = cv2.GaussianBlur(gray, (3, 3), 0)
        return cv2.adaptiveThreshold(
            blurred, 255, cv2.ADAPTIVE_THRESH_GAUSSIAN_C, cv2.THRESH_BINARY, 31, 11
        )

    # Primary neural OCR pass: CLAHE contrast enhancement preserves anti-aliased UI fonts
    denoised = cv2.GaussianBlur(gray, (3, 3), 0)
    clahe = cv2.createCLAHE(clipLimit=2.0, tileGridSize=(8, 8))
    enhanced = clahe.apply(denoised)
    return cv2.cvtColor(enhanced, cv2.COLOR_GRAY2BGR)


def _run_rapidocr(img: np.ndarray) -> list[str]:
    ocr = _get_rapid_ocr()
    result, _ = ocr(img)
    if not result:
        return []
    # Sort top-to-bottom by bounding box top Y, then left X
    ordered = sorted(result, key=lambda item: (min(pt[1] for pt in item[0]), min(pt[0] for pt in item[0])))
    lines = [str(item[1]).strip() for item in ordered if len(item) >= 2 and str(item[1]).strip()]
    return lines


def _run_tesseract_fallback(img: np.ndarray) -> list[str]:
    if not shutil.which("tesseract"):
        return []
    import pytesseract

    text = pytesseract.image_to_string(img, lang="ind+eng")
    return [ln.strip() for ln in text.splitlines() if ln.strip()]


def extract_text_from_image(
    image_input: bytes | str | Path | Image.Image,
) -> dict[str, Any]:
    """Run local OCR on an image and return extracted text lines and timing telemetry."""
    t0 = time.perf_counter()
    bgr = _decode_to_bgr(image_input)
    engine_used = "rapidocr-onnxruntime"
    lines: list[str] = []

    try:
        cv2 = _get_cv2()
        neural_img = preprocess_receipt_image(bgr, mode="neural")
        lines = _run_rapidocr(neural_img)
        if sum(len(ln) for ln in lines) < 10:
            binary_img = preprocess_receipt_image(bgr, mode="binary")
            binary_bgr = cv2.cvtColor(binary_img, cv2.COLOR_GRAY2BGR)
            lines_bin = _run_rapidocr(binary_bgr)
            if sum(len(ln) for ln in lines_bin) > sum(len(ln) for ln in lines):
                lines = lines_bin
    except Exception:
        engine_used = "pytesseract"
        binary_img = preprocess_receipt_image(bgr, mode="binary")
        lines = _run_tesseract_fallback(binary_img)

    elapsed_ms = round((time.perf_counter() - t0) * 1000.0, 1)
    return {
        "raw_text": "\n".join(lines),
        "lines": lines,
        "elapsed_ms": elapsed_ms,
        "engine": engine_used,
    }


def parse_receipt_image(
    image_input: bytes | str | Path | Image.Image,
    source_name: str = "receipt_image",
    default_wallet: str = "BCA",
    db_path: Path | str | None = None,
) -> tuple[list[dict[str, Any]], dict[str, Any]]:
    """Parse a receipt/QRIS/transfer screenshot into a normalized staging transaction row."""
    resolved_db = db_path or DEFAULT_DB_PATH
    ocr_info = extract_text_from_image(image_input)
    lines = ocr_info["lines"]

    fields = extract_receipt_fields(lines, default_wallet=default_wallet)
    tx_type = fields["type"]
    wallet_norm, src_wallet, dst_wallet = parse_wallet_field(tx_type, fields["wallet_raw"])
    memo = fields["memo"]
    category = (
        "Transfer"
        if tx_type == "Transfer"
        else categorize_transaction(memo, tx_type, db_path=resolved_db)
    )
    ts_iso = fields["timestamp"]
    amount = float(fields["amount"])
    fp = compute_fingerprint(ts_iso, amount, wallet_norm, memo)

    row = {
        "timestamp": ts_iso,
        "date_display": format_csv_datetime(ts_iso),
        "type": tx_type,
        "category": category,
        "amount": amount,
        "currency": "IDR",
        "memo": memo,
        "wallet_raw": wallet_norm,
        "source_wallet": src_wallet,
        "target_wallet": dst_wallet,
        "source_file": source_name,
        "fingerprint": fp,
    }
    return [row], ocr_info
