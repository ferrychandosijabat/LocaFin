"""Batch 1 tests for LokaFin v2.1: migrations backup, Decimal precision, Idempotency-Key, quarantine & ZIP integrity."""

from __future__ import annotations

import io
import json
import sqlite3
import tempfile
import zipfile
from datetime import datetime, timedelta
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from app.api.main import app
from app.core.analytics import get_wallet_balances
from app.core.bills_service import create_recurring_bill
from app.core.debts_service import create_debt, list_debts, record_debt_payment
from app.core.export_service import export_full_backup_zip
from app.database import (
    SCHEMA_VERSION,
    delete_transaction,
    fetch_transactions,
    get_connection,
    init_db,
    insert_transactions,
    update_transaction,
    upsert_wallet,
)


def test_schema_migrations_user_version_and_pre_migration_backup(tmp_path: Path) -> None:
    db_path = tmp_path / "legacy_v2.db"
    # Simulate an older v2 DB with user_version = 0 and existing transactions table
    conn = sqlite3.connect(str(db_path))
    conn.execute(
        """
        CREATE TABLE transactions (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            timestamp DATETIME NOT NULL,
            type TEXT NOT NULL,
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
        )
        """
    )
    conn.execute("PRAGMA user_version = 0;")
    conn.commit()
    conn.close()

    init_db(db_path)

    # Pre-migration backup created automatically
    backup_dir = tmp_path / "backups"
    backups = list(backup_dir.glob("legacy_v2_pre_v4_*.db"))
    assert len(backups) == 1

    with get_connection(db_path) as c:
        uv = int(c.execute("PRAGMA user_version;").fetchone()[0])
        assert uv == SCHEMA_VERSION == 4
        versions = {
            int(r[0]) for r in c.execute("SELECT version FROM schema_migrations").fetchall()
        }
        assert {1, 2, 3, 4} <= versions
        tx_cols = {r[1] for r in c.execute("PRAGMA table_info(transactions)").fetchall()}
        assert "idempotency_key" in tx_cols
        dp_cols = {r[1] for r in c.execute("PRAGMA table_info(debt_payments)").fetchall()}
        assert "idempotency_key" in dp_cols


def test_self_transfer_rejected_and_decimal_precision(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    db_path = tmp_path / "decimal_transfer.db"
    monkeypatch.setenv("LOKAFIN_DB_PATH", str(db_path))
    monkeypatch.delenv("LOKAFIN_AUTH_TOKEN", raising=False)
    init_db(db_path)

    with pytest.raises(ValueError, match="tidak boleh sama"):
        insert_transactions(
            [
                {
                    "timestamp": "2026-12-24 10:00:00",
                    "type": "Transfer",
                    "category": "Transfer",
                    "amount": 100000.0,
                    "currency": "IDR",
                    "memo": "Self loop",
                    "wallet_raw": "BCA -> BCA",
                }
            ],
            db_path=db_path,
        )

    upsert_wallet("BCA", initial_balance=0.1, db_path=db_path)
    insert_transactions(
        [
            {
                "timestamp": "2026-12-24 11:00:00",
                "type": "Income",
                "category": "Others",
                "amount": 0.2,
                "currency": "IDR",
                "memo": "Decimal test",
                "wallet_raw": "BCA",
            }
        ],
        db_path=db_path,
    )
    wallets, total = get_wallet_balances(db_path=db_path)
    bca = next(w for w in wallets if w["name"] == "BCA")
    assert bca["balance"] == 0.3
    assert total == 0.3


def test_idempotency_key_prevents_double_submit_on_mutations(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    db_path = tmp_path / "idem_api.db"
    monkeypatch.setenv("LOKAFIN_DB_PATH", str(db_path))
    monkeypatch.delenv("LOKAFIN_AUTH_TOKEN", raising=False)
    init_db(db_path)

    bill = create_recurring_bill(
        title="IndiHome",
        category="IndiHome",
        wallet="BCA",
        amount=250000.0,
        frequency="MONTHLY",
        due_day=25,
        next_due_date="2026-12-25",
        db_path=db_path,
    )
    debt = create_debt(
        title="Cicilan HP",
        debt_type="DEBT_OWED",
        principal_amount=1000000.0,
        db_path=db_path,
    )

    with TestClient(app) as client:
        # 1. Self-transfer returns HTTP 400
        bad_tr = client.post(
            "/api/transactions",
            json={
                "timestamp": "12/24/2026, 9:00 AM",
                "type": "Transfer",
                "category": "Transfer",
                "amount": 50000,
                "currency": "IDR",
                "memo": "Loop",
                "wallet_raw": "BCA -> BCA",
            },
        )
        assert bad_tr.status_code == 400

        # 2. POST /api/transactions with Idempotency-Key
        r1 = client.post(
            "/api/transactions",
            headers={"Idempotency-Key": "tx-key-001"},
            json={
                "timestamp": "12/24/2026, 10:00 AM",
                "type": "Expense",
                "category": "Makan",
                "amount": 35000,
                "currency": "IDR",
                "memo": "Kopi susu",
                "wallet_raw": "GoPay",
            },
        )
        assert r1.status_code == 200
        assert r1.json()["inserted"] == 1
        assert r1.json()["idempotent_replay"] is False

        r2 = client.post(
            "/api/transactions",
            headers={"Idempotency-Key": "tx-key-001"},
            json={
                "timestamp": "12/24/2026, 10:00 AM",
                "type": "Expense",
                "category": "Makan",
                "amount": 35000,
                "currency": "IDR",
                "memo": "Kopi susu",
                "wallet_raw": "GoPay",
            },
        )
        assert r2.status_code == 200
        assert r2.json()["inserted"] == 0
        assert r2.json()["idempotent_replay"] is True

        # 3. POST /api/bills/{id}/pay with Idempotency-Key
        b1 = client.post(
            f"/api/bills/{bill['id']}/pay",
            headers={"Idempotency-Key": "bill-key-001"},
            json={},
        )
        b2 = client.post(
            f"/api/bills/{bill['id']}/pay",
            headers={"Idempotency-Key": "bill-key-001"},
            json={},
        )
        assert b1.status_code == 200 and b2.status_code == 200
        assert b2.json()["idempotent_replay"] is True
        assert b1.json()["transaction_id"] == b2.json()["transaction_id"]
        # next_due_date only advanced ONCE (2027-01-25, not Feb)
        assert b2.json()["bill"]["next_due_date"] == "2027-01-25"

        # 4. POST /api/debts/{id}/payments with Idempotency-Key
        d1 = client.post(
            f"/api/debts/{debt['id']}/payments",
            headers={"Idempotency-Key": "debt-key-001"},
            json={"amount": 400000, "wallet": "BCA", "link_to_transactions": True},
        )
        d2 = client.post(
            f"/api/debts/{debt['id']}/payments",
            headers={"Idempotency-Key": "debt-key-001"},
            json={"amount": 400000, "wallet": "BCA", "link_to_transactions": True},
        )
        assert d1.status_code == 200 and d2.status_code == 200
        assert d2.json()["idempotent_replay"] is True
        assert d2.json()["debt"]["remaining_amount"] == 600000.0
        assert len(d2.json()["debt"]["payments"]) == 1

        # Exactly 3 transactions created in total (1 manual + 1 bill + 1 debt)
        assert len(fetch_transactions(db_path=db_path)) == 3


def test_debt_payment_unlink_and_recalc_on_tx_edit_and_delete(tmp_path: Path) -> None:
    db_path = tmp_path / "debt_unlink.db"
    init_db(db_path)
    debt = create_debt(
        title="Pinjaman Teman",
        debt_type="DEBT_OWED",
        principal_amount=500000.0,
        db_path=db_path,
    )
    pay = record_debt_payment(
        debt_id=debt["id"],
        amount=200000.0,
        wallet="BCA",
        link_to_transactions=True,
        db_path=db_path,
    )
    tx_id = pay["transaction_id"]
    assert tx_id is not None

    # Editing linked transaction amount updates debt_payments & recalculates debt remaining
    assert update_transaction(tx_id, {"amount": -350000.0}, db_path=db_path) is True
    after_edit = list_debts(db_path=db_path)[0]
    assert after_edit["remaining_amount"] == 150000.0
    assert after_edit["status"] == "PARTIAL"
    assert after_edit["payments"][0]["amount"] == 350000.0

    # Deleting linked transaction unlinks transaction_id safely without crashing or leaving dangling ref
    assert delete_transaction(tx_id, db_path=db_path) is True
    after_del = list_debts(db_path=db_path)[0]
    assert after_del["payments"][0]["transaction_id"] is None
    assert after_del["remaining_amount"] == 150000.0


def test_quarantine_lifecycle_and_backup_zip_integrity(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    db_path = tmp_path / "quarantine_zip.db"
    monkeypatch.setenv("LOKAFIN_DB_PATH", str(db_path))
    monkeypatch.delenv("LOKAFIN_AUTH_TOKEN", raising=False)
    init_db(db_path)

    with TestClient(app) as client:
        # 1. Create 24h quarantined item -> cannot promote early
        q1 = client.post(
            "/api/quarantine",
            json={
                "title": "Headset Gaming",
                "amount": 450000,
                "category": "Belanja",
                "wallet": "SeaBank",
                "cool_off_hours": 24,
            },
        )
        assert q1.status_code == 200
        item1_id = q1.json()["item"]["id"]
        assert q1.json()["item"]["can_promote"] is False
        assert client.post(f"/api/quarantine/{item1_id}/promote").status_code == 400

        # Dismiss item1 cleanly
        dis = client.post(f"/api/quarantine/{item1_id}/dismiss")
        assert dis.status_code == 200
        assert dis.json()["item"]["status"] == "DISMISSED"

        # 2. Create already-cooled-off item -> promote creates Expense idempotently
        past_dt = (datetime.now() - timedelta(hours=1)).strftime("%Y-%m-%d %H:%M:%S")
        q2 = client.post(
            "/api/quarantine",
            json={
                "title": "Mouse Wireless",
                "amount": 250000,
                "category": "Belanja",
                "wallet": "BCA",
                "cool_off_until": past_dt,
            },
        )
        assert q2.status_code == 200
        item2_id = q2.json()["item"]["id"]
        assert q2.json()["item"]["can_promote"] is True

        p1 = client.post(
            f"/api/quarantine/{item2_id}/promote",
            headers={"Idempotency-Key": "quar-key-001"},
        )
        p2 = client.post(
            f"/api/quarantine/{item2_id}/promote",
            headers={"Idempotency-Key": "quar-key-001"},
        )
        assert p1.status_code == 200 and p2.status_code == 200
        assert p1.json()["item"]["status"] == "APPROVED"
        assert p2.json()["idempotent_replay"] is True
        txs = fetch_transactions(db_path=db_path)
        assert len(txs) == 1
        assert txs[0]["type"] == "Expense"
        assert txs[0]["amount"] == -250000.0

    # 3. Validate backup ZIP integrity & SQLite integrity_check
    zip_bytes = export_full_backup_zip(db_path=db_path)
    with zipfile.ZipFile(io.BytesIO(zip_bytes), "r") as zf:
        assert zf.testzip() is None
        names = set(zf.namelist())
        assert "lokafin.db" in names
        assert "snapshot.json" in names
        snap = json.loads(zf.read("snapshot.json").decode("utf-8"))
        assert len(snap["transactions"]) == 1

        with tempfile.NamedTemporaryFile(suffix=".db", delete=False) as tmp:
            tmp_db = Path(tmp.name)
            tmp.write(zf.read("lokafin.db"))
        try:
            chk_conn = sqlite3.connect(str(tmp_db))
            assert chk_conn.execute("PRAGMA integrity_check;").fetchone()[0] == "ok"
            chk_conn.close()
        finally:
            tmp_db.unlink(missing_ok=True)
