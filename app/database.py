"""SQLite database connection, schema management, seed data, and CRUD helpers."""

from __future__ import annotations

import hashlib
import os
import re
import sqlite3
from contextlib import contextmanager
from datetime import datetime
from decimal import Decimal, InvalidOperation, ROUND_HALF_UP
from pathlib import Path
from typing import Any, Iterator

SCHEMA_VERSION = 3


def to_decimal(val: Any) -> Decimal:
    """Safely convert numeric values to Decimal without float binary drift."""
    if isinstance(val, Decimal):
        return val
    if val is None or val == "":
        return Decimal("0")
    try:
        return Decimal(str(val))
    except (InvalidOperation, ValueError):
        return Decimal("0")


def round_money(val: Any) -> float:
    """Quantize a monetary value to 2 decimal places using Decimal ROUND_HALF_UP."""
    return float(to_decimal(val).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP))

_IS_VERCEL = bool(os.environ.get("VERCEL"))
DEFAULT_DB_PATH = Path("/tmp/lokafin.db") if _IS_VERCEL else Path("data/lokafin.db")
DEFAULT_UPLOADS_DIR = (
    Path("/tmp/lokafin_uploads") if _IS_VERCEL else Path("data/uploads")
)
DEFAULT_EXPORTS_DIR = (
    Path("/tmp/lokafin_exports") if _IS_VERCEL else Path("data/exports")
)

VALID_TYPES = ("Expense", "Income", "Transfer")

DEFAULT_WALLETS: list[str] = ["BCA", "SeaBank", "GoPay", "Cash"]

VALID_WALLET_ICONS: tuple[str, ...] = (
    "wallet",
    "landmark",
    "smartphone",
    "banknote",
    "credit-card",
    "piggy-bank",
    "shopping-bag",
    "briefcase",
    "trending-up",
    "shield",
    "coins",
    "gift",
)


def default_wallet_style(name: str) -> tuple[str, str]:
    """Choose a distinctive default (hex_color, icon) template based on wallet name."""
    low = (name or "").strip().lower()
    if "bca" in low:
        return "#1D4ED8", "landmark"
    if "seabank" in low:
        return "#EA580C", "piggy-bank"
    if "gopay" in low or "gojek" in low:
        return "#059669", "smartphone"
    if "cash" in low or "tunai" in low:
        return "#B45309", "banknote"
    if "ovo" in low:
        return "#6D28D9", "smartphone"
    if "dana" in low:
        return "#0284C7", "smartphone"
    if "shopee" in low:
        return "#E11D48", "shopping-bag"
    if any(b in low for b in ("mandiri", "bni", "bri", "jago", "cimb", "permata")):
        return "#0369A1", "landmark"
    if any(b in low for b in ("ulos", "penjualan", "usaha", "toko")):
        return "#7C3AED", "shopping-bag"
    if any(b in low for b in ("testing", "kantor", "advance", "reimburse")):
        return "#0284C7", "briefcase"
    return "#0F766E", "wallet"


def normalize_wallet_color(color: str | None, fallback: str = "#0F766E") -> str:
    """Validate hex color (#RRGGBB, RRGGBB, #RGB, or RGB) or return fallback."""
    if color is None or not str(color).strip():
        return fallback
    clean = str(color).strip()
    if clean.startswith("#"):
        clean = clean[1:]
    if re.fullmatch(r"[0-9A-Fa-f]{3}", clean):
        clean = "".join(ch * 2 for ch in clean)
    if not re.fullmatch(r"[0-9A-Fa-f]{6}", clean):
        raise ValueError("Format warna harus hex #RRGGBB.")
    return f"#{clean.upper()}"


def normalize_wallet_icon(icon: str | None, fallback: str = "wallet") -> str:
    """Validate wallet icon template key or return fallback."""
    if icon is None or not str(icon).strip():
        return fallback
    clean = str(icon).strip().lower()
    if clean not in VALID_WALLET_ICONS:
        raise ValueError(f"Template icon tidak dikenal: {icon!r}")
    return clean


VALID_CATEGORY_ICONS: tuple[str, ...] = (
    # Makan & Minum (8)
    "utensils",
    "coffee",
    "pizza",
    "soup",
    "ice-cream",
    "apple",
    "wine",
    "flame",
    # Transportasi & Perjalanan (8)
    "car",
    "bike",
    "bus",
    "train",
    "plane",
    "fuel",
    "parking",
    "navigation",
    # Rumah & Tagihan (8)
    "home",
    "building",
    "zap",
    "wifi",
    "droplets",
    "smartphone",
    "phone",
    "wrench",
    # Belanja & Kebutuhan Diri (8)
    "shopping-bag",
    "shopping-cart",
    "shirt",
    "washing-machine",
    "scissors",
    "sparkles",
    "receipt",
    "percent",
    # Hiburan & Gaya Hidup (8)
    "youtube",
    "tv",
    "film",
    "music",
    "gamepad",
    "ticket",
    "gift",
    "paw-print",
    # Kesehatan, Pendidikan & Keluarga (9)
    "pill",
    "heart-pulse",
    "stethoscope",
    "dumbbell",
    "graduation-cap",
    "book-open",
    "users",
    "baby",
    "heart",
    # Kerja, Keuangan & Umum (9)
    "briefcase",
    "banknote",
    "piggy-bank",
    "trending-up",
    "landmark",
    "tag",
    "folder",
    "help-circle",
    "more-horizontal",
)


def default_category_style(name: str) -> tuple[str, str]:
    """Choose a distinctive default (hex_color, icon) template based on category name."""
    low = (name or "").strip().lower()
    if any(k in low for k in ("kopi", "kafe", "coffee")):
        return "#92400E", "coffee"
    if any(k in low for k in ("makan", "kuliner", "jajan", "food", "snack")):
        return "#EA580C", "utensils"
    if any(k in low for k in ("transport", "grab", "gojek", "bensin", "ojek", "tol", "parkir")):
        return "#0284C7", "car"
    if any(k in low for k in ("belanja", "shopping", "mart", "grocer")):
        return "#D97706", "shopping-bag"
    if any(k in low for k in ("kos", "rumah", "sewa", "kontrak")):
        return "#7C3AED", "home"
    if any(k in low for k in ("listrik", "pln", "token")):
        return "#CA8A04", "zap"
    if any(k in low for k in ("indihome", "wifi", "internet")):
        return "#DC2626", "wifi"
    if any(k in low for k in ("pulsa", "kuota", "paket data", "telkomsel")):
        return "#2563EB", "smartphone"
    if any(k in low for k in ("obat", "apotek", "kesehatan", "dokter", "klinik")):
        return "#E11D48", "pill"
    if any(k in low for k in ("laundry", "cuci")):
        return "#0891B2", "washing-machine"
    if any(k in low for k in ("youtube", "netflix", "spotify", "streaming")):
        return "#DC2626", "youtube"
    if any(k in low for k in ("hiburan", "game", "bioskop", "nonton")):
        return "#9333EA", "gamepad"
    if any(k in low for k in ("savings interest", "bunga", "tabungan")):
        return "#059669", "piggy-bank"
    if any(k in low for k in ("admin bank", "pajak", "biaya adm")):
        return "#1D4ED8", "landmark"
    if any(k in low for k in ("ulos", "pakaian", "baju", "fashion")):
        return "#9333EA", "shirt"
    if any(k in low for k in ("testing", "cash advance", "kerja", "kantor", "reimburse")):
        return "#0369A1", "briefcase"
    if any(k in low for k in ("gaji", "salary", "bonus", "pendapatan")):
        return "#059669", "banknote"
    if any(k in low for k in ("govin", "bulanan", "keluarga")):
        return "#0D9488", "users"
    if any(k in low for k in ("adjustment", "penyesuaian", "servis", "perbaikan")):
        return "#475569", "wrench"
    if any(k in low for k in ("kuliah", "pendidikan", "sekolah", "buku", "kursus")):
        return "#4338CA", "graduation-cap"
    if any(k in low for k in ("donasi", "amal", "zakat", "sedekah")):
        return "#DB2777", "heart"
    if any(k in low for k in ("hadiah", "kado", "gift")):
        return "#C026D3", "gift"
    if any(k in low for k in ("others", "lainnya")):
        return "#64748B", "folder"
    return "#0F766E", "tag"


def normalize_category_icon(icon: str | None, fallback: str = "tag") -> str:
    """Validate category icon template key or return fallback."""
    if icon is None or not str(icon).strip():
        return fallback
    clean = str(icon).strip().lower()
    if clean not in VALID_CATEGORY_ICONS:
        raise ValueError(f"Template icon kategori tidak dikenal: {icon!r}")
    return clean

SEED_CATEGORY_RULES: list[tuple[str, str, str, str | None, int]] = [
    # (keyword, match_type, target_category, target_type, priority)
    ("bunga", "contains", "Savings Interest", "Income", 25),
    ("savings interest", "contains", "Savings Interest", "Income", 25),
    ("pengembalian uang testing", "contains", "Cash Advance Testing", "Income", 25),
    ("cash advance", "contains", "Cash Advance Testing", "Income", 25),
    ("admin bank", "contains", "Admin Bank BCA", None, 25),
    ("biaya adm", "contains", "Admin Bank BCA", None, 25),
    ("youtube", "contains", "YouTube Premium", None, 20),
    ("yt premium", "contains", "YouTube Premium", None, 20),
    ("indihome", "contains", "IndiHome", None, 20),
    ("wifi", "contains", "IndiHome", None, 20),
    ("internet", "contains", "IndiHome", None, 20),
    ("pln", "contains", "Listrik", None, 15),
    ("token listrik", "contains", "Listrik", None, 15),
    ("listrik", "contains", "Listrik", None, 15),
    ("pulsa", "contains", "Pulsa/Kuota", None, 15),
    ("kuota", "contains", "Pulsa/Kuota", None, 15),
    ("paket data", "contains", "Pulsa/Kuota", None, 15),
    ("telkomsel", "contains", "Pulsa/Kuota", None, 15),
    (r"\bxl\b", "regex", "Pulsa/Kuota", None, 15),
    ("indosat", "contains", "Pulsa/Kuota", None, 15),
    ("im3", "contains", "Pulsa/Kuota", None, 15),
    ("apotek", "contains", "Obat", None, 15),
    ("obat", "contains", "Obat", None, 15),
    ("kimia farma", "contains", "Obat", None, 15),
    ("halodoc", "contains", "Obat", None, 15),
    ("laundry", "contains", "Laundry", None, 15),
    ("cuci", "contains", "Laundry", None, 15),
    (r"\bkos\b", "regex", "Kos", None, 15),
    ("sewa kamar", "contains", "Kos", None, 15),
    ("ulos", "contains", "Penjualan Ulos Mama", "Income", 15),
    ("grab", "contains", "Transportasi", None, 10),
    ("gojek", "contains", "Transportasi", None, 10),
    ("bensin", "contains", "Transportasi", None, 10),
    (r"\btol\b", "regex", "Transportasi", None, 10),
    ("parkir", "contains", "Transportasi", None, 10),
    ("ojek", "contains", "Transportasi", None, 10),
    ("pangsit", "contains", "Makan", None, 10),
    ("mi goreng", "contains", "Makan", None, 10),
    ("nasgor", "contains", "Makan", None, 10),
    ("nasi goreng", "contains", "Makan", None, 10),
    ("tianlala", "contains", "Makan", None, 10),
    ("kantin", "contains", "Makan", None, 10),
    ("ayam", "contains", "Makan", None, 10),
    ("jus", "contains", "Makan", None, 10),
    ("kopi", "contains", "Makan", None, 10),
    ("makan", "contains", "Makan", None, 10),
    ("belanja", "contains", "Belanja", None, 10),
    ("alfamart", "contains", "Belanja", None, 10),
    ("indomaret", "contains", "Belanja", None, 10),
]

def _resolve_db_path(db_path: Path | str | None = None) -> Path:
    env_override = os.environ.get("LOKAFIN_DB_PATH")
    if env_override and (db_path is None or Path(db_path) == DEFAULT_DB_PATH):
        path = Path(env_override)
    else:
        path = Path(db_path) if db_path is not None else DEFAULT_DB_PATH
    path.parent.mkdir(parents=True, exist_ok=True)
    return path


@contextmanager
def get_connection(db_path: Path | str | None = None) -> Iterator[sqlite3.Connection]:
    """Yield an initialized SQLite connection with WAL mode, busy_timeout, Row factory, and FK support."""
    resolved = _resolve_db_path(db_path)
    conn = sqlite3.connect(str(resolved), timeout=5.0)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA journal_mode = WAL;")
    conn.execute("PRAGMA busy_timeout = 5000;")
    conn.execute("PRAGMA foreign_keys = ON;")
    before_changes = conn.total_changes
    committed_changes = False
    try:
        yield conn
        conn.commit()
        committed_changes = conn.total_changes > before_changes
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()

    if committed_changes:
        try:
            from app.cloud_sync import is_hydrating, is_turso_configured, push_to_turso

            if is_turso_configured() and not is_hydrating(resolved):
                push_to_turso(resolved)
        except Exception:
            # Error is recorded in cloud_sync._SYNC_STATUS; keep local SQLite responsive
            pass


def get_sqlite_pragmas(db_path: Path | str | None = None) -> dict[str, Any]:
    """Return active SQLite WAL, busy_timeout, and foreign_keys pragma settings."""
    with get_connection(db_path) as conn:
        jm = str(conn.execute("PRAGMA journal_mode;").fetchone()[0]).lower()
        bt = int(conn.execute("PRAGMA busy_timeout;").fetchone()[0])
        fk = int(conn.execute("PRAGMA foreign_keys;").fetchone()[0])
    return {"journal_mode": jm, "busy_timeout": bt, "foreign_keys": bool(fk)}


def _backup_db_before_migration(resolved: Path, from_version: int, to_version: int) -> Path | None:
    """Create a safe SQLite backup copy before running an incremental schema migration."""
    if not resolved.exists() or resolved.stat().st_size == 0:
        return None
    backup_dir = resolved.parent / "backups"
    backup_dir.mkdir(parents=True, exist_ok=True)
    ts = datetime.now().strftime("%Y%m%d_%H%M%S")
    backup_path = backup_dir / f"{resolved.stem}_pre_v{to_version}_{ts}.db"
    if backup_path.exists():
        backup_path = backup_dir / f"{resolved.stem}_pre_v{to_version}_{ts}_{from_version}.db"
    src_conn = sqlite3.connect(str(resolved), timeout=5.0)
    dst_conn = sqlite3.connect(str(backup_path))
    try:
        src_conn.backup(dst_conn)
    finally:
        dst_conn.close()
        src_conn.close()
    return backup_path


def init_db(db_path: Path | str | None = None) -> Path:
    """Create SQLite tables (v1 + incremental v2/v2.1), indexes, and initial seed data."""
    resolved = _resolve_db_path(db_path)
    if resolved == DEFAULT_DB_PATH:
        DEFAULT_UPLOADS_DIR.mkdir(parents=True, exist_ok=True)
        DEFAULT_EXPORTS_DIR.mkdir(parents=True, exist_ok=True)

    # Check if an existing populated database needs a pre-migration backup
    if resolved.exists() and resolved.stat().st_size > 0:
        probe = sqlite3.connect(str(resolved), timeout=5.0)
        try:
            current_ver = int(probe.execute("PRAGMA user_version;").fetchone()[0])
            has_tables = (
                probe.execute(
                    "SELECT COUNT(*) FROM sqlite_master WHERE type='table' AND name='transactions'"
                ).fetchone()[0]
                > 0
            )
        finally:
            probe.close()
        if has_tables and current_ver < SCHEMA_VERSION:
            _backup_db_before_migration(resolved, current_ver, SCHEMA_VERSION)

    with get_connection(resolved) as conn:
        conn.executescript(
            """
            CREATE TABLE IF NOT EXISTS wallets (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                name TEXT UNIQUE NOT NULL,
                initial_balance REAL DEFAULT 0.0,
                is_active BOOLEAN DEFAULT 1,
                color TEXT DEFAULT '#0F766E',
                icon TEXT DEFAULT 'wallet'
            );

            CREATE TABLE IF NOT EXISTS transactions (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                timestamp DATETIME NOT NULL,
                type TEXT NOT NULL CHECK(type IN ('Expense', 'Income', 'Transfer')),
                category TEXT NOT NULL,
                amount REAL NOT NULL,
                currency TEXT DEFAULT 'IDR',
                memo TEXT DEFAULT '',
                wallet_raw TEXT NOT NULL,
                source_wallet TEXT NOT NULL,
                target_wallet TEXT,
                source_file TEXT,
                fingerprint TEXT UNIQUE,
                created_at DATETIME DEFAULT CURRENT_TIMESTAMP
            );

            CREATE INDEX IF NOT EXISTS idx_tx_timestamp ON transactions(timestamp);
            CREATE INDEX IF NOT EXISTS idx_tx_type ON transactions(type);
            CREATE INDEX IF NOT EXISTS idx_tx_source_wallet ON transactions(source_wallet);
            CREATE INDEX IF NOT EXISTS idx_tx_target_wallet ON transactions(target_wallet);

            CREATE TABLE IF NOT EXISTS category_rules (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                keyword TEXT NOT NULL,
                match_type TEXT DEFAULT 'contains' CHECK(match_type IN ('contains', 'regex')),
                target_category TEXT NOT NULL,
                target_type TEXT,
                priority INTEGER DEFAULT 10
            );

            CREATE TABLE IF NOT EXISTS import_logs (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                filename TEXT NOT NULL,
                source_type TEXT NOT NULL,
                imported_count INTEGER DEFAULT 0,
                skipped_count INTEGER DEFAULT 0,
                created_at DATETIME DEFAULT CURRENT_TIMESTAMP
            );

            -- Incremental LokaFin v2 tables (non-destructive)
            CREATE TABLE IF NOT EXISTS category_budgets (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                category TEXT NOT NULL,
                month_key TEXT NOT NULL,
                limit_amount REAL NOT NULL CHECK(limit_amount > 0),
                rollover_enabled BOOLEAN DEFAULT 0,
                UNIQUE(category, month_key)
            );
            CREATE INDEX IF NOT EXISTS idx_budgets_month ON category_budgets(month_key);

            CREATE TABLE IF NOT EXISTS recurring_bills (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                title TEXT NOT NULL,
                category TEXT NOT NULL,
                wallet TEXT NOT NULL,
                amount REAL NOT NULL CHECK(amount > 0),
                frequency TEXT NOT NULL CHECK(frequency IN ('WEEKLY', 'MONTHLY', 'YEARLY')),
                due_day INTEGER NOT NULL,
                next_due_date DATE NOT NULL,
                auto_remind_days INTEGER DEFAULT 3,
                is_active BOOLEAN DEFAULT 1
            );
            CREATE INDEX IF NOT EXISTS idx_bills_due ON recurring_bills(next_due_date, is_active);

            CREATE TABLE IF NOT EXISTS debts (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                title TEXT NOT NULL,
                counterparty TEXT,
                debt_type TEXT NOT NULL CHECK(debt_type IN ('DEBT_OWED', 'RECEIVABLE')),
                principal_amount REAL NOT NULL CHECK(principal_amount > 0),
                remaining_amount REAL NOT NULL CHECK(remaining_amount >= 0),
                due_date DATE,
                status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK(status IN ('ACTIVE', 'PARTIAL', 'PAID')),
                memo TEXT DEFAULT '',
                created_at DATETIME DEFAULT CURRENT_TIMESTAMP
            );
            CREATE INDEX IF NOT EXISTS idx_debts_status ON debts(status, debt_type);

            CREATE TABLE IF NOT EXISTS debt_payments (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                debt_id INTEGER NOT NULL REFERENCES debts(id) ON DELETE CASCADE,
                amount REAL NOT NULL CHECK(amount > 0),
                paid_at DATETIME NOT NULL,
                wallet TEXT NOT NULL,
                transaction_id INTEGER,
                note TEXT DEFAULT ''
            );
            CREATE INDEX IF NOT EXISTS idx_debt_payments_debt ON debt_payments(debt_id);

            CREATE TABLE IF NOT EXISTS categories (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                name TEXT UNIQUE NOT NULL,
                color TEXT DEFAULT '#0F766E',
                icon TEXT DEFAULT 'tag',
                created_at DATETIME DEFAULT CURRENT_TIMESTAMP
            );

            -- Incremental LokaFin v2.1 tables
            CREATE TABLE IF NOT EXISTS schema_migrations (
                version INTEGER PRIMARY KEY,
                description TEXT NOT NULL,
                applied_at DATETIME DEFAULT CURRENT_TIMESTAMP
            );

            CREATE TABLE IF NOT EXISTS quarantined_items (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                title TEXT NOT NULL,
                amount REAL NOT NULL CHECK(amount > 0),
                category TEXT NOT NULL,
                wallet TEXT NOT NULL,
                cool_off_until DATETIME NOT NULL,
                status TEXT NOT NULL DEFAULT 'PENDING' CHECK(status IN ('PENDING', 'APPROVED', 'DISMISSED')),
                created_at DATETIME DEFAULT CURRENT_TIMESTAMP
            );
            CREATE INDEX IF NOT EXISTS idx_quarantine_status ON quarantined_items(status, cool_off_until);

            CREATE TABLE IF NOT EXISTS app_settings (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                key TEXT UNIQUE NOT NULL,
                value TEXT NOT NULL,
                updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
            );
            """
        )

        # v2.1 incremental columns: idempotency_key on transactions & debt_payments
        tx_cols = {r[1] for r in conn.execute("PRAGMA table_info(transactions)").fetchall()}
        if "idempotency_key" not in tx_cols:
            conn.execute("ALTER TABLE transactions ADD COLUMN idempotency_key TEXT")
        conn.execute(
            """
            CREATE UNIQUE INDEX IF NOT EXISTS idx_tx_idempotency_key
            ON transactions(idempotency_key)
            WHERE idempotency_key IS NOT NULL AND idempotency_key != ''
            """
        )

        dp_cols = {r[1] for r in conn.execute("PRAGMA table_info(debt_payments)").fetchall()}
        if "idempotency_key" not in dp_cols:
            conn.execute("ALTER TABLE debt_payments ADD COLUMN idempotency_key TEXT")
        conn.execute(
            """
            CREATE UNIQUE INDEX IF NOT EXISTS idx_debt_payments_idempotency_key
            ON debt_payments(idempotency_key)
            WHERE idempotency_key IS NOT NULL AND idempotency_key != ''
            """
        )

        conn.execute(
            "INSERT OR IGNORE INTO schema_migrations (version, description) VALUES (?, ?)",
            (1, "LokaFin v1 core schema"),
        )
        conn.execute(
            "INSERT OR IGNORE INTO schema_migrations (version, description) VALUES (?, ?)",
            (2, "LokaFin v2 budgets, bills, debts, categories & wallet styles"),
        )
        conn.execute(
            "INSERT OR IGNORE INTO schema_migrations (version, description) VALUES (?, ?)",
            (3, "LokaFin v2.1 idempotency_key, quarantined_items & schema_migrations"),
        )
        conn.execute(f"PRAGMA user_version = {SCHEMA_VERSION};")

        cat_cols = {r[1] for r in conn.execute("PRAGMA table_info(categories)").fetchall()}
        migrated_cat_style = False
        if "color" not in cat_cols:
            conn.execute("ALTER TABLE categories ADD COLUMN color TEXT DEFAULT '#0F766E'")
            migrated_cat_style = True
        if "icon" not in cat_cols:
            conn.execute("ALTER TABLE categories ADD COLUMN icon TEXT DEFAULT 'tag'")
            migrated_cat_style = True
        if migrated_cat_style:
            for c_row in conn.execute("SELECT id, name FROM categories").fetchall():
                def_c, def_i = default_category_style(str(c_row["name"]))
                conn.execute(
                    "UPDATE categories SET color = ?, icon = ? WHERE id = ?",
                    (def_c, def_i, c_row["id"]),
                )

        wallet_cols = {r[1] for r in conn.execute("PRAGMA table_info(wallets)").fetchall()}
        migrated_style = False
        if "color" not in wallet_cols:
            conn.execute("ALTER TABLE wallets ADD COLUMN color TEXT DEFAULT '#0F766E'")
            migrated_style = True
        if "icon" not in wallet_cols:
            conn.execute("ALTER TABLE wallets ADD COLUMN icon TEXT DEFAULT 'wallet'")
            migrated_style = True
        if migrated_style:
            for w_row in conn.execute("SELECT id, name FROM wallets").fetchall():
                def_c, def_i = default_wallet_style(str(w_row["name"]))
                conn.execute(
                    "UPDATE wallets SET color = ?, icon = ? WHERE id = ?",
                    (def_c, def_i, w_row["id"]),
                )

        wallet_count = conn.execute("SELECT COUNT(*) FROM wallets").fetchone()[0]
        if wallet_count == 0:
            conn.executemany(
                "INSERT OR IGNORE INTO wallets (name, initial_balance, is_active, color, icon) VALUES (?, 0.0, 1, ?, ?)",
                [(w, *default_wallet_style(w)) for w in DEFAULT_WALLETS],
            )

        rule_count = conn.execute("SELECT COUNT(*) FROM category_rules").fetchone()[0]
        if rule_count == 0:
            conn.executemany(
                """
                INSERT INTO category_rules (keyword, match_type, target_category, target_type, priority)
                VALUES (?, ?, ?, ?, ?)
                """,
                SEED_CATEGORY_RULES,
            )

    return resolved


def parse_wallet_field(tx_type: str, wallet_raw: str) -> tuple[str, str, str | None]:
    """Split wallet string into (normalized_wallet_raw, source_wallet, target_wallet)."""
    raw = (wallet_raw or "").strip()
    if not raw:
        raise ValueError("Wallet cannot be empty.")
    if tx_type == "Transfer":
        if "->" not in raw:
            raise ValueError(f"Transfer wallet must use 'Source -> Target' format, got: {raw!r}")
        parts = raw.split("->")
        if len(parts) != 2 or not parts[0].strip() or not parts[1].strip():
            raise ValueError(f"Invalid Transfer wallet format: {raw!r}")
        src = parts[0].strip()
        dst = parts[1].strip()
        if src.lower() == dst.lower():
            raise ValueError("Dompet sumber dan tujuan tidak boleh sama untuk Transfer.")
        return f"{src} -> {dst}", src, dst
    return raw, raw, None


def normalize_amount(tx_type: str, amount: float) -> float:
    """Enforce negative amount for Expense and positive amount for Income/Transfer."""
    val = float(amount)
    if val == 0.0:
        return 0.0
    if tx_type == "Expense":
        return -abs(val)
    if tx_type in ("Income", "Transfer"):
        return abs(val)
    raise ValueError(f"Unsupported transaction type: {tx_type!r}")


def compute_fingerprint(
    timestamp_iso: str, amount: float, wallet_raw: str, memo: str | None
) -> str:
    """Compute deterministic SHA-256 fingerprint for anti-duplicate checks."""
    clean_memo = (memo or "").strip()
    payload = f"{timestamp_iso}|{float(amount):.2f}|{wallet_raw.strip()}|{clean_memo}"
    return hashlib.sha256(payload.encode("utf-8")).hexdigest()


def _ensure_wallets_exist(conn: sqlite3.Connection, wallet_names: set[str]) -> None:
    for name in sorted(w for w in wallet_names if w):
        def_c, def_i = default_wallet_style(name)
        conn.execute(
            "INSERT OR IGNORE INTO wallets (name, initial_balance, is_active, color, icon) VALUES (?, 0.0, 1, ?, ?)",
            (name, def_c, def_i),
        )


def insert_transactions(
    rows: list[dict[str, Any]],
    source_file: str = "manual",
    source_type: str = "manual",
    db_path: Path | str | None = None,
) -> tuple[int, int]:
    """Insert normalized transaction rows into SQLite and log the import batch."""
    init_db(db_path)
    inserted = 0
    skipped = 0
    seen_wallets: set[str] = set()

    with get_connection(db_path) as conn:
        for row in rows:
            tx_type = str(row["type"]).strip()
            if tx_type not in VALID_TYPES:
                raise ValueError(f"Invalid transaction type: {tx_type!r}")

            timestamp_iso = str(row["timestamp"]).strip()
            category = str(row.get("category") or "").strip()
            if not category:
                category = "Transfer" if tx_type == "Transfer" else "Others"

            wallet_norm, src_wallet, dst_wallet = parse_wallet_field(
                tx_type, str(row["wallet_raw"])
            )
            amount_norm = normalize_amount(tx_type, float(row["amount"]))
            currency = str(row.get("currency") or "IDR").strip() or "IDR"
            memo = "" if row.get("memo") is None else str(row.get("memo"))
            row_source = str(row.get("source_file") or source_file)
            fp = row.get("fingerprint") or compute_fingerprint(
                timestamp_iso, amount_norm, wallet_norm, memo
            )
            idem_raw = row.get("idempotency_key")
            idem_key = str(idem_raw).strip() if idem_raw is not None and str(idem_raw).strip() else None

            if idem_key:
                dup_idem = conn.execute(
                    "SELECT 1 FROM transactions WHERE idempotency_key = ?", (idem_key,)
                ).fetchone()
                if dup_idem is not None:
                    skipped += 1
                    continue

            seen_wallets.add(src_wallet)
            if dst_wallet:
                seen_wallets.add(dst_wallet)

            cur = conn.execute(
                """
                INSERT OR IGNORE INTO transactions (
                    timestamp, type, category, amount, currency, memo,
                    wallet_raw, source_wallet, target_wallet, source_file, fingerprint,
                    idempotency_key
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    timestamp_iso,
                    tx_type,
                    category,
                    amount_norm,
                    currency,
                    memo,
                    wallet_norm,
                    src_wallet,
                    dst_wallet,
                    row_source,
                    fp,
                    idem_key,
                ),
            )
            if cur.rowcount == 1:
                inserted += 1
            else:
                skipped += 1

        _ensure_wallets_exist(conn, seen_wallets)
        conn.execute(
            """
            INSERT INTO import_logs (filename, source_type, imported_count, skipped_count)
            VALUES (?, ?, ?, ?)
            """,
            (source_file, source_type, inserted, skipped),
        )

    return inserted, skipped


def fetch_transactions(
    start_dt: str | None = None,
    end_dt: str | None = None,
    wallet: str | None = None,
    tx_type: str | None = None,
    category: str | None = None,
    search_memo: str | None = None,
    db_path: Path | str | None = None,
) -> list[dict[str, Any]]:
    """Query transactions ordered newest-first with stable tie ordering."""
    init_db(db_path)
    clauses: list[str] = []
    params: list[Any] = []

    if start_dt:
        clauses.append("timestamp >= ?")
        params.append(start_dt)
    if end_dt:
        clauses.append("timestamp <= ?")
        params.append(end_dt)
    if wallet and wallet != "Semua":
        clauses.append("(source_wallet = ? OR target_wallet = ?)")
        params.extend([wallet, wallet])
    if tx_type and tx_type != "Semua":
        clauses.append("type = ?")
        params.append(tx_type)
    if category and category != "Semua":
        clauses.append("category = ?")
        params.append(category)
    if search_memo and search_memo.strip():
        clauses.append("LOWER(memo) LIKE ?")
        params.append(f"%{search_memo.strip().lower()}%")

    where_sql = f"WHERE {' AND '.join(clauses)}" if clauses else ""
    sql = f"""
        SELECT id, timestamp, type, category, amount, currency, memo,
               wallet_raw, source_wallet, target_wallet, source_file, fingerprint, created_at
        FROM transactions
        {where_sql}
        ORDER BY timestamp DESC, id ASC
    """
    with get_connection(db_path) as conn:
        rows = conn.execute(sql, params).fetchall()
    return [dict(r) for r in rows]


def update_transaction(
    tx_id: int,
    fields: dict[str, Any],
    db_path: Path | str | None = None,
) -> bool:
    """Update a transaction row and recompute normalized wallet split and fingerprint."""
    init_db(db_path)
    with get_connection(db_path) as conn:
        existing = conn.execute(
            "SELECT * FROM transactions WHERE id = ?", (tx_id,)
        ).fetchone()
        if existing is None:
            return False

        merged = dict(existing)
        merged.update(fields)

        tx_type = str(merged["type"]).strip()
        timestamp_iso = str(merged["timestamp"]).strip()
        category = str(merged.get("category") or "Others").strip() or "Others"
        wallet_norm, src_wallet, dst_wallet = parse_wallet_field(
            tx_type, str(merged["wallet_raw"])
        )
        amount_norm = normalize_amount(tx_type, float(merged["amount"]))
        currency = str(merged.get("currency") or "IDR").strip() or "IDR"
        memo = "" if merged.get("memo") is None else str(merged["memo"])
        fp = compute_fingerprint(timestamp_iso, amount_norm, wallet_norm, memo)

        _ensure_wallets_exist(conn, {w for w in (src_wallet, dst_wallet) if w})
        conn.execute(
            """
            UPDATE transactions
            SET timestamp = ?, type = ?, category = ?, amount = ?, currency = ?,
                memo = ?, wallet_raw = ?, source_wallet = ?, target_wallet = ?, fingerprint = ?
            WHERE id = ?
            """,
            (
                timestamp_iso,
                tx_type,
                category,
                amount_norm,
                currency,
                memo,
                wallet_norm,
                src_wallet,
                dst_wallet,
                fp,
                tx_id,
            ),
        )
        linked = conn.execute(
            "SELECT id, debt_id FROM debt_payments WHERE transaction_id = ?", (tx_id,)
        ).fetchall()
        if linked:
            new_abs = abs(round_money(amount_norm))
            conn.execute(
                "UPDATE debt_payments SET amount = ?, wallet = ? WHERE transaction_id = ?",
                (new_abs, src_wallet, tx_id),
            )
            for did in {int(r["debt_id"]) for r in linked}:
                _recalc_debt_in_conn(conn, did)
        return True


def _recalc_debt_in_conn(conn: sqlite3.Connection, debt_id: int) -> None:
    """Recalculate debt remaining_amount and status accurately from debt_payments using Decimal."""
    debt = conn.execute(
        "SELECT principal_amount FROM debts WHERE id = ?", (debt_id,)
    ).fetchone()
    if debt is None:
        return
    principal = to_decimal(debt["principal_amount"])
    pay_rows = conn.execute(
        "SELECT amount FROM debt_payments WHERE debt_id = ?", (debt_id,)
    ).fetchall()
    total_paid = sum((to_decimal(r["amount"]) for r in pay_rows), Decimal("0"))
    rem = principal - total_paid
    if rem <= Decimal("0.005"):
        new_rem = 0.0
        new_status = "PAID"
    elif total_paid > Decimal("0"):
        new_rem = round_money(rem)
        new_status = "PARTIAL"
    else:
        new_rem = round_money(principal)
        new_status = "ACTIVE"
    conn.execute(
        "UPDATE debts SET remaining_amount = ?, status = ? WHERE id = ?",
        (new_rem, new_status, debt_id),
    )


def delete_transaction(tx_id: int, db_path: Path | str | None = None) -> bool:
    """Delete a transaction by ID and safely unlink/recalc any linked debt_payments."""
    init_db(db_path)
    with get_connection(db_path) as conn:
        linked = conn.execute(
            "SELECT id, debt_id FROM debt_payments WHERE transaction_id = ?", (tx_id,)
        ).fetchall()
        cur = conn.execute("DELETE FROM transactions WHERE id = ?", (tx_id,))
        if cur.rowcount > 0 and linked:
            affected_debts = {int(r["debt_id"]) for r in linked}
            conn.execute(
                "UPDATE debt_payments SET transaction_id = NULL WHERE transaction_id = ?",
                (tx_id,),
            )
            for did in affected_debts:
                _recalc_debt_in_conn(conn, did)
        return cur.rowcount > 0


def fetch_wallets(
    active_only: bool = False, db_path: Path | str | None = None
) -> list[dict[str, Any]]:
    """Return all configured wallets."""
    init_db(db_path)
    sql = (
        "SELECT id, name, initial_balance, is_active, "
        "COALESCE(color, '#0F766E') AS color, COALESCE(icon, 'wallet') AS icon FROM wallets"
    )
    if active_only:
        sql += " WHERE is_active = 1"
    sql += " ORDER BY id ASC"
    with get_connection(db_path) as conn:
        return [dict(r) for r in conn.execute(sql).fetchall()]


def upsert_wallet(
    name: str,
    initial_balance: float = 0.0,
    is_active: bool = True,
    color: str | None = None,
    icon: str | None = None,
    db_path: Path | str | None = None,
) -> None:
    """Create or update a wallet with optional color and icon template."""
    init_db(db_path)
    clean_name = name.strip()
    if not clean_name:
        raise ValueError("Wallet name cannot be empty.")
    def_c, def_i = default_wallet_style(clean_name)
    res_color = normalize_wallet_color(color, fallback=def_c)
    res_icon = normalize_wallet_icon(icon, fallback=def_i)

    with get_connection(db_path) as conn:
        existing = conn.execute(
            "SELECT id, color, icon FROM wallets WHERE name = ?", (clean_name,)
        ).fetchone()
        if existing is None:
            conn.execute(
                """
                INSERT INTO wallets (name, initial_balance, is_active, color, icon)
                VALUES (?, ?, ?, ?, ?)
                """,
                (clean_name, float(initial_balance), int(bool(is_active)), res_color, res_icon),
            )
        else:
            keep_color = (
                res_color
                if color is not None and str(color).strip()
                else (existing["color"] or def_c)
            )
            keep_icon = (
                res_icon
                if icon is not None and str(icon).strip()
                else (existing["icon"] or def_i)
            )
            conn.execute(
                """
                UPDATE wallets
                SET initial_balance = ?, is_active = ?, color = ?, icon = ?
                WHERE id = ?
                """,
                (float(initial_balance), int(bool(is_active)), keep_color, keep_icon, existing["id"]),
            )


def update_wallet(
    wallet_id: int,
    initial_balance: float,
    is_active: bool,
    color: str | None = None,
    icon: str | None = None,
    db_path: Path | str | None = None,
) -> None:
    """Update wallet initial balance, active flag, and optional color/icon template."""
    init_db(db_path)
    with get_connection(db_path) as conn:
        existing = conn.execute(
            "SELECT color, icon FROM wallets WHERE id = ?", (wallet_id,)
        ).fetchone()
        if existing is None:
            return
        new_color = (
            normalize_wallet_color(color, fallback=existing["color"] or "#0F766E")
            if color is not None
            else (existing["color"] or "#0F766E")
        )
        new_icon = (
            normalize_wallet_icon(icon, fallback=existing["icon"] or "wallet")
            if icon is not None
            else (existing["icon"] or "wallet")
        )
        conn.execute(
            "UPDATE wallets SET initial_balance = ?, is_active = ?, color = ?, icon = ? WHERE id = ?",
            (float(initial_balance), int(bool(is_active)), new_color, new_icon, wallet_id),
        )


def fetch_category_rules(db_path: Path | str | None = None) -> list[dict[str, Any]]:
    """Fetch category rules ordered by priority descending."""
    init_db(db_path)
    with get_connection(db_path) as conn:
        rows = conn.execute(
            """
            SELECT id, keyword, match_type, target_category, target_type, priority
            FROM category_rules
            ORDER BY priority DESC, id ASC
            """
        ).fetchall()
    return [dict(r) for r in rows]


def add_category_rule(
    keyword: str,
    target_category: str,
    match_type: str = "contains",
    target_type: str | None = None,
    priority: int = 10,
    db_path: Path | str | None = None,
) -> int:
    """Add a new local categorization rule."""
    init_db(db_path)
    clean_kw = keyword.strip()
    clean_cat = target_category.strip()
    if not clean_kw or not clean_cat:
        raise ValueError("Keyword and target_category are required.")
    clean_tt = target_type.strip() if target_type and target_type.strip() else None
    with get_connection(db_path) as conn:
        cur = conn.execute(
            """
            INSERT INTO category_rules (keyword, match_type, target_category, target_type, priority)
            VALUES (?, ?, ?, ?, ?)
            """,
            (clean_kw, match_type, clean_cat, clean_tt, int(priority)),
        )
        return int(cur.lastrowid)


def update_category_rule(
    rule_id: int,
    keyword: str,
    match_type: str,
    target_category: str,
    target_type: str | None,
    priority: int,
    db_path: Path | str | None = None,
) -> None:
    """Update an existing category rule."""
    init_db(db_path)
    clean_tt = target_type.strip() if target_type and target_type.strip() else None
    with get_connection(db_path) as conn:
        conn.execute(
            """
            UPDATE category_rules
            SET keyword = ?, match_type = ?, target_category = ?, target_type = ?, priority = ?
            WHERE id = ?
            """,
            (keyword.strip(), match_type, target_category.strip(), clean_tt, int(priority), rule_id),
        )


def delete_category_rule(rule_id: int, db_path: Path | str | None = None) -> None:
    """Delete a category rule by ID."""
    init_db(db_path)
    with get_connection(db_path) as conn:
        conn.execute("DELETE FROM category_rules WHERE id = ?", (rule_id,))


def fetch_import_logs(
    limit: int = 50, db_path: Path | str | None = None
) -> list[dict[str, Any]]:
    """Fetch recent import log entries."""
    init_db(db_path)
    with get_connection(db_path) as conn:
        rows = conn.execute(
            """
            SELECT id, filename, source_type, imported_count, skipped_count, created_at
            FROM import_logs
            ORDER BY id DESC
            LIMIT ?
            """,
            (limit,),
        ).fetchall()
    return [dict(r) for r in rows]


def reset_transactions(db_path: Path | str | None = None) -> None:
    """Delete all transactions and import logs while preserving wallets and rules."""
    init_db(db_path)
    with get_connection(db_path) as conn:
        conn.execute("DELETE FROM transactions")
        conn.execute("DELETE FROM import_logs")


def fetch_known_categories(
    include_transfer: bool = False,
    db_path: Path | str | None = None,
) -> list[str]:
    """Return sorted distinct categories across transactions, rules, budgets, and bills (with 'Others' last)."""
    init_db(db_path)
    found: set[str] = {"Others"}
    queries = (
        "SELECT DISTINCT category AS cat FROM transactions WHERE TRIM(category) != ''",
        "SELECT DISTINCT target_category AS cat FROM category_rules WHERE TRIM(target_category) != ''",
        "SELECT DISTINCT category AS cat FROM category_budgets WHERE TRIM(category) != ''",
        "SELECT DISTINCT category AS cat FROM recurring_bills WHERE TRIM(category) != ''",
        "SELECT DISTINCT name AS cat FROM categories WHERE TRIM(name) != ''",
    )
    with get_connection(db_path) as conn:
        for sql in queries:
            for row in conn.execute(sql).fetchall():
                val = str(row["cat"]).strip()
                if val:
                    found.add(val)

    if not include_transfer:
        found = {c for c in found if c.lower() != "transfer"}
    else:
        found.add("Transfer")

    non_others = sorted((c for c in found if c.lower() != "others"), key=str.casefold)
    return [*non_others, "Others"]


def resolve_known_category(
    category: str | None,
    tx_type: str = "Expense",
    db_path: Path | str | None = None,
) -> str:
    """Resolve a submitted category against existing known categories; fallback unlisted values to 'Others'."""
    if tx_type == "Transfer":
        return "Transfer"
    clean = (category or "").strip()
    if not clean or clean == "__UNLISTED__":
        return "Others"
    known = fetch_known_categories(include_transfer=False, db_path=db_path)
    lookup = {c.lower(): c for c in known}
    return lookup.get(clean.lower(), "Others")


def fetch_custom_categories(db_path: Path | str | None = None) -> list[dict[str, Any]]:
    """Return categories stored with custom metadata ordered alphabetically."""
    init_db(db_path)
    with get_connection(db_path) as conn:
        rows = conn.execute(
            """
            SELECT id, name, COALESCE(color, '#0F766E') AS color,
                   COALESCE(icon, 'tag') AS icon, created_at
            FROM categories
            ORDER BY LOWER(name) ASC
            """
        ).fetchall()
    return [dict(r) for r in rows]


def upsert_category(
    name: str,
    color: str | None = None,
    icon: str | None = None,
    db_path: Path | str | None = None,
) -> dict[str, Any]:
    """Register or update a category (with optional color & icon) so it appears in all dropdowns."""
    init_db(db_path)
    clean_name = (name or "").strip()
    if not clean_name or clean_name == "__UNLISTED__":
        raise ValueError("Nama kategori tidak boleh kosong.")
    if clean_name.lower() == "transfer":
        raise ValueError("Kategori 'Transfer' dikelola otomatis oleh sistem.")

    known = fetch_known_categories(include_transfer=False, db_path=db_path)
    lookup = {c.lower(): c for c in known}
    canonical = lookup.get(clean_name.lower(), clean_name)

    def_c, def_i = default_category_style(canonical)
    res_color = normalize_wallet_color(color, fallback=def_c)
    res_icon = normalize_category_icon(icon, fallback=def_i)

    with get_connection(db_path) as conn:
        existing = conn.execute(
            "SELECT id, color, icon FROM categories WHERE LOWER(name) = LOWER(?)",
            (canonical,),
        ).fetchone()
        if existing is None:
            conn.execute(
                "INSERT INTO categories (name, color, icon) VALUES (?, ?, ?)",
                (canonical, res_color, res_icon),
            )
            final_color, final_icon = res_color, res_icon
        else:
            final_color = (
                res_color
                if color is not None and str(color).strip()
                else (existing["color"] or def_c)
            )
            final_icon = (
                res_icon
                if icon is not None and str(icon).strip()
                else (existing["icon"] or def_i)
            )
            conn.execute(
                "UPDATE categories SET color = ?, icon = ? WHERE id = ?",
                (final_color, final_icon, existing["id"]),
            )
    return {"name": canonical, "color": final_color, "icon": final_icon}


def update_category_style(
    name: str,
    color: str | None = None,
    icon: str | None = None,
    db_path: Path | str | None = None,
) -> dict[str, Any]:
    """Update color and/or icon template for any non-Transfer category (including Others)."""
    return upsert_category(name, color=color, icon=icon, db_path=db_path)


def fetch_category_styles(db_path: Path | str | None = None) -> dict[str, dict[str, str]]:
    """Return {category_name: {'color': hex, 'icon': icon_id}} for all known categories."""
    init_db(db_path)
    known = fetch_known_categories(include_transfer=False, db_path=db_path)
    overrides: dict[str, tuple[str, str]] = {}
    with get_connection(db_path) as conn:
        for row in conn.execute(
            "SELECT name, COALESCE(color, '') AS color, COALESCE(icon, '') AS icon FROM categories"
        ).fetchall():
            overrides[str(row["name"]).strip().lower()] = (
                str(row["color"]).strip(),
                str(row["icon"]).strip(),
            )

    styles: dict[str, dict[str, str]] = {}
    for cat in known:
        def_c, def_i = default_category_style(cat)
        ov_c, ov_i = overrides.get(cat.lower(), ("", ""))
        styles[cat] = {
            "color": ov_c or def_c,
            "icon": ov_i or def_i,
        }
    return styles


def fetch_categories_with_stats(
    start_dt: str | None = None,
    end_dt: str | None = None,
    db_path: Path | str | None = None,
) -> list[dict[str, Any]]:
    """Return all known categories enriched with color, icon, transaction totals, and rule counts."""
    init_db(db_path)
    known = fetch_known_categories(include_transfer=False, db_path=db_path)
    styles = fetch_category_styles(db_path=db_path)

    tx_clauses = ["type IN ('Expense', 'Income')"]
    tx_params: list[Any] = []
    if start_dt:
        tx_clauses.append("timestamp >= ?")
        tx_params.append(start_dt)
    if end_dt:
        tx_clauses.append("timestamp <= ?")
        tx_params.append(end_dt)

    tx_where = " AND ".join(tx_clauses)
    stats_by_cat: dict[str, dict[str, Any]] = {}
    rule_counts: dict[str, int] = {}

    with get_connection(db_path) as conn:
        tx_rows = conn.execute(
            f"""
            SELECT
                LOWER(TRIM(category)) AS cat_key,
                COUNT(*) AS tx_count,
                SUM(CASE WHEN type = 'Expense' THEN 1 ELSE 0 END) AS expense_count,
                SUM(CASE WHEN type = 'Income' THEN 1 ELSE 0 END) AS income_count,
                COALESCE(SUM(CASE WHEN type = 'Expense' THEN ABS(amount) ELSE 0.0 END), 0.0) AS total_expense,
                COALESCE(SUM(CASE WHEN type = 'Income' THEN ABS(amount) ELSE 0.0 END), 0.0) AS total_income
            FROM transactions
            WHERE {tx_where}
            GROUP BY LOWER(TRIM(category))
            """,
            tx_params,
        ).fetchall()
        for r in tx_rows:
            stats_by_cat[str(r["cat_key"])] = dict(r)

        rule_rows = conn.execute(
            """
            SELECT LOWER(TRIM(target_category)) AS cat_key, COUNT(*) AS cnt
            FROM category_rules
            GROUP BY LOWER(TRIM(target_category))
            """
        ).fetchall()
        for r in rule_rows:
            rule_counts[str(r["cat_key"])] = int(r["cnt"])

    grand_total_expense = sum(float(v["total_expense"]) for v in stats_by_cat.values())
    items: list[dict[str, Any]] = []
    for cat in known:
        key = cat.lower()
        st = stats_by_cat.get(key, {})
        total_exp = float(st.get("total_expense", 0.0))
        total_inc = float(st.get("total_income", 0.0))
        share = (
            round((total_exp / grand_total_expense) * 100.0, 1)
            if grand_total_expense > 0
            else 0.0
        )
        style = styles.get(cat, {"color": "#0F766E", "icon": "tag"})
        items.append(
            {
                "name": cat,
                "color": style["color"],
                "icon": style["icon"],
                "tx_count": int(st.get("tx_count", 0)),
                "expense_count": int(st.get("expense_count", 0)),
                "income_count": int(st.get("income_count", 0)),
                "total_expense": total_exp,
                "total_income": total_inc,
                "net_amount": total_inc - total_exp,
                "expense_share_pct": share,
                "rule_count": rule_counts.get(key, 0),
                "is_deletable": key != "others",
            }
        )
    return items


def delete_category(name: str, db_path: Path | str | None = None) -> dict[str, Any]:
    """Delete a custom category and its matching rules while keeping historical transactions safe."""
    init_db(db_path)
    clean = (name or "").strip()
    if not clean or clean.lower() in ("others", "transfer"):
        raise ValueError("Kategori bawaan 'Others' dan 'Transfer' tidak dapat dihapus.")

    with get_connection(db_path) as conn:
        conn.execute("DELETE FROM categories WHERE LOWER(name) = LOWER(?)", (clean,))
        conn.execute(
            "DELETE FROM category_rules WHERE LOWER(target_category) = LOWER(?)",
            (clean,),
        )
        tx_cnt = int(
            conn.execute(
                "SELECT COUNT(*) FROM transactions WHERE LOWER(category) = LOWER(?)",
                (clean,),
            ).fetchone()[0]
        )
    return {"deleted": True, "in_use_transactions": tx_cnt}


def delete_wallet(wallet_id: int, db_path: Path | str | None = None) -> bool:
    """Delete an unused wallet; refuse deletion if transactions reference it."""
    init_db(db_path)
    with get_connection(db_path) as conn:
        row = conn.execute(
            "SELECT id, name FROM wallets WHERE id = ?", (wallet_id,)
        ).fetchone()
        if row is None:
            return False
        wallet_name = str(row["name"])
        tx_cnt = int(
            conn.execute(
                "SELECT COUNT(*) FROM transactions WHERE source_wallet = ? OR target_wallet = ?",
                (wallet_name, wallet_name),
            ).fetchone()[0]
        )
        if tx_cnt > 0:
            raise ValueError(
                f"Dompet '{wallet_name}' sudah memiliki {tx_cnt} transaksi. "
                "Nonaktifkan saja agar riwayat saldo tetap akurat."
            )
        conn.execute("DELETE FROM wallets WHERE id = ?", (wallet_id,))
    return True


def get_app_setting(
    key: str, default: str = "", db_path: Path | str | None = None
) -> str:
    """Read a key-value setting from SQLite app_settings table."""
    init_db(db_path)
    with get_connection(db_path) as conn:
        row = conn.execute(
            "SELECT value FROM app_settings WHERE key = ?", (key,)
        ).fetchone()
    return str(row["value"]) if row is not None else default


def set_app_setting(
    key: str, value: str, db_path: Path | str | None = None
) -> None:
    """Upsert a key-value setting into SQLite app_settings table."""
    init_db(db_path)
    with get_connection(db_path) as conn:
        conn.execute(
            """
            INSERT INTO app_settings (key, value, updated_at)
            VALUES (?, ?, CURRENT_TIMESTAMP)
            ON CONFLICT(key) DO UPDATE SET
                value = excluded.value,
                updated_at = CURRENT_TIMESTAMP
            """,
            (key, value),
        )


def delete_app_setting(key: str, db_path: Path | str | None = None) -> None:
    """Delete a key from SQLite app_settings table."""
    init_db(db_path)
    with get_connection(db_path) as conn:
        conn.execute("DELETE FROM app_settings WHERE key = ?", (key,))
