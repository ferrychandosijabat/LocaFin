"""Indonesian receipt, QRIS, and bank transfer regex extractors (100% offline)."""

from __future__ import annotations

import re
from datetime import datetime
from typing import Any

MONTH_MAP: dict[str, int] = {
    "jan": 1, "januari": 1, "january": 1,
    "feb": 2, "februari": 2, "february": 2,
    "mar": 3, "maret": 3, "march": 3,
    "apr": 4, "april": 4,
    "mei": 5, "may": 5,
    "jun": 6, "juni": 6, "june": 6,
    "jul": 7, "juli": 7, "july": 7,
    "agu": 8, "ags": 8, "agustus": 8, "aug": 8, "august": 8,
    "sep": 9, "sept": 9, "september": 9,
    "okt": 10, "oktober": 10, "oct": 10, "october": 10,
    "nov": 11, "november": 11,
    "des": 12, "desember": 12, "dec": 12, "december": 12,
}

WALLET_PATTERNS: list[tuple[str, str]] = [
    ("BCA", r"\b(?:mybca|bca\s*mobile|bank\s*central\s*asia|bca)\b"),
    ("SeaBank", r"\bseabank\b"),
    ("GoPay", r"\b(?:gopay|go-pay|gojek)\b"),
    ("Cash", r"\b(?:tunai|cash)\b"),
]

TOTAL_LABEL_PATTERNS = (
    r"total\s+pembayaran",
    r"total\s+bayar",
    r"total\s+transaksi",
    r"nominal\s+transaksi",
    r"jumlah\s+transfer",
    r"total\s+tagihan",
    r"nominal",
    r"total",
    r"jumlah",
)

IGNORE_AMOUNT_KEYWORDS = (
    "biaya admin",
    "admin fee",
    "diskon",
    "discount",
    "cashback",
    "saldo",
    "poin",
)

BOILERPLATE_PATTERNS = (
    r"^transaksi\s*berhasil",
    r"^pembayaran\s*berhasil",
    r"^transfer\s*berhasil",
    r"^bukti\s*(?:transaksi|transfer|pembayaran)",
    r"^struk",
    r"^qris$",
    r"^detail\s*transaksi",
    r"^rincian\s*transaksi",
    r"^biaya\s*admin",
    r"^no\.?\s*ref",
    r"^id\s*transaksi",
    r"^referensi",
    r"^total",
    r"^nominal",
    r"^jumlah",
    r"^status",
    r"^berhasil$",
    r"^sukses$",
    r"^tanggal",
    r"^waktu",
    r"^metode",
    r"^sumber\s*dana",
)


def parse_rupiah_amount(raw: str) -> float | None:
    """Parse Indonesian/English numeric amount strings into a positive float."""
    if not raw:
        return None
    text = raw.strip()
    # Strip currency tokens, trailing ,- and non-numeric decorators
    text = re.sub(r"(?i)\b(?:rp|idr)\b\.?", "", text)
    text = re.sub(r",-\s*$", "", text)
    text = text.replace(" ", "")
    match = re.search(r"[-+]?\d[\d.,]*", text)
    if not match:
        return None
    num = match.group(0).lstrip("+-")

    if "." in num and "," in num:
        # Whichever separator appears last is the decimal separator
        if num.rfind(",") > num.rfind("."):
            num = num.replace(".", "").replace(",", ".")
        else:
            num = num.replace(",", "")
    elif "." in num:
        if re.fullmatch(r"\d{1,3}(?:\.\d{3})+", num):
            num = num.replace(".", "")
        elif re.fullmatch(r"\d+\.\d{1,2}", num):
            pass
        elif re.search(r"\.\d{3}$", num):
            num = num.replace(".", "")
    elif "," in num:
        if re.fullmatch(r"\d{1,3}(?:,\d{3})+", num) and not num.startswith("0,"):
            num = num.replace(",", "")
        elif re.fullmatch(r"\d+,\d{1,2}", num):
            num = num.replace(",", ".")
        elif re.search(r",\d{3}$", num):
            num = num.replace(",", "")

    try:
        val = float(num)
        return val if val > 0 else None
    except ValueError:
        return None


def extract_datetime_id(text: str, fallback_dt: datetime | None = None) -> str:
    """Extract Indonesian or numeric date/time from receipt text as 'YYYY-MM-DD HH:MM:SS'."""
    clean = " ".join((text or "").split())

    # 1. DD MMM YYYY[,] [HH[:.]MM[:SS]] [AM/PM] [WIB/WITA/WIT] (tolerate OCR missing spaces)
    month_pat = "|".join(sorted(MONTH_MAP.keys(), key=len, reverse=True))
    m_named = re.search(
        rf"\b(\d{{1,2}})\s*({month_pat})\s*(\d{{4}})(?:[,\s]*(\d{{1,2}})[:.](\d{{2}})(?:[:.](\d{{2}}))?(?:\s*(AM|PM))?)?",
        clean,
        flags=re.IGNORECASE,
    )
    if m_named:
        day = int(m_named.group(1))
        month = MONTH_MAP[m_named.group(2).lower()]
        year = int(m_named.group(3))
        hour = int(m_named.group(4) or 0)
        minute = int(m_named.group(5) or 0)
        second = int(m_named.group(6) or 0)
        ampm = (m_named.group(7) or "").upper()
        if ampm == "PM" and hour < 12:
            hour += 12
        elif ampm == "AM" and hour == 12:
            hour = 0
        try:
            return datetime(year, month, day, hour, minute, second).strftime("%Y-%m-%d %H:%M:%S")
        except ValueError:
            pass

    # 2. YYYY-MM-DD HH:MM[:SS]
    m_iso = re.search(
        r"\b(\d{4})[-/](\d{1,2})[-/](\d{1,2})(?:[T,\s]+(\d{1,2})[:.](\d{2})(?:[:.](\d{2}))?)?",
        clean,
    )
    if m_iso:
        y, mo, d = int(m_iso.group(1)), int(m_iso.group(2)), int(m_iso.group(3))
        h = int(m_iso.group(4) or 0)
        mi = int(m_iso.group(5) or 0)
        s = int(m_iso.group(6) or 0)
        try:
            return datetime(y, mo, d, h, mi, s).strftime("%Y-%m-%d %H:%M:%S")
        except ValueError:
            pass

    # 3. DD/MM/YYYY or DD-MM-YYYY with optional HH:MM[:SS]
    m_dmy = re.search(
        r"\b(\d{1,2})[-/](\d{1,2})[-/](\d{4})(?:[,\s]+(\d{1,2})[:.](\d{2})(?:[:.](\d{2}))?(?:\s*(AM|PM))?)?",
        clean,
        flags=re.IGNORECASE,
    )
    if m_dmy:
        first, second, year = int(m_dmy.group(1)), int(m_dmy.group(2)), int(m_dmy.group(3))
        # Prefer DD/MM/YYYY for Indonesian receipts unless second > 12
        day, month = (second, first) if second > 12 and first <= 12 else (first, second)
        hour = int(m_dmy.group(4) or 0)
        minute = int(m_dmy.group(5) or 0)
        sec = int(m_dmy.group(6) or 0)
        ampm = (m_dmy.group(7) or "").upper()
        if ampm == "PM" and hour < 12:
            hour += 12
        elif ampm == "AM" and hour == 12:
            hour = 0
        try:
            return datetime(year, month, day, hour, minute, sec).strftime("%Y-%m-%d %H:%M:%S")
        except ValueError:
            pass

    dt = fallback_dt or datetime.now().replace(second=0, microsecond=0)
    return dt.strftime("%Y-%m-%d %H:%M:%S")


def _match_wallet_name(text: str) -> str | None:
    for wallet_name, pattern in WALLET_PATTERNS:
        if re.search(pattern, text, flags=re.IGNORECASE):
            return wallet_name
    return None


def detect_wallet_and_type(text: str, default_wallet: str = "BCA") -> tuple[str, str]:
    """Detect transaction Type ('Expense'/'Income'/'Transfer') and Wallet string."""
    full_text = text or ""

    # Check explicit source -> target transfer lines
    src_match = re.search(
        r"(?im)^(?:dari|sumber(?:\s+dana)?|from|source)\s*[:\-]\s*(.+)$",
        full_text,
    )
    dst_match = re.search(
        r"(?im)^(?:ke|tujuan|bank\s+tujuan|penerima|to|target)\s*[:\-]\s*(.+)$",
        full_text,
    )
    if src_match and dst_match:
        src_w = _match_wallet_name(src_match.group(1))
        dst_w = _match_wallet_name(dst_match.group(1))
        if src_w and dst_w and src_w != dst_w:
            return "Transfer", f"{src_w} -> {dst_w}"

    # Check Income signals
    income_pat = r"\b(?:dana\s+masuk|uang\s+masuk|terima\s+uang|transfer\s+masuk|bunga\s+tabungan|savings\s+interest|pengembalian)\b"
    if re.search(income_pat, full_text, flags=re.IGNORECASE) or re.search(
        r"\+\s*(?:Rp|IDR)", full_text, flags=re.IGNORECASE
    ):
        wallet = _match_wallet_name(full_text) or default_wallet
        return "Income", wallet

    wallet = _match_wallet_name(full_text) or default_wallet
    return "Expense", wallet


def _is_boilerplate_or_noise(line: str) -> bool:
    s = line.strip()
    if len(s) < 3:
        return True
    if any(re.search(pat, s, flags=re.IGNORECASE) for pat in BOILERPLATE_PATTERNS):
        return True
    if re.fullmatch(r"(?i)(?:rp|idr)?\.?\s*[-+]?[\d.,]+(?:\s*,-)?", s):
        return True
    if re.fullmatch(r"[\d/:.\-\s]+(?:WIB|WITA|WIT|AM|PM)?", s, flags=re.IGNORECASE):
        return True
    if _match_wallet_name(s) and len(s.split()) <= 2:
        return True
    return False


def extract_merchant_memo(lines: list[str]) -> str:
    """Extract clean merchant, recipient, or note text for Memo."""
    cleaned = [ln.strip() for ln in lines if ln and ln.strip()]

    label_re = re.compile(
        r"^(?:nama\s+merchant|merchant|penerima|tujuan|kepada|toko|outlet|catatan|berita|keterangan)\s*[:\-]\s*(.*)$",
        flags=re.IGNORECASE,
    )
    for idx, line in enumerate(cleaned):
        m = label_re.match(line)
        if m:
            val = m.group(1).strip()
            if val and not _is_boilerplate_or_noise(val):
                return val
            if idx + 1 < len(cleaned) and not _is_boilerplate_or_noise(cleaned[idx + 1]):
                return cleaned[idx + 1]

    for line in cleaned:
        if not _is_boilerplate_or_noise(line):
            return line
    return ""


def _extract_primary_amount(lines: list[str]) -> float:
    """Extract the most likely transaction amount, prioritizing Total/Nominal labels."""
    money_re = re.compile(
        r"(?:(?:Rp|IDR)\.?\s*)?[-+]?\d{1,3}(?:[.,]\d{3})+(?:[.,]\d{1,2})?(?:,-)?|"
        r"(?:Rp|IDR)\.?\s*[-+]?\d+(?:[.,]\d{1,2})?",
        flags=re.IGNORECASE,
    )
    total_re = re.compile("|".join(TOTAL_LABEL_PATTERNS), flags=re.IGNORECASE)

    # Pass 1: Look at lines containing Total/Nominal labels (or the line immediately following)
    for idx, line in enumerate(lines):
        low = line.lower()
        if any(k in low for k in IGNORE_AMOUNT_KEYWORDS):
            continue
        if total_re.search(line):
            candidates: list[float] = []
            for m in money_re.finditer(line):
                val = parse_rupiah_amount(m.group(0))
                if val is not None:
                    candidates.append(val)
            if not candidates and idx + 1 < len(lines):
                for m in money_re.finditer(lines[idx + 1]):
                    val = parse_rupiah_amount(m.group(0))
                    if val is not None:
                        candidates.append(val)
            if candidates:
                return max(candidates)

    # Pass 2: Largest explicit Rp/IDR amount across all non-ignored lines
    explicit_vals: list[float] = []
    rp_re = re.compile(r"(?:Rp|IDR)\.?\s*[-+]?[\d.,]+(?:,-)?", flags=re.IGNORECASE)
    for line in lines:
        if any(k in line.lower() for k in IGNORE_AMOUNT_KEYWORDS):
            continue
        for m in rp_re.finditer(line):
            val = parse_rupiah_amount(m.group(0))
            if val is not None:
                explicit_vals.append(val)
    if explicit_vals:
        return max(explicit_vals)

    # Pass 3: Any formatted thousand-separated number
    fallback_vals: list[float] = []
    for line in lines:
        if any(k in line.lower() for k in IGNORE_AMOUNT_KEYWORDS):
            continue
        for m in money_re.finditer(line):
            val = parse_rupiah_amount(m.group(0))
            if val is not None and val >= 100:
                fallback_vals.append(val)
    return max(fallback_vals) if fallback_vals else 0.0


def extract_receipt_fields(
    lines: list[str],
    default_wallet: str = "BCA",
    fallback_dt: datetime | None = None,
) -> dict[str, Any]:
    """Extract structured transaction fields from OCR text lines of a receipt/transfer screenshot."""
    full_text = "\n".join(lines)
    tx_type, wallet_raw = detect_wallet_and_type(full_text, default_wallet=default_wallet)
    ts_iso = extract_datetime_id(full_text, fallback_dt=fallback_dt)
    amount_abs = _extract_primary_amount(lines)
    memo = extract_merchant_memo(lines)
    signed_amount = -abs(amount_abs) if tx_type == "Expense" and amount_abs > 0 else abs(amount_abs)

    return {
        "timestamp": ts_iso,
        "type": tx_type,
        "amount": signed_amount,
        "currency": "IDR",
        "memo": memo,
        "wallet_raw": wallet_raw,
    }
