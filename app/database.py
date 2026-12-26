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

SCHEMA_VERSION = 4

DEFAULT_PREFERENCES: dict[str, str] = {
    "carry_over": "0",
    "ignore_future_balance": "0",
    "first_day_of_week": "Monday",
    "first_day_of_month": "1",
    "startup_screen": "transaction",
    "language": "id",
    "smart_reminder": "1",
    "income_color": "#059669",
    "expense_color": "#DC2626",
    "accent_color": "teal",
    "keyboard_zero_mode": "none",
    "currency": "IDR",
    "currency_format": "Rp 1.000.000",
}

_SENSITIVE_SETTING_KEYS = {"auth_secret_hash", "auth_mode"}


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

            -- Incremental LokaFin v2.2 tables
            CREATE TABLE IF NOT EXISTS accounts (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                name TEXT UNIQUE NOT NULL,
                sort_order INTEGER DEFAULT 0,
                is_default BOOLEAN DEFAULT 0,
                created_at DATETIME DEFAULT CURRENT_TIMESTAMP
            );

            CREATE TABLE IF NOT EXISTS goals (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                account_id INTEGER DEFAULT 1,
                name TEXT NOT NULL,
                target_amount REAL NOT NULL CHECK(target_amount > 0),
                current_amount REAL NOT NULL DEFAULT 0.0 CHECK(current_amount >= 0),
                target_date DATE,
                color TEXT DEFAULT '#0F766E',
                currency TEXT DEFAULT 'IDR',
                status TEXT NOT NULL DEFAULT 'ONGOING' CHECK(status IN ('ONGOING', 'ACHIEVED')),
                memo TEXT DEFAULT '',
                created_at DATETIME DEFAULT CURRENT_TIMESTAMP
            );
            CREATE INDEX IF NOT EXISTS idx_goals_status ON goals(status, account_id);

            CREATE TABLE IF NOT EXISTS subcategories (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                category_id INTEGER,
                category_name TEXT NOT NULL,
                name TEXT NOT NULL,
                sort_order INTEGER DEFAULT 0,
                UNIQUE(category_name, name)
            );
            CREATE INDEX IF NOT EXISTS idx_subcategories_cat ON subcategories(category_name);
            """
        )

        # v2.1 incremental columns: idempotency_key on transactions & debt_payments
        tx_cols = {r[1] for r in conn.execute("PRAGMA table_info(transactions)").fetchall()}
        if "idempotency_key" not in tx_cols:
            conn.execute("ALTER TABLE transactions ADD COLUMN idempotency_key TEXT")
        if "subcategory" not in tx_cols:
            conn.execute("ALTER TABLE transactions ADD COLUMN subcategory TEXT DEFAULT ''")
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

        # v2.2 incremental columns on existing tables
        budget_cols = {r[1] for r in conn.execute("PRAGMA table_info(category_budgets)").fetchall()}
        if "name" not in budget_cols:
            conn.execute("ALTER TABLE category_budgets ADD COLUMN name TEXT DEFAULT ''")
        if "color" not in budget_cols:
            conn.execute("ALTER TABLE category_budgets ADD COLUMN color TEXT DEFAULT '#0F766E'")
        if "period" not in budget_cols:
            conn.execute("ALTER TABLE category_budgets ADD COLUMN period TEXT DEFAULT 'MONTHLY'")
        if "day_of_month" not in budget_cols:
            conn.execute("ALTER TABLE category_budgets ADD COLUMN day_of_month INTEGER DEFAULT 1")
        if "is_fix_spending" not in budget_cols:
            conn.execute("ALTER TABLE category_budgets ADD COLUMN is_fix_spending BOOLEAN DEFAULT 0")

        bill_cols = {r[1] for r in conn.execute("PRAGMA table_info(recurring_bills)").fetchall()}
        if "future_preview_enabled" not in bill_cols:
            conn.execute("ALTER TABLE recurring_bills ADD COLUMN future_preview_enabled BOOLEAN DEFAULT 1")

        debt_cols = {r[1] for r in conn.execute("PRAGMA table_info(debts)").fetchall()}
        if "color" not in debt_cols:
            conn.execute("ALTER TABLE debts ADD COLUMN color TEXT DEFAULT '#0F766E'")
        if "donot_use_wallet" not in debt_cols:
            conn.execute("ALTER TABLE debts ADD COLUMN donot_use_wallet BOOLEAN DEFAULT 0")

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
        conn.execute(
            "INSERT OR IGNORE INTO schema_migrations (version, description) VALUES (?, ?)",
            (4, "LokaFin v2.2 multi-account, goals, subcategories, wallet archive/exclude, fix spending & balance rules"),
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
        if "type" not in cat_cols:
            conn.execute("ALTER TABLE categories ADD COLUMN type TEXT DEFAULT 'EXPENSE'")
        if "sort_order" not in cat_cols:
            conn.execute("ALTER TABLE categories ADD COLUMN sort_order INTEGER DEFAULT 0")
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
        if "account_id" not in wallet_cols:
            conn.execute("ALTER TABLE wallets ADD COLUMN account_id INTEGER DEFAULT 1")
        if "exclude_from_balance" not in wallet_cols:
            conn.execute("ALTER TABLE wallets ADD COLUMN exclude_from_balance BOOLEAN DEFAULT 0")
        if "is_archived" not in wallet_cols:
            conn.execute("ALTER TABLE wallets ADD COLUMN is_archived BOOLEAN DEFAULT 0")
        if "sort_order" not in wallet_cols:
            conn.execute("ALTER TABLE wallets ADD COLUMN sort_order INTEGER DEFAULT 0")
        if migrated_style:
            for w_row in conn.execute("SELECT id, name FROM wallets").fetchall():
                def_c, def_i = default_wallet_style(str(w_row["name"]))
                conn.execute(
                    "UPDATE wallets SET color = ?, icon = ? WHERE id = ?",
                    (def_c, def_i, w_row["id"]),
                )

        account_count = conn.execute("SELECT COUNT(*) FROM accounts").fetchone()[0]
        if account_count == 0:
            conn.execute(
                "INSERT OR IGNORE INTO accounts (id, name, sort_order, is_default) VALUES (1, 'Ferry', 0, 1)"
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
                    idempotency_key, subcategory
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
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
                    str(row.get("subcategory") or "").strip(),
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
    account_id: int | None = None,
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
    if account_id is not None:
        clauses.append(
            "(source_wallet IN (SELECT name FROM wallets WHERE COALESCE(account_id, 1) = ?) "
            "OR target_wallet IN (SELECT name FROM wallets WHERE COALESCE(account_id, 1) = ?))"
        )
        params.extend([int(account_id), int(account_id)])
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
        SELECT id, timestamp, type, category, COALESCE(subcategory, '') AS subcategory,
               amount, currency, memo, wallet_raw, source_wallet, target_wallet,
               source_file, fingerprint, created_at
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
        subcat = str(merged.get("subcategory") or "").strip()
        conn.execute(
            """
            UPDATE transactions
            SET timestamp = ?, type = ?, category = ?, subcategory = ?, amount = ?, currency = ?,
                memo = ?, wallet_raw = ?, source_wallet = ?, target_wallet = ?, fingerprint = ?
            WHERE id = ?
            """,
            (
                timestamp_iso,
                tx_type,
                category,
                subcat,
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
    active_only: bool = False,
    include_archived: bool = True,
    account_id: int | None = None,
    db_path: Path | str | None = None,
) -> list[dict[str, Any]]:
    """Return configured wallets ordered by sort_order then id."""
    init_db(db_path)
    clauses: list[str] = []
    params: list[Any] = []
    if active_only:
        clauses.append("is_active = 1 AND COALESCE(is_archived, 0) = 0")
    elif not include_archived:
        clauses.append("COALESCE(is_archived, 0) = 0")
    if account_id is not None:
        clauses.append("COALESCE(account_id, 1) = ?")
        params.append(int(account_id))
    where_sql = f" WHERE {' AND '.join(clauses)}" if clauses else ""
    sql = (
        "SELECT id, name, initial_balance, is_active, "
        "COALESCE(color, '#0F766E') AS color, COALESCE(icon, 'wallet') AS icon, "
        "COALESCE(account_id, 1) AS account_id, "
        "COALESCE(exclude_from_balance, 0) AS exclude_from_balance, "
        "COALESCE(is_archived, 0) AS is_archived, "
        "COALESCE(sort_order, 0) AS sort_order "
        f"FROM wallets{where_sql} ORDER BY COALESCE(sort_order, 0) ASC, id ASC"
    )
    with get_connection(db_path) as conn:
        return [
            {
                **dict(r),
                "is_active": bool(r["is_active"]),
                "exclude_from_balance": bool(r["exclude_from_balance"]),
                "is_archived": bool(r["is_archived"]),
                "account_id": int(r["account_id"] or 1),
                "sort_order": int(r["sort_order"] or 0),
            }
            for r in conn.execute(sql, params).fetchall()
        ]


def upsert_wallet(
    name: str,
    initial_balance: float = 0.0,
    is_active: bool = True,
    color: str | None = None,
    icon: str | None = None,
    account_id: int | None = None,
    exclude_from_balance: bool | None = None,
    is_archived: bool | None = None,
    sort_order: int | None = None,
    db_path: Path | str | None = None,
) -> None:
    """Create or update a wallet with optional color, icon, account, archive, exclude & order."""
    init_db(db_path)
    clean_name = name.strip()
    if not clean_name:
        raise ValueError("Wallet name cannot be empty.")
    def_c, def_i = default_wallet_style(clean_name)
    res_color = normalize_wallet_color(color, fallback=def_c)
    res_icon = normalize_wallet_icon(icon, fallback=def_i)

    with get_connection(db_path) as conn:
        existing = conn.execute(
            """
            SELECT id, color, icon, COALESCE(account_id, 1) AS account_id,
                   COALESCE(exclude_from_balance, 0) AS exclude_from_balance,
                   COALESCE(is_archived, 0) AS is_archived,
                   COALESCE(sort_order, 0) AS sort_order
            FROM wallets WHERE name = ?
            """,
            (clean_name,),
        ).fetchone()
        if existing is None:
            max_order = int(
                conn.execute("SELECT COALESCE(MAX(sort_order), -1) FROM wallets").fetchone()[0]
            )
            conn.execute(
                """
                INSERT INTO wallets (
                    name, initial_balance, is_active, color, icon,
                    account_id, exclude_from_balance, is_archived, sort_order
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    clean_name,
                    float(initial_balance),
                    int(bool(is_active)),
                    res_color,
                    res_icon,
                    int(account_id) if account_id is not None else 1,
                    int(bool(exclude_from_balance)) if exclude_from_balance is not None else 0,
                    int(bool(is_archived)) if is_archived is not None else 0,
                    int(sort_order) if sort_order is not None else max_order + 1,
                ),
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
            keep_acc = int(account_id) if account_id is not None else int(existing["account_id"] or 1)
            keep_exc = (
                int(bool(exclude_from_balance))
                if exclude_from_balance is not None
                else int(existing["exclude_from_balance"] or 0)
            )
            keep_arch = (
                int(bool(is_archived))
                if is_archived is not None
                else int(existing["is_archived"] or 0)
            )
            keep_order = int(sort_order) if sort_order is not None else int(existing["sort_order"] or 0)
            conn.execute(
                """
                UPDATE wallets
                SET initial_balance = ?, is_active = ?, color = ?, icon = ?,
                    account_id = ?, exclude_from_balance = ?, is_archived = ?, sort_order = ?
                WHERE id = ?
                """,
                (
                    float(initial_balance),
                    int(bool(is_active)),
                    keep_color,
                    keep_icon,
                    keep_acc,
                    keep_exc,
                    keep_arch,
                    keep_order,
                    existing["id"],
                ),
            )


def update_wallet(
    wallet_id: int,
    initial_balance: float,
    is_active: bool,
    color: str | None = None,
    icon: str | None = None,
    account_id: int | None = None,
    exclude_from_balance: bool | None = None,
    is_archived: bool | None = None,
    sort_order: int | None = None,
    db_path: Path | str | None = None,
) -> None:
    """Update wallet initial balance, active flag, style, account, archive, exclude & order."""
    init_db(db_path)
    with get_connection(db_path) as conn:
        existing = conn.execute(
            """
            SELECT color, icon, COALESCE(account_id, 1) AS account_id,
                   COALESCE(exclude_from_balance, 0) AS exclude_from_balance,
                   COALESCE(is_archived, 0) AS is_archived,
                   COALESCE(sort_order, 0) AS sort_order
            FROM wallets WHERE id = ?
            """,
            (wallet_id,),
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
        new_acc = int(account_id) if account_id is not None else int(existing["account_id"] or 1)
        new_exc = (
            int(bool(exclude_from_balance))
            if exclude_from_balance is not None
            else int(existing["exclude_from_balance"] or 0)
        )
        new_arch = (
            int(bool(is_archived))
            if is_archived is not None
            else int(existing["is_archived"] or 0)
        )
        new_order = int(sort_order) if sort_order is not None else int(existing["sort_order"] or 0)
        conn.execute(
            """
            UPDATE wallets
            SET initial_balance = ?, is_active = ?, color = ?, icon = ?,
                account_id = ?, exclude_from_balance = ?, is_archived = ?, sort_order = ?
            WHERE id = ?
            """,
            (
                float(initial_balance),
                int(bool(is_active)),
                new_color,
                new_icon,
                new_acc,
                new_exc,
                new_arch,
                new_order,
                wallet_id,
            ),
        )


def reorder_wallets(ordered_ids: list[int], db_path: Path | str | None = None) -> None:
    """Persist wallet display order, placing unlisted wallets after ordered_ids."""
    init_db(db_path)
    with get_connection(db_path) as conn:
        ordered_int = [int(wid) for wid in ordered_ids]
        ordered_set = set(ordered_int)
        all_ids = [
            int(r[0])
            for r in conn.execute(
                "SELECT id FROM wallets ORDER BY COALESCE(sort_order, 0) ASC, id ASC"
            ).fetchall()
        ]
        full_order = ordered_int + [wid for wid in all_ids if wid not in ordered_set]
        for idx, wid in enumerate(full_order):
            conn.execute("UPDATE wallets SET sort_order = ? WHERE id = ?", (idx, wid))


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


def _default_category_type(name: str) -> str:
    low = (name or "").strip().lower()
    if any(k in low for k in ("savings interest", "bunga", "gaji", "salary", "bonus", "cash advance", "penjualan")):
        return "INCOME"
    return "EXPENSE"


def fetch_custom_categories(db_path: Path | str | None = None) -> list[dict[str, Any]]:
    """Return categories stored with custom metadata ordered by sort_order then name."""
    init_db(db_path)
    with get_connection(db_path) as conn:
        rows = conn.execute(
            """
            SELECT id, name, COALESCE(color, '#0F766E') AS color,
                   COALESCE(icon, 'tag') AS icon,
                   COALESCE(type, 'EXPENSE') AS type,
                   COALESCE(sort_order, 0) AS sort_order,
                   created_at
            FROM categories
            ORDER BY COALESCE(sort_order, 0) ASC, LOWER(name) ASC
            """
        ).fetchall()
    return [dict(r) for r in rows]


def upsert_category(
    name: str,
    color: str | None = None,
    icon: str | None = None,
    cat_type: str | None = None,
    sort_order: int | None = None,
    db_path: Path | str | None = None,
) -> dict[str, Any]:
    """Register or update a category (with optional color, icon, type & sort_order)."""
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
    def_t = _default_category_type(canonical)
    res_color = normalize_wallet_color(color, fallback=def_c)
    res_icon = normalize_category_icon(icon, fallback=def_i)
    res_type: str | None = None
    if cat_type is not None and str(cat_type).strip():
        ct = str(cat_type).strip().upper()
        if ct not in ("EXPENSE", "INCOME"):
            raise ValueError("Tipe kategori harus 'EXPENSE' atau 'INCOME'.")
        res_type = ct

    with get_connection(db_path) as conn:
        existing = conn.execute(
            """
            SELECT id, color, icon, COALESCE(type, 'EXPENSE') AS type,
                   COALESCE(sort_order, 0) AS sort_order
            FROM categories WHERE LOWER(name) = LOWER(?)
            """,
            (canonical,),
        ).fetchone()
        if existing is None:
            final_type = res_type or def_t
            final_order = int(sort_order) if sort_order is not None else 0
            conn.execute(
                "INSERT INTO categories (name, color, icon, type, sort_order) VALUES (?, ?, ?, ?, ?)",
                (canonical, res_color, res_icon, final_type, final_order),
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
            final_type = res_type or (str(existing["type"] or def_t).upper())
            final_order = (
                int(sort_order)
                if sort_order is not None
                else int(existing["sort_order"] or 0)
            )
            conn.execute(
                "UPDATE categories SET color = ?, icon = ?, type = ?, sort_order = ? WHERE id = ?",
                (final_color, final_icon, final_type, final_order, existing["id"]),
            )
    return {
        "name": canonical,
        "color": final_color,
        "icon": final_icon,
        "type": final_type,
        "sort_order": final_order,
    }


def update_category_style(
    name: str,
    color: str | None = None,
    icon: str | None = None,
    cat_type: str | None = None,
    sort_order: int | None = None,
    db_path: Path | str | None = None,
) -> dict[str, Any]:
    """Update color, icon, type, and/or sort_order for any non-Transfer category."""
    return upsert_category(
        name, color=color, icon=icon, cat_type=cat_type, sort_order=sort_order, db_path=db_path
    )


def reorder_categories(ordered_names: list[str], db_path: Path | str | None = None) -> None:
    """Persist display sort_order for categories by name."""
    init_db(db_path)
    for idx, raw_name in enumerate(ordered_names):
        name = (raw_name or "").strip()
        if not name or name.lower() == "transfer":
            continue
        upsert_category(name, sort_order=idx, db_path=db_path)


def fetch_subcategories(
    category_name: str | None = None,
    db_path: Path | str | None = None,
) -> list[dict[str, Any]]:
    """Fetch subcategories optionally filtered by parent category_name."""
    init_db(db_path)
    with get_connection(db_path) as conn:
        if category_name and category_name.strip():
            rows = conn.execute(
                """
                SELECT id, category_id, category_name, name, COALESCE(sort_order, 0) AS sort_order
                FROM subcategories
                WHERE LOWER(category_name) = LOWER(?)
                ORDER BY COALESCE(sort_order, 0) ASC, id ASC
                """,
                (category_name.strip(),),
            ).fetchall()
        else:
            rows = conn.execute(
                """
                SELECT id, category_id, category_name, name, COALESCE(sort_order, 0) AS sort_order
                FROM subcategories
                ORDER BY LOWER(category_name) ASC, COALESCE(sort_order, 0) ASC, id ASC
                """
            ).fetchall()
    return [dict(r) for r in rows]


def create_subcategory(
    category_name: str,
    name: str,
    sort_order: int = 0,
    db_path: Path | str | None = None,
) -> dict[str, Any]:
    """Create a subcategory under a parent category."""
    init_db(db_path)
    clean_cat = (category_name or "").strip()
    clean_sub = (name or "").strip()
    if not clean_cat or not clean_sub:
        raise ValueError("Nama kategori dan subkategori wajib diisi.")
    with get_connection(db_path) as conn:
        cat_row = conn.execute(
            "SELECT id, name FROM categories WHERE LOWER(name) = LOWER(?)", (clean_cat,)
        ).fetchone()
        cat_id = int(cat_row["id"]) if cat_row is not None else None
        canonical_cat = str(cat_row["name"]) if cat_row is not None else clean_cat
        conn.execute(
            """
            INSERT INTO subcategories (category_id, category_name, name, sort_order)
            VALUES (?, ?, ?, ?)
            ON CONFLICT(category_name, name) DO UPDATE SET sort_order = excluded.sort_order
            """,
            (cat_id, canonical_cat, clean_sub, int(sort_order)),
        )
        row = conn.execute(
            """
            SELECT id, category_id, category_name, name, COALESCE(sort_order, 0) AS sort_order
            FROM subcategories
            WHERE category_name = ? AND name = ?
            """,
            (canonical_cat, clean_sub),
        ).fetchone()
    return dict(row)


def update_subcategory(
    sub_id: int,
    name: str | None = None,
    sort_order: int | None = None,
    db_path: Path | str | None = None,
) -> dict[str, Any] | None:
    """Update name or sort_order of an existing subcategory."""
    init_db(db_path)
    with get_connection(db_path) as conn:
        existing = conn.execute(
            "SELECT * FROM subcategories WHERE id = ?", (sub_id,)
        ).fetchone()
        if existing is None:
            return None
        new_name = name.strip() if name is not None and name.strip() else str(existing["name"])
        new_order = int(sort_order) if sort_order is not None else int(existing["sort_order"] or 0)
        conn.execute(
            "UPDATE subcategories SET name = ?, sort_order = ? WHERE id = ?",
            (new_name, new_order, sub_id),
        )
        row = conn.execute(
            "SELECT id, category_id, category_name, name, COALESCE(sort_order, 0) AS sort_order FROM subcategories WHERE id = ?",
            (sub_id,),
        ).fetchone()
    return dict(row)


def delete_subcategory(sub_id: int, db_path: Path | str | None = None) -> bool:
    """Delete a subcategory by ID."""
    init_db(db_path)
    with get_connection(db_path) as conn:
        cur = conn.execute("DELETE FROM subcategories WHERE id = ?", (sub_id,))
        return cur.rowcount > 0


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
    meta_by_cat: dict[str, dict[str, Any]] = {}
    subs_by_cat: dict[str, list[dict[str, Any]]] = {}

    with get_connection(db_path) as conn:
        for r in conn.execute(
            """
            SELECT name, COALESCE(type, '') AS type, COALESCE(sort_order, 0) AS sort_order
            FROM categories
            """
        ).fetchall():
            meta_by_cat[str(r["name"]).strip().lower()] = {
                "type": str(r["type"]).strip().upper(),
                "sort_order": int(r["sort_order"] or 0),
            }

        for r in conn.execute(
            """
            SELECT id, category_id, category_name, name, COALESCE(sort_order, 0) AS sort_order
            FROM subcategories
            ORDER BY COALESCE(sort_order, 0) ASC, id ASC
            """
        ).fetchall():
            ck = str(r["category_name"]).strip().lower()
            subs_by_cat.setdefault(ck, []).append(dict(r))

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
        meta = meta_by_cat.get(key, {})
        total_exp = float(st.get("total_expense", 0.0))
        total_inc = float(st.get("total_income", 0.0))
        share = (
            round((total_exp / grand_total_expense) * 100.0, 1)
            if grand_total_expense > 0
            else 0.0
        )
        style = styles.get(cat, {"color": "#0F766E", "icon": "tag"})
        inferred_type = meta.get("type") or _default_category_type(cat)
        items.append(
            {
                "name": cat,
                "color": style["color"],
                "icon": style["icon"],
                "type": inferred_type,
                "sort_order": int(meta.get("sort_order", 0)),
                "subcategories": subs_by_cat.get(key, []),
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
    items.sort(key=lambda x: (x["sort_order"], x["name"].lower()))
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


def get_preferences(db_path: Path | str | None = None) -> dict[str, Any]:
    """Return all user configuration preferences merged with defaults (excluding auth secrets)."""
    init_db(db_path)
    raw: dict[str, str] = dict(DEFAULT_PREFERENCES)
    with get_connection(db_path) as conn:
        for row in conn.execute("SELECT key, value FROM app_settings").fetchall():
            k = str(row["key"])
            if k in _SENSITIVE_SETTING_KEYS:
                continue
            raw[k] = str(row["value"])

    try:
        fdm = min(28, max(1, int(raw.get("first_day_of_month", "1"))))
    except ValueError:
        fdm = 1

    return {
        "carry_over": raw.get("carry_over", "0") == "1",
        "ignore_future_balance": raw.get("ignore_future_balance", "0") == "1",
        "first_day_of_week": raw.get("first_day_of_week", "Monday") if raw.get("first_day_of_week") in ("Monday", "Sunday") else "Monday",
        "first_day_of_month": fdm,
        "startup_screen": raw.get("startup_screen", "transaction"),
        "language": raw.get("language", "id") if raw.get("language") in ("id", "en") else "id",
        "smart_reminder": raw.get("smart_reminder", "1") == "1",
        "income_color": raw.get("income_color", "#059669"),
        "expense_color": raw.get("expense_color", "#DC2626"),
        "accent_color": raw.get("accent_color", "teal") if raw.get("accent_color") in ("teal", "blue", "indigo", "emerald", "violet", "rose", "amber") else "teal",
        "keyboard_zero_mode": raw.get("keyboard_zero_mode", "none") if raw.get("keyboard_zero_mode") in ("none", "000") else "none",
        "currency": raw.get("currency", "IDR") or "IDR",
        "currency_format": raw.get("currency_format", "Rp 1.000.000"),
    }


def update_preferences(
    updates: dict[str, Any], db_path: Path | str | None = None
) -> dict[str, Any]:
    """Persist user configuration preferences into app_settings (never touches auth keys)."""
    init_db(db_path)
    bool_keys = {"carry_over", "ignore_future_balance", "smart_reminder"}
    allowed_keys = set(DEFAULT_PREFERENCES.keys())
    with get_connection(db_path) as conn:
        for k, v in updates.items():
            if k not in allowed_keys or k in _SENSITIVE_SETTING_KEYS:
                continue
            if k in bool_keys:
                val_str = "1" if bool(v) else "0"
            elif k == "first_day_of_month":
                val_str = str(min(28, max(1, int(v))))
            elif k in ("income_color", "expense_color"):
                val_str = normalize_wallet_color(str(v), fallback=DEFAULT_PREFERENCES[k])
            elif k == "accent_color":
                raw_acc = str(v).strip().lower()
                val_str = raw_acc if raw_acc in ("teal", "blue", "indigo", "emerald", "violet", "rose", "amber") else "teal"
            else:
                val_str = str(v).strip()
            conn.execute(
                """
                INSERT INTO app_settings (key, value, updated_at)
                VALUES (?, ?, CURRENT_TIMESTAMP)
                ON CONFLICT(key) DO UPDATE SET
                    value = excluded.value,
                    updated_at = CURRENT_TIMESTAMP
                """,
                (k, val_str),
            )
    return get_preferences(db_path=db_path)


def fetch_accounts(db_path: Path | str | None = None) -> list[dict[str, Any]]:
    """List all accounts ordered by sort_order then id."""
    init_db(db_path)
    with get_connection(db_path) as conn:
        rows = conn.execute(
            """
            SELECT id, name, COALESCE(sort_order, 0) AS sort_order,
                   COALESCE(is_default, 0) AS is_default, created_at
            FROM accounts
            ORDER BY COALESCE(sort_order, 0) ASC, id ASC
            """
        ).fetchall()
    return [
        {
            "id": int(r["id"]),
            "name": str(r["name"]),
            "sort_order": int(r["sort_order"] or 0),
            "is_default": bool(r["is_default"]),
            "created_at": str(r["created_at"]),
        }
        for r in rows
    ]


def create_account(
    name: str,
    is_default: bool = False,
    db_path: Path | str | None = None,
) -> dict[str, Any]:
    """Create a new account."""
    init_db(db_path)
    clean = (name or "").strip()
    if not clean:
        raise ValueError("Nama akun tidak boleh kosong.")
    with get_connection(db_path) as conn:
        max_order = int(
            conn.execute("SELECT COALESCE(MAX(sort_order), -1) FROM accounts").fetchone()[0]
        )
        if is_default:
            conn.execute("UPDATE accounts SET is_default = 0")
        cur = conn.execute(
            "INSERT INTO accounts (name, sort_order, is_default) VALUES (?, ?, ?)",
            (clean, max_order + 1, int(bool(is_default))),
        )
        row = conn.execute(
            "SELECT id, name, sort_order, is_default, created_at FROM accounts WHERE id = ?",
            (cur.lastrowid,),
        ).fetchone()
    return {
        "id": int(row["id"]),
        "name": str(row["name"]),
        "sort_order": int(row["sort_order"] or 0),
        "is_default": bool(row["is_default"]),
        "created_at": str(row["created_at"]),
    }


def update_account(
    account_id: int,
    name: str | None = None,
    is_default: bool | None = None,
    sort_order: int | None = None,
    db_path: Path | str | None = None,
) -> dict[str, Any] | None:
    """Update an existing account."""
    init_db(db_path)
    with get_connection(db_path) as conn:
        existing = conn.execute(
            "SELECT * FROM accounts WHERE id = ?", (account_id,)
        ).fetchone()
        if existing is None:
            return None
        new_name = name.strip() if name is not None and name.strip() else str(existing["name"])
        new_order = int(sort_order) if sort_order is not None else int(existing["sort_order"] or 0)
        new_default = bool(existing["is_default"]) if is_default is None else bool(is_default)
        if new_default:
            conn.execute("UPDATE accounts SET is_default = 0")
        conn.execute(
            "UPDATE accounts SET name = ?, sort_order = ?, is_default = ? WHERE id = ?",
            (new_name, new_order, int(new_default), account_id),
        )
        row = conn.execute(
            "SELECT id, name, sort_order, is_default, created_at FROM accounts WHERE id = ?",
            (account_id,),
        ).fetchone()
    return {
        "id": int(row["id"]),
        "name": str(row["name"]),
        "sort_order": int(row["sort_order"] or 0),
        "is_default": bool(row["is_default"]),
        "created_at": str(row["created_at"]),
    }


def reorder_accounts(ordered_ids: list[int], db_path: Path | str | None = None) -> None:
    """Persist display sort_order for accounts."""
    init_db(db_path)
    with get_connection(db_path) as conn:
        for idx, aid in enumerate(ordered_ids):
            conn.execute("UPDATE accounts SET sort_order = ? WHERE id = ?", (idx, int(aid)))


def delete_account(account_id: int, db_path: Path | str | None = None) -> bool:
    """Delete an account if at least one other account remains; reassign wallets safely."""
    init_db(db_path)
    with get_connection(db_path) as conn:
        total = int(conn.execute("SELECT COUNT(*) FROM accounts").fetchone()[0])
        if total <= 1:
            raise ValueError("Minimal harus ada 1 akun aktif.")
        existing = conn.execute(
            "SELECT id, is_default FROM accounts WHERE id = ?", (account_id,)
        ).fetchone()
        if existing is None:
            return False
        fallback = conn.execute(
            "SELECT id FROM accounts WHERE id != ? ORDER BY is_default DESC, sort_order ASC, id ASC LIMIT 1",
            (account_id,),
        ).fetchone()
        fallback_id = int(fallback["id"])
        conn.execute(
            "UPDATE wallets SET account_id = ? WHERE account_id = ?",
            (fallback_id, account_id),
        )
        conn.execute(
            "UPDATE goals SET account_id = ? WHERE account_id = ?",
            (fallback_id, account_id),
        )
        conn.execute("DELETE FROM accounts WHERE id = ?", (account_id,))
        if bool(existing["is_default"]):
            conn.execute("UPDATE accounts SET is_default = 1 WHERE id = ?", (fallback_id,))
    return True
