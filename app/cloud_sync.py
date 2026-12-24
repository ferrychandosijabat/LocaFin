"""Optional Turso (libSQL / SQLite Cloud) HTTP Pipeline sync for ephemeral free cloud hosting.

When TURSO_DATABASE_URL and TURSO_AUTH_TOKEN are unset, all functions are fast no-ops
and LokaFin remains 100% local/offline on SQLite.
"""

from __future__ import annotations

import base64
import os
import sqlite3
import threading
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Sequence
from urllib.parse import urlparse

import httpx

SYNC_TABLES: tuple[str, ...] = (
    "accounts",
    "wallets",
    "categories",
    "subcategories",
    "category_rules",
    "transactions",
    "import_logs",
    "category_budgets",
    "recurring_bills",
    "debts",
    "debt_payments",
    "quarantined_items",
    "goals",
    "app_settings",
)

USER_DATA_CHECK_TABLES: tuple[str, ...] = (
    "accounts",
    "transactions",
    "wallets",
    "categories",
    "category_budgets",
    "recurring_bills",
    "debts",
    "goals",
    "category_rules",
)

CLOUD_SCHEMA_STATEMENTS: tuple[str, ...] = (
    """
    CREATE TABLE IF NOT EXISTS accounts (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT UNIQUE NOT NULL,
        sort_order INTEGER DEFAULT 0,
        is_default BOOLEAN DEFAULT 0,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS wallets (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT UNIQUE NOT NULL,
        initial_balance REAL DEFAULT 0.0,
        is_active BOOLEAN DEFAULT 1,
        color TEXT DEFAULT '#0F766E',
        icon TEXT DEFAULT 'wallet',
        account_id INTEGER DEFAULT 1,
        exclude_from_balance BOOLEAN DEFAULT 0,
        is_archived BOOLEAN DEFAULT 0,
        sort_order INTEGER DEFAULT 0
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS categories (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT UNIQUE NOT NULL,
        color TEXT DEFAULT '#0F766E',
        icon TEXT DEFAULT 'tag',
        type TEXT DEFAULT 'EXPENSE',
        sort_order INTEGER DEFAULT 0,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS subcategories (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        category_id INTEGER,
        category_name TEXT NOT NULL,
        name TEXT NOT NULL,
        sort_order INTEGER DEFAULT 0,
        UNIQUE(category_name, name)
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS category_rules (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        keyword TEXT NOT NULL,
        match_type TEXT DEFAULT 'contains',
        target_category TEXT NOT NULL,
        target_type TEXT,
        priority INTEGER DEFAULT 10
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS transactions (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        timestamp DATETIME NOT NULL,
        type TEXT NOT NULL,
        category TEXT NOT NULL,
        subcategory TEXT DEFAULT '',
        amount REAL NOT NULL,
        currency TEXT DEFAULT 'IDR',
        memo TEXT DEFAULT '',
        wallet_raw TEXT NOT NULL,
        source_wallet TEXT NOT NULL,
        target_wallet TEXT,
        source_file TEXT,
        fingerprint TEXT UNIQUE,
        idempotency_key TEXT,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS import_logs (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        filename TEXT NOT NULL,
        source_type TEXT NOT NULL,
        imported_count INTEGER DEFAULT 0,
        skipped_count INTEGER DEFAULT 0,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS category_budgets (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        category TEXT NOT NULL,
        month_key TEXT NOT NULL,
        limit_amount REAL NOT NULL,
        rollover_enabled BOOLEAN DEFAULT 0,
        UNIQUE(category, month_key)
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS recurring_bills (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        title TEXT NOT NULL,
        category TEXT NOT NULL,
        wallet TEXT NOT NULL,
        amount REAL NOT NULL,
        frequency TEXT NOT NULL,
        due_day INTEGER NOT NULL,
        next_due_date DATE NOT NULL,
        auto_remind_days INTEGER DEFAULT 3,
        is_active BOOLEAN DEFAULT 1
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS debts (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        title TEXT NOT NULL,
        counterparty TEXT,
        debt_type TEXT NOT NULL,
        principal_amount REAL NOT NULL,
        remaining_amount REAL NOT NULL,
        due_date DATE,
        status TEXT NOT NULL DEFAULT 'ACTIVE',
        memo TEXT DEFAULT '',
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS debt_payments (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        debt_id INTEGER NOT NULL,
        amount REAL NOT NULL,
        paid_at DATETIME NOT NULL,
        wallet TEXT NOT NULL,
        transaction_id INTEGER,
        note TEXT DEFAULT '',
        idempotency_key TEXT
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS quarantined_items (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        title TEXT NOT NULL,
        amount REAL NOT NULL,
        category TEXT NOT NULL,
        wallet TEXT NOT NULL,
        cool_off_until DATETIME NOT NULL,
        status TEXT NOT NULL DEFAULT 'PENDING',
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS goals (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        account_id INTEGER DEFAULT 1,
        name TEXT NOT NULL,
        target_amount REAL NOT NULL,
        current_amount REAL NOT NULL DEFAULT 0.0,
        target_date DATE,
        color TEXT DEFAULT '#0F766E',
        currency TEXT DEFAULT 'IDR',
        status TEXT NOT NULL DEFAULT 'ONGOING',
        memo TEXT DEFAULT '',
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS app_settings (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        key TEXT UNIQUE NOT NULL,
        value TEXT NOT NULL,
        updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )
    """,
)

CLOUD_ALTER_MIGRATIONS: tuple[tuple[str, str, str], ...] = (
    ("wallets", "account_id", "INTEGER DEFAULT 1"),
    ("wallets", "exclude_from_balance", "BOOLEAN DEFAULT 0"),
    ("wallets", "is_archived", "BOOLEAN DEFAULT 0"),
    ("wallets", "sort_order", "INTEGER DEFAULT 0"),
    ("categories", "type", "TEXT DEFAULT 'EXPENSE'"),
    ("categories", "sort_order", "INTEGER DEFAULT 0"),
    ("transactions", "subcategory", "TEXT DEFAULT ''"),
    ("category_budgets", "name", "TEXT DEFAULT ''"),
    ("category_budgets", "color", "TEXT DEFAULT '#0F766E'"),
    ("category_budgets", "period", "TEXT DEFAULT 'MONTHLY'"),
    ("category_budgets", "day_of_month", "INTEGER DEFAULT 1"),
    ("category_budgets", "is_fix_spending", "BOOLEAN DEFAULT 0"),
    ("recurring_bills", "future_preview_enabled", "BOOLEAN DEFAULT 1"),
    ("debts", "color", "TEXT DEFAULT '#0F766E'"),
    ("debts", "donot_use_wallet", "BOOLEAN DEFAULT 0"),
)

_LOCK = threading.RLock()
_LAST_SYNCED: dict[str, dict[str, dict[int, tuple[Any, ...]]]] = {}
_HYDRATING: set[str] = set()
_MIGRATED_TURSO_HOSTS: set[str] = set()
_CUSTOM_TRANSPORT: httpx.BaseTransport | None = None
_SYNC_STATUS: dict[str, Any] = {
    "last_pull_at": None,
    "last_push_at": None,
    "last_error": None,
    "pushed_batches": 0,
    "pulled_rows": 0,
}


def _now_iso() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def _normalize_turso_http_url(raw_url: str) -> str:
    clean = (raw_url or "").strip().rstrip("/")
    if clean.startswith("libsql://"):
        return "https://" + clean[len("libsql://") :]
    return clean


def _get_turso_credentials() -> tuple[str, str]:
    url = _normalize_turso_http_url(os.environ.get("TURSO_DATABASE_URL", ""))
    token = os.environ.get("TURSO_AUTH_TOKEN", "").strip()
    return url, token


def is_turso_configured() -> bool:
    """Return True when both TURSO_DATABASE_URL and TURSO_AUTH_TOKEN are configured."""
    url, token = _get_turso_credentials()
    return bool(url and token)


def is_hydrating(db_path: Path | str) -> bool:
    return str(Path(db_path).resolve()) in _HYDRATING


def set_custom_transport(transport: httpx.BaseTransport | None) -> None:
    """Inject a mock httpx transport (for offline unit tests)."""
    global _CUSTOM_TRANSPORT
    _CUSTOM_TRANSPORT = transport


def reset_sync_state() -> None:
    """Clear cached baselines and status (useful in unit tests)."""
    with _LOCK:
        _LAST_SYNCED.clear()
        _HYDRATING.clear()
        _MIGRATED_TURSO_HOSTS.clear()
        _SYNC_STATUS.update(
            {
                "last_pull_at": None,
                "last_push_at": None,
                "last_error": None,
                "pushed_batches": 0,
                "pulled_rows": 0,
            }
        )


def get_cloud_sync_status() -> dict[str, Any]:
    """Return safe cloud sync metadata without exposing secrets."""
    url, _ = _get_turso_credentials()
    host = urlparse(url).netloc if url else None
    with _LOCK:
        return {
            "enabled": is_turso_configured(),
            "provider": "turso" if is_turso_configured() else "local",
            "host": host,
            "last_pull_at": _SYNC_STATUS["last_pull_at"],
            "last_push_at": _SYNC_STATUS["last_push_at"],
            "last_error": _SYNC_STATUS["last_error"],
            "pushed_batches": _SYNC_STATUS["pushed_batches"],
            "pulled_rows": _SYNC_STATUS["pulled_rows"],
        }


def _encode_hrana_arg(val: Any) -> dict[str, Any]:
    if val is None:
        return {"type": "null"}
    if isinstance(val, bool):
        return {"type": "integer", "value": "1" if val else "0"}
    if isinstance(val, int):
        return {"type": "integer", "value": str(val)}
    if isinstance(val, float):
        return {"type": "float", "value": float(val)}
    if isinstance(val, (bytes, bytearray)):
        return {"type": "blob", "base64": base64.b64encode(bytes(val)).decode("ascii")}
    return {"type": "text", "value": str(val)}


def _decode_hrana_value(cell: dict[str, Any]) -> Any:
    ctype = cell.get("type")
    if ctype == "null":
        return None
    if ctype == "integer":
        return int(cell.get("value", 0))
    if ctype == "float":
        return float(cell.get("value", 0.0))
    if ctype == "blob":
        return base64.b64decode(cell.get("base64", ""))
    return cell.get("value")


def execute_turso_pipeline(
    statements: Sequence[tuple[str, Sequence[Any]]],
    client: httpx.Client | None = None,
) -> list[dict[str, Any]]:
    """Execute SQL statements atomically via Turso HRANA v2 HTTP Pipeline API."""
    url, token = _get_turso_credentials()
    if not url or not token:
        raise RuntimeError("Turso credentials are not configured.")

    endpoint = f"{url}/v2/pipeline"
    requests_payload: list[dict[str, Any]] = []
    for sql, args in statements:
        stmt_obj: dict[str, Any] = {"sql": sql}
        if args:
            stmt_obj["args"] = [_encode_hrana_arg(a) for a in args]
        requests_payload.append({"type": "execute", "stmt": stmt_obj})
    requests_payload.append({"type": "close"})

    headers = {
        "Authorization": f"Bearer {token}",
        "Content-Type": "application/json",
    }

    owns_client = client is None
    http = client or httpx.Client(timeout=20.0, transport=_CUSTOM_TRANSPORT)
    try:
        resp = http.post(endpoint, json={"requests": requests_payload}, headers=headers)
        resp.raise_for_status()
        data = resp.json()
    finally:
        if owns_client:
            http.close()

    parsed_results: list[dict[str, Any]] = []
    for item in data.get("results", []):
        if item.get("type") == "error":
            err = item.get("error", {})
            raise RuntimeError(f"Turso SQL error: {err.get('message', item)}")
        resp_obj = item.get("response", {})
        if resp_obj.get("type") != "execute":
            continue
        res = resp_obj.get("result", {})
        cols = [str(c.get("name")) for c in res.get("cols", [])]
        rows: list[dict[str, Any]] = []
        for raw_row in res.get("rows", []):
            rows.append(
                {col: _decode_hrana_value(cell) for col, cell in zip(cols, raw_row)}
            )
        parsed_results.append(
            {
                "cols": cols,
                "rows": rows,
                "affected_row_count": int(res.get("affected_row_count", 0)),
            }
        )
    return parsed_results


def _read_local_snapshot(db_path: Path) -> tuple[dict[str, list[str]], dict[str, dict[int, tuple[Any, ...]]]]:
    col_map: dict[str, list[str]] = {}
    table_map: dict[str, dict[int, tuple[Any, ...]]] = {}
    conn = sqlite3.connect(str(db_path), timeout=5.0)
    try:
        for table in SYNC_TABLES:
            rows_meta = conn.execute(f"PRAGMA table_info({table})").fetchall()
            cols = [str(r[1]) for r in rows_meta]
            col_map[table] = cols
            if not cols:
                table_map[table] = {}
                continue
            cur = conn.execute(f"SELECT {', '.join(cols)} FROM {table} ORDER BY id ASC")
            id_idx = cols.index("id")
            table_map[table] = {int(r[id_idx]): tuple(r) for r in cur.fetchall()}
    finally:
        conn.close()
    return col_map, table_map


def _ensure_remote_turso_schema() -> None:
    """Ensure live Turso DB has all v2.2 tables and incremental columns."""
    url, _ = _get_turso_credentials()
    if not url:
        return
    with _LOCK:
        if url in _MIGRATED_TURSO_HOSTS:
            return
    alter_tables = sorted({t for t, _, _ in CLOUD_ALTER_MIGRATIONS})
    probe_stmts: list[tuple[str, Sequence[Any]]] = [(sql, ()) for sql in CLOUD_SCHEMA_STATEMENTS]
    probe_stmts.extend((f"PRAGMA table_info({t})", ()) for t in alter_tables)
    results = execute_turso_pipeline(probe_stmts)
    info_results = results[len(CLOUD_SCHEMA_STATEMENTS) :]
    existing_cols_by_table: dict[str, set[str]] = {}
    for tbl, res in zip(alter_tables, info_results):
        existing_cols_by_table[tbl] = {str(r.get("name", "")) for r in res.get("rows", [])}

    alter_stmts: list[tuple[str, Sequence[Any]]] = []
    for tbl, col, col_def in CLOUD_ALTER_MIGRATIONS:
        if col not in existing_cols_by_table.get(tbl, set()):
            alter_stmts.append((f"ALTER TABLE {tbl} ADD COLUMN {col} {col_def}", ()))
    if alter_stmts:
        execute_turso_pipeline(alter_stmts)
    with _LOCK:
        _MIGRATED_TURSO_HOSTS.add(url)


def pull_from_turso(db_path: Path | str | None = None) -> dict[str, Any]:
    """Hydrate local SQLite from Turso Cloud; if Turso is empty, bootstrap it with local data."""
    if not is_turso_configured():
        return {"enabled": False, "action": "noop"}

    from app.database import DEFAULT_DB_PATH, _resolve_db_path, init_db

    resolved = _resolve_db_path(db_path or DEFAULT_DB_PATH)
    db_key = str(resolved.resolve())
    with _LOCK:
        _HYDRATING.add(db_key)
    try:
        init_db(resolved)
    finally:
        with _LOCK:
            _HYDRATING.discard(db_key)

    stmts: list[tuple[str, Sequence[Any]]] = [(sql, ()) for sql in CLOUD_SCHEMA_STATEMENTS]
    stmts.extend((f"SELECT * FROM {t} ORDER BY id ASC", ()) for t in SYNC_TABLES)

    try:
        _ensure_remote_turso_schema()
        results = execute_turso_pipeline(stmts)
        select_results = results[len(CLOUD_SCHEMA_STATEMENTS) :]
        cloud_tables: dict[str, dict[str, Any]] = {}
        has_cloud_data = False
        total_rows = 0

        for table, res in zip(SYNC_TABLES, select_results):
            cloud_tables[table] = res
            cnt = len(res["rows"])
            total_rows += cnt
            if cnt > 0 and table in USER_DATA_CHECK_TABLES:
                has_cloud_data = True

        if not has_cloud_data:
            with _LOCK:
                _LAST_SYNCED[db_key] = {t: {} for t in SYNC_TABLES}
                _SYNC_STATUS["last_pull_at"] = _now_iso()
                _SYNC_STATUS["last_error"] = None
            push_res = push_to_turso(resolved, force_full=True)
            return {
                "enabled": True,
                "action": "bootstrapped_cloud",
                "pushed": push_res.get("pushed", 0),
            }

        with _LOCK:
            _HYDRATING.add(db_key)
        try:
            conn = sqlite3.connect(str(resolved), timeout=5.0)
            try:
                conn.execute("PRAGMA foreign_keys = OFF;")
                conn.execute("BEGIN;")
                baseline: dict[str, dict[int, tuple[Any, ...]]] = {}
                for table in reversed(SYNC_TABLES):
                    conn.execute(f"DELETE FROM {table}")

                for table in SYNC_TABLES:
                    info = cloud_tables[table]
                    cols = info["cols"]
                    rows = info["rows"]
                    if not cols:
                        baseline[table] = {}
                        continue
                    local_cols = [
                        str(r[1])
                        for r in conn.execute(f"PRAGMA table_info({table})").fetchall()
                    ]
                    use_cols = [c for c in cols if c in local_cols]
                    if not use_cols:
                        baseline[table] = {}
                        continue
                    placeholders = ", ".join("?" for _ in use_cols)
                    sql = (
                        f"INSERT OR REPLACE INTO {table} ({', '.join(use_cols)}) "
                        f"VALUES ({placeholders})"
                    )
                    tuples = [tuple(row.get(c) for c in use_cols) for row in rows]
                    if tuples:
                        conn.executemany(sql, tuples)
                    id_idx = use_cols.index("id")
                    baseline[table] = {int(t[id_idx]): t for t in tuples}
                conn.commit()
                conn.execute("PRAGMA foreign_keys = ON;")
            except Exception:
                conn.rollback()
                raise
            finally:
                conn.close()
        finally:
            with _LOCK:
                _HYDRATING.discard(db_key)

        with _LOCK:
            _LAST_SYNCED[db_key] = baseline
            _SYNC_STATUS["last_pull_at"] = _now_iso()
            _SYNC_STATUS["pulled_rows"] = total_rows
            _SYNC_STATUS["last_error"] = None

        return {"enabled": True, "action": "pulled", "rows": total_rows}
    except Exception as exc:
        with _LOCK:
            _SYNC_STATUS["last_error"] = str(exc)
        raise


def push_to_turso(
    db_path: Path | str | None = None,
    force_full: bool = False,
) -> dict[str, Any]:
    """Push changed/deleted local SQLite rows to Turso Cloud in a single pipeline batch."""
    if not is_turso_configured():
        return {"enabled": False, "pushed": 0}

    from app.database import DEFAULT_DB_PATH, _resolve_db_path

    resolved = _resolve_db_path(db_path or DEFAULT_DB_PATH)
    db_key = str(resolved.resolve())
    if db_key in _HYDRATING:
        return {"enabled": True, "pushed": 0, "skipped": "hydrating"}

    with _LOCK:
        col_map, current = _read_local_snapshot(resolved)
        prev = {t: {} for t in SYNC_TABLES} if force_full else _LAST_SYNCED.get(db_key, {})

        stmts: list[tuple[str, Sequence[Any]]] = [(sql, ()) for sql in CLOUD_SCHEMA_STATEMENTS]
        stmts.append(("PRAGMA foreign_keys = OFF", ()))
        change_count = 0

        if force_full:
            for table in reversed(SYNC_TABLES):
                stmts.append((f"DELETE FROM {table}", ()))
                change_count += 1
        else:
            for table in reversed(SYNC_TABLES):
                deleted_ids = sorted(set(prev.get(table, {}).keys()) - set(current[table].keys()))
                for row_id in deleted_ids:
                    stmts.append((f"DELETE FROM {table} WHERE id = ?", (row_id,)))
                    change_count += 1

        for table in SYNC_TABLES:
            cols = col_map[table]
            if not cols:
                continue
            placeholders = ", ".join("?" for _ in cols)
            upsert_sql = (
                f"INSERT OR REPLACE INTO {table} ({', '.join(cols)}) "
                f"VALUES ({placeholders})"
            )
            prev_table = prev.get(table, {})
            for row_id, row_tuple in current[table].items():
                if force_full or prev_table.get(row_id) != row_tuple:
                    stmts.append((upsert_sql, row_tuple))
                    change_count += 1

        if change_count == 0:
            return {"enabled": True, "pushed": 0}

        stmts.append(("PRAGMA foreign_keys = ON", ()))

        try:
            _ensure_remote_turso_schema()
            execute_turso_pipeline(stmts)
            _LAST_SYNCED[db_key] = current
            _SYNC_STATUS["last_push_at"] = _now_iso()
            _SYNC_STATUS["pushed_batches"] = int(_SYNC_STATUS["pushed_batches"]) + 1
            _SYNC_STATUS["last_error"] = None
            return {"enabled": True, "pushed": change_count}
        except Exception as exc:
            _SYNC_STATUS["last_error"] = str(exc)
            raise
