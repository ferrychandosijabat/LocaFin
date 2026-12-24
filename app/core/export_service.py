"""Multi-format export & full local backup engine (CSV, JSON, XLSX, HTML, ZIP)."""

from __future__ import annotations

import html
import io
import json
import sqlite3
import tempfile
import zipfile
from datetime import datetime
from pathlib import Path
from typing import Any

from openpyxl import Workbook
from openpyxl.styles import Font, PatternFill

from app.core.analytics import (
    format_idr,
    get_cashflow_summary,
    get_expense_by_category,
    get_wallet_balances,
)
from app.core.budgets_service import get_monthly_budget_status
from app.core.debts_service import list_debts
from app.core.goals_service import list_goals
from app.database import (
    DEFAULT_DB_PATH,
    DEFAULT_EXPORTS_DIR,
    DEFAULT_UPLOADS_DIR,
    fetch_accounts,
    fetch_category_rules,
    fetch_custom_categories,
    fetch_subcategories,
    fetch_transactions,
    fetch_wallets,
    get_connection,
    get_preferences,
    init_db,
    update_preferences,
)
from app.parsers.csv_handler import export_transactions_to_csv, generate_export_filename


def export_reference_csv(
    start_dt: str | None = None,
    end_dt: str | None = None,
    wallet: str | None = None,
    db_path: Path | str | None = None,
) -> tuple[str, str]:
    """Export transactions into exact reference CSV format and return (csv_text, filename)."""
    resolved = db_path or DEFAULT_DB_PATH
    txs = fetch_transactions(start_dt=start_dt, end_dt=end_dt, wallet=wallet, db_path=resolved)
    return export_transactions_to_csv(txs), generate_export_filename()


def export_json_snapshot(db_path: Path | str | None = None) -> dict[str, Any]:
    """Export full database tables as a structured JSON-serializable snapshot."""
    resolved = db_path or DEFAULT_DB_PATH
    init_db(resolved)
    with get_connection(resolved) as conn:
        budgets = [dict(r) for r in conn.execute("SELECT * FROM category_budgets ORDER BY month_key DESC, category ASC").fetchall()]
        bills = [dict(r) for r in conn.execute("SELECT * FROM recurring_bills ORDER BY next_due_date ASC, id ASC").fetchall()]
        for b in bills:
            if hasattr(b.get("next_due_date"), "isoformat"):
                b["next_due_date"] = b["next_due_date"].isoformat()
        debts = list_debts(db_path=resolved)
        debt_payments = [dict(r) for r in conn.execute("SELECT * FROM debt_payments ORDER BY id ASC").fetchall()]

    return {
        "exported_at": datetime.now().isoformat(timespec="seconds"),
        "version": "2.2.0",
        "accounts": fetch_accounts(db_path=resolved),
        "wallets": fetch_wallets(active_only=False, db_path=resolved),
        "categories": fetch_custom_categories(db_path=resolved),
        "subcategories": fetch_subcategories(db_path=resolved),
        "transactions": fetch_transactions(db_path=resolved),
        "category_rules": fetch_category_rules(db_path=resolved),
        "category_budgets": budgets,
        "recurring_bills": bills,
        "debts": debts,
        "debt_payments": debt_payments,
        "goals": list_goals(db_path=resolved),
        "preferences": get_preferences(db_path=resolved),
    }


def restore_json_snapshot(
    snapshot: dict[str, Any],
    replace_all: bool = False,
    db_path: Path | str | None = None,
) -> dict[str, int]:
    """Restore a LokaFin JSON snapshot into SQLite (and automatically push to Turso if configured)."""
    if not isinstance(snapshot, dict):
        raise ValueError("File snapshot JSON harus berupa objek JSON.")

    known_keys = (
        "wallets",
        "categories",
        "category_rules",
        "transactions",
        "category_budgets",
        "recurring_bills",
        "debts",
    )
    if not any(isinstance(snapshot.get(k), list) for k in known_keys):
        raise ValueError("Struktur JSON tidak dikenal sebagai snapshot LokaFin.")

    resolved = db_path or DEFAULT_DB_PATH
    init_db(resolved)

    counts = {
        "wallets": 0,
        "categories": 0,
        "category_rules": 0,
        "transactions": 0,
        "budgets": 0,
        "bills": 0,
        "debts": 0,
        "debt_payments": 0,
    }

    with get_connection(resolved) as conn:
        conn.execute("PRAGMA foreign_keys = OFF;")
        if replace_all:
            for tbl in (
                "debt_payments",
                "debts",
                "recurring_bills",
                "category_budgets",
                "transactions",
                "category_rules",
                "categories",
                "wallets",
            ):
                conn.execute(f"DELETE FROM {tbl}")

        for w in snapshot.get("wallets") or []:
            if not isinstance(w, dict) or not w.get("name"):
                continue
            conn.execute(
                """
                INSERT INTO wallets (name, initial_balance, is_active, color, icon)
                VALUES (?, ?, ?, ?, ?)
                ON CONFLICT(name) DO UPDATE SET
                    initial_balance = excluded.initial_balance,
                    is_active = excluded.is_active,
                    color = excluded.color,
                    icon = excluded.icon
                """,
                (
                    str(w["name"]).strip(),
                    float(w.get("initial_balance", 0.0)),
                    int(bool(w.get("is_active", True))),
                    str(w.get("color") or "#0F766E"),
                    str(w.get("icon") or "wallet"),
                ),
            )
            counts["wallets"] += 1

        for c in snapshot.get("categories") or []:
            if not isinstance(c, dict) or not c.get("name"):
                continue
            conn.execute(
                """
                INSERT INTO categories (name, color, icon)
                VALUES (?, ?, ?)
                ON CONFLICT(name) DO UPDATE SET
                    color = excluded.color,
                    icon = excluded.icon
                """,
                (
                    str(c["name"]).strip(),
                    str(c.get("color") or "#0F766E"),
                    str(c.get("icon") or "tag"),
                ),
            )
            counts["categories"] += 1

        for r in snapshot.get("category_rules") or []:
            if not isinstance(r, dict) or not r.get("keyword") or not r.get("target_category"):
                continue
            exists = conn.execute(
                """
                SELECT 1 FROM category_rules
                WHERE keyword = ? AND target_category = ? AND COALESCE(match_type, 'contains') = ?
                """,
                (str(r["keyword"]), str(r["target_category"]), str(r.get("match_type") or "contains")),
            ).fetchone()
            if exists is None:
                conn.execute(
                    """
                    INSERT INTO category_rules (keyword, match_type, target_category, target_type, priority)
                    VALUES (?, ?, ?, ?, ?)
                    """,
                    (
                        str(r["keyword"]),
                        str(r.get("match_type") or "contains"),
                        str(r["target_category"]),
                        r.get("target_type"),
                        int(r.get("priority", 10)),
                    ),
                )
                counts["category_rules"] += 1

        for tx in snapshot.get("transactions") or []:
            if not isinstance(tx, dict) or not tx.get("timestamp") or not tx.get("wallet_raw"):
                continue
            cur = conn.execute(
                """
                INSERT OR IGNORE INTO transactions (
                    timestamp, type, category, amount, currency, memo,
                    wallet_raw, source_wallet, target_wallet, source_file, fingerprint
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    str(tx["timestamp"]),
                    str(tx["type"]),
                    str(tx.get("category") or "Others"),
                    float(tx["amount"]),
                    str(tx.get("currency") or "IDR"),
                    "" if tx.get("memo") is None else str(tx.get("memo")),
                    str(tx["wallet_raw"]),
                    str(tx.get("source_wallet") or tx["wallet_raw"]),
                    tx.get("target_wallet"),
                    tx.get("source_file"),
                    tx.get("fingerprint"),
                ),
            )
            if cur.rowcount == 1:
                counts["transactions"] += 1

        for b in snapshot.get("category_budgets") or []:
            if not isinstance(b, dict) or not b.get("category") or not b.get("month_key"):
                continue
            conn.execute(
                """
                INSERT INTO category_budgets (category, month_key, limit_amount, rollover_enabled)
                VALUES (?, ?, ?, ?)
                ON CONFLICT(category, month_key) DO UPDATE SET
                    limit_amount = excluded.limit_amount,
                    rollover_enabled = excluded.rollover_enabled
                """,
                (
                    str(b["category"]),
                    str(b["month_key"]),
                    float(b["limit_amount"]),
                    int(bool(b.get("rollover_enabled", False))),
                ),
            )
            counts["budgets"] += 1

        for bill in snapshot.get("recurring_bills") or []:
            if not isinstance(bill, dict) or not bill.get("title"):
                continue
            if replace_all and bill.get("id") is not None:
                conn.execute(
                    """
                    INSERT OR REPLACE INTO recurring_bills (
                        id, title, category, wallet, amount, frequency, due_day,
                        next_due_date, auto_remind_days, is_active
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                    """,
                    (
                        int(bill["id"]),
                        str(bill["title"]),
                        str(bill["category"]),
                        str(bill["wallet"]),
                        float(bill["amount"]),
                        str(bill["frequency"]),
                        int(bill["due_day"]),
                        str(bill["next_due_date"]),
                        int(bill.get("auto_remind_days", 3)),
                        int(bool(bill.get("is_active", True))),
                    ),
                )
            else:
                conn.execute(
                    """
                    INSERT INTO recurring_bills (
                        title, category, wallet, amount, frequency, due_day,
                        next_due_date, auto_remind_days, is_active
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
                    """,
                    (
                        str(bill["title"]),
                        str(bill["category"]),
                        str(bill["wallet"]),
                        float(bill["amount"]),
                        str(bill["frequency"]),
                        int(bill["due_day"]),
                        str(bill["next_due_date"]),
                        int(bill.get("auto_remind_days", 3)),
                        int(bool(bill.get("is_active", True))),
                    ),
                )
            counts["bills"] += 1

        flat_payments: list[dict[str, Any]] = list(snapshot.get("debt_payments") or [])
        for d in snapshot.get("debts") or []:
            if not isinstance(d, dict) or not d.get("title"):
                continue
            if d.get("id") is not None:
                conn.execute(
                    """
                    INSERT OR REPLACE INTO debts (
                        id, title, counterparty, debt_type, principal_amount,
                        remaining_amount, due_date, status, memo
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
                    """,
                    (
                        int(d["id"]),
                        str(d["title"]),
                        d.get("counterparty"),
                        str(d["debt_type"]),
                        float(d["principal_amount"]),
                        float(d["remaining_amount"]),
                        d.get("due_date"),
                        str(d.get("status") or "ACTIVE"),
                        str(d.get("memo") or ""),
                    ),
                )
            else:
                conn.execute(
                    """
                    INSERT INTO debts (
                        title, counterparty, debt_type, principal_amount,
                        remaining_amount, due_date, status, memo
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
                    """,
                    (
                        str(d["title"]),
                        d.get("counterparty"),
                        str(d["debt_type"]),
                        float(d["principal_amount"]),
                        float(d["remaining_amount"]),
                        d.get("due_date"),
                        str(d.get("status") or "ACTIVE"),
                        str(d.get("memo") or ""),
                    ),
                )
            counts["debts"] += 1
            if not snapshot.get("debt_payments") and isinstance(d.get("payments"), list):
                flat_payments.extend(d["payments"])

        for p in flat_payments:
            if not isinstance(p, dict) or p.get("debt_id") is None:
                continue
            if p.get("id") is not None:
                conn.execute(
                    """
                    INSERT OR REPLACE INTO debt_payments (id, debt_id, amount, paid_at, wallet, transaction_id, note)
                    VALUES (?, ?, ?, ?, ?, ?, ?)
                    """,
                    (
                        int(p["id"]),
                        int(p["debt_id"]),
                        float(p["amount"]),
                        str(p["paid_at"]),
                        str(p["wallet"]),
                        p.get("transaction_id"),
                        str(p.get("note") or ""),
                    ),
                )
            else:
                conn.execute(
                    """
                    INSERT INTO debt_payments (debt_id, amount, paid_at, wallet, transaction_id, note)
                    VALUES (?, ?, ?, ?, ?, ?)
                    """,
                    (
                        int(p["debt_id"]),
                        float(p["amount"]),
                        str(p["paid_at"]),
                        str(p["wallet"]),
                        p.get("transaction_id"),
                        str(p.get("note") or ""),
                    ),
                )
            counts["debt_payments"] += 1

        conn.execute("PRAGMA foreign_keys = ON;")

    if isinstance(snapshot.get("preferences"), dict):
        update_preferences(snapshot["preferences"], db_path=resolved)

    if isinstance(snapshot.get("accounts"), list):
        with get_connection(resolved) as conn:
            for acc in snapshot["accounts"]:
                if not isinstance(acc, dict) or not acc.get("name"):
                    continue
                conn.execute(
                    """
                    INSERT INTO accounts (name, sort_order, is_default)
                    VALUES (?, ?, ?)
                    ON CONFLICT(name) DO UPDATE SET
                        sort_order = excluded.sort_order,
                        is_default = excluded.is_default
                    """,
                    (
                        str(acc["name"]).strip(),
                        int(acc.get("sort_order", 0)),
                        int(bool(acc.get("is_default", False))),
                    ),
                )

    if isinstance(snapshot.get("subcategories"), list):
        with get_connection(resolved) as conn:
            for sub in snapshot["subcategories"]:
                if not isinstance(sub, dict) or not sub.get("category_name") or not sub.get("name"):
                    continue
                conn.execute(
                    """
                    INSERT INTO subcategories (category_id, category_name, name, sort_order)
                    VALUES (?, ?, ?, ?)
                    ON CONFLICT(category_name, name) DO UPDATE SET
                        sort_order = excluded.sort_order
                    """,
                    (
                        sub.get("category_id"),
                        str(sub["category_name"]).strip(),
                        str(sub["name"]).strip(),
                        int(sub.get("sort_order", 0)),
                    ),
                )

    if isinstance(snapshot.get("goals"), list):
        with get_connection(resolved) as conn:
            if replace_all:
                conn.execute("DELETE FROM goals")
            for g in snapshot["goals"]:
                if not isinstance(g, dict) or not g.get("name"):
                    continue
                conn.execute(
                    """
                    INSERT INTO goals (
                        account_id, name, target_amount, current_amount,
                        target_date, color, currency, status, memo
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
                    """,
                    (
                        int(g.get("account_id") or 1),
                        str(g["name"]).strip(),
                        float(g["target_amount"]),
                        float(g.get("current_amount", 0.0)),
                        g.get("target_date"),
                        str(g.get("color") or "#0F766E"),
                        str(g.get("currency") or "IDR"),
                        str(g.get("status") or "ONGOING"),
                        str(g.get("memo") or ""),
                    ),
                )

    return counts


def export_monthly_xlsx(month_key: str, db_path: Path | str | None = None) -> bytes:
    """Generate a 4-sheet Excel monthly financial summary workbook."""
    resolved = db_path or DEFAULT_DB_PATH
    init_db(resolved)

    month_tx = fetch_transactions(
        start_dt=f"{month_key}-01 00:00:00",
        end_dt=f"{month_key}-31 23:59:59",
        db_path=resolved,
    )
    summary = get_cashflow_summary(month_tx)
    cat_df = get_expense_by_category(month_tx)
    budget_data = get_monthly_budget_status(month_key, db_path=resolved)
    wallet_rows, total_combined = get_wallet_balances(db_path=resolved, active_only=False)
    debts = list_debts(db_path=resolved)

    wb = Workbook()
    header_fill = PatternFill(start_color="0F766E", end_color="0F766E", fill_type="solid")
    header_font = Font(color="FFFFFF", bold=True)

    # Sheet 1: Ringkasan Arus Kas
    ws1 = wb.active
    ws1.title = "Ringkasan Arus Kas"
    ws1.append(["LokaFin Monthly Summary", month_key])
    ws1.append(["Metrik", "Nilai (IDR)"])
    for cell in ws1[2]:
        cell.fill = header_fill
        cell.font = header_font
    ws1.append(["Total Pemasukan", summary["total_income"]])
    ws1.append(["Total Pengeluaran", summary["total_expense_abs"]])
    ws1.append(["Net Cashflow (Non-Transfer)", summary["net_cashflow"]])
    ws1.append(["Volume Transfer (Dikecualikan)", summary["transfer_volume"]])
    ws1.append([])
    ws1.append(["Kategori Pengeluaran", "Total (IDR)", "Persentase (%)"])
    for cell in ws1[8]:
        cell.fill = header_fill
        cell.font = header_font
    for _, row in cat_df.iterrows():
        ws1.append([row["Kategori"], float(row["Total"]), float(row["Persentase"])])

    # Sheet 2: Realisasi Anggaran
    ws2 = wb.create_sheet("Realisasi Anggaran")
    ws2.append(["Kategori", "Batas Dasar", "Rollover", "Batas Efektif", "Terpakai", "Sisa", "Persentase (%)", "Status"])
    for cell in ws2[1]:
        cell.fill = header_fill
        cell.font = header_font
    for item in budget_data["items"]:
        ws2.append([
            item["category"],
            item["limit_amount"],
            item["rollover_amount"],
            item["effective_limit"],
            item["spent_amount"],
            item["remaining_amount"],
            item["utilization_pct"],
            item["status"],
        ])

    # Sheet 3: Saldo Dompet
    ws3 = wb.create_sheet("Saldo Dompet")
    ws3.append(["Dompet", "Saldo Awal", "Saldo Saat Ini", "Aktif"])
    for cell in ws3[1]:
        cell.fill = header_fill
        cell.font = header_font
    for w in wallet_rows:
        ws3.append([w["name"], w["initial_balance"], w["balance"], "Ya" if w["is_active"] else "Tidak"])
    ws3.append(["Total Gabungan (Aktif)", "", total_combined, ""])

    # Sheet 4: Hutang & Piutang
    ws4 = wb.create_sheet("Hutang & Piutang")
    ws4.append(["Judul", "Tipe", "Pihak", "Pokok", "Terbayar", "Sisa", "Jatuh Tempo", "Status"])
    for cell in ws4[1]:
        cell.fill = header_fill
        cell.font = header_font
    for d in debts:
        ws4.append([
            d["title"],
            d["debt_type"],
            d["counterparty"],
            d["principal_amount"],
            d["paid_amount"],
            d["remaining_amount"],
            d["due_date"] or "-",
            d["status"],
        ])

    out = io.BytesIO()
    wb.save(out)
    return out.getvalue()


def export_monthly_html(month_key: str, db_path: Path | str | None = None) -> str:
    """Generate a standalone printable Light-Mode HTML monthly financial summary."""
    resolved = db_path or DEFAULT_DB_PATH
    init_db(resolved)
    month_tx = fetch_transactions(
        start_dt=f"{month_key}-01 00:00:00",
        end_dt=f"{month_key}-31 23:59:59",
        db_path=resolved,
    )
    summary = get_cashflow_summary(month_tx)
    budget_data = get_monthly_budget_status(month_key, db_path=resolved)
    wallet_rows, total_combined = get_wallet_balances(db_path=resolved, active_only=True)

    budget_rows_html = "".join(
        f"<tr><td>{html.escape(it['category'])}</td>"
        f"<td>{format_idr(it['effective_limit'])}</td>"
        f"<td>{format_idr(it['spent_amount'])}</td>"
        f"<td>{it['utilization_pct']:.1f}%</td>"
        f"<td><strong>{html.escape(it['status'])}</strong></td></tr>"
        for it in budget_data["items"]
    ) or "<tr><td colspan='5'>Belum ada anggaran pada bulan ini.</td></tr>"

    wallet_rows_html = "".join(
        f"<tr><td>{html.escape(w['name'])}</td><td>{format_idr(w['balance'])}</td></tr>"
        for w in wallet_rows
    )

    return f"""<!DOCTYPE html>
<html lang="id">
<head>
<meta charset="utf-8" />
<title>LokaFin Monthly Report — {html.escape(month_key)}</title>
<style>
  body {{ font-family: system-ui, sans-serif; color: #0F172A; background: #FFFFFF; margin: 2rem auto; max-width: 900px; }}
  h1, h2 {{ color: #0F172A; }}
  .grid {{ display: grid; grid-template-columns: repeat(4, 1fr); gap: 1rem; margin: 1.25rem 0; }}
  .card {{ border: 1px solid #CBD5E1; border-radius: 8px; padding: 1rem; background: #F8FAFC; }}
  .label {{ font-size: 0.85rem; color: #475569; }}
  .val {{ font-size: 1.25rem; font-weight: 700; margin-top: 0.35rem; }}
  table {{ width: 100%; border-collapse: collapse; margin: 1rem 0 2rem; }}
  th, td {{ border: 1px solid #CBD5E1; padding: 0.55rem 0.75rem; text-align: left; }}
  th {{ background: #0F172A; color: #FFFFFF; }}
</style>
</head>
<body>
  <h1>LokaFin — Laporan Bulanan ({html.escape(month_key)})</h1>
  <div class="grid">
    <div class="card"><div class="label">Total Pemasukan</div><div class="val">{format_idr(summary['total_income'])}</div></div>
    <div class="card"><div class="label">Total Pengeluaran</div><div class="val">{format_idr(summary['total_expense_abs'])}</div></div>
    <div class="card"><div class="label">Net Cashflow</div><div class="val">{format_idr(summary['net_cashflow'], include_sign=True)}</div></div>
    <div class="card"><div class="label">Saldo Gabungan</div><div class="val">{format_idr(total_combined)}</div></div>
  </div>
  <h2>Realisasi Anggaran Kategori</h2>
  <table><thead><tr><th>Kategori</th><th>Batas</th><th>Terpakai</th><th>Realisasi</th><th>Status</th></tr></thead><tbody>{budget_rows_html}</tbody></table>
  <h2>Saldo Dompet Aktif</h2>
  <table><thead><tr><th>Dompet</th><th>Saldo</th></tr></thead><tbody>{wallet_rows_html}</tbody></table>
</body>
</html>"""


def export_full_backup_zip(db_path: Path | str | None = None) -> bytes:
    """Create a WAL-checkpointed SQLite backup + snapshot.json + uploads/exports ZIP archive."""
    resolved = Path(db_path) if db_path is not None else DEFAULT_DB_PATH
    init_db(resolved)

    zip_buf = io.BytesIO()
    with tempfile.NamedTemporaryFile(suffix=".db", delete=False) as tmp:
        tmp_db_path = Path(tmp.name)

    try:
        with get_connection(resolved) as src_conn:
            dst_conn = sqlite3.connect(str(tmp_db_path))
            try:
                src_conn.backup(dst_conn)
            finally:
                dst_conn.close()

        snapshot_json = json.dumps(
            export_json_snapshot(resolved), indent=2, ensure_ascii=False, default=str
        )

        with zipfile.ZipFile(zip_buf, mode="w", compression=zipfile.ZIP_DEFLATED) as zf:
            zf.write(tmp_db_path, arcname="lokafin.db")
            zf.writestr("snapshot.json", snapshot_json)

            for folder_name, folder_path in (
                ("uploads", DEFAULT_UPLOADS_DIR),
                ("exports", DEFAULT_EXPORTS_DIR),
            ):
                if folder_path.exists():
                    for file_path in folder_path.rglob("*"):
                        if file_path.is_file():
                            rel = file_path.relative_to(folder_path)
                            zf.write(file_path, arcname=f"{folder_name}/{rel.as_posix()}")
    finally:
        tmp_db_path.unlink(missing_ok=True)

    return zip_buf.getvalue()
