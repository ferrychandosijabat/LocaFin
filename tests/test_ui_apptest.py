"""Streamlit AppTest smoke and interaction tests across empty and populated views."""

from __future__ import annotations

from pathlib import Path

import pytest
from streamlit.testing.v1 import AppTest

from app.database import fetch_transactions, init_db, insert_transactions
from app.parsers.csv_handler import parse_csv_content

REFERENCE_CSV_PATH = Path(__file__).resolve().parent.parent / "CSV_2026_12_18_09_00_15.csv"
APP_MAIN_PATH = Path(__file__).resolve().parent.parent / "app" / "main.py"


def test_ui_onboarding_and_populated_dashboard(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    db_path = tmp_path / "ui_dashboard.db"
    monkeypatch.setenv("LOKAFIN_DB_PATH", str(db_path))

    at = AppTest.from_file(APP_MAIN_PATH, default_timeout=15).run()
    assert not at.exception
    assert len(at.info) >= 1

    # One-click import of reference CSV
    at.button(key="quick_import_ref_csv").click().run()
    assert not at.exception
    assert len(fetch_transactions(db_path=db_path)) == 90

    # Populated dashboard: 4 KPI metrics + 6 wallet cards = 10 metrics, and 2 Plotly charts
    assert len(at.metric) >= 10
    assert len(at.get("plotly_chart")) == 2

    # Switch category chart mode to Donut
    at.segmented_control(key="dash_cat_chart_mode").set_value("Donat").run()
    assert not at.exception
    assert len(at.get("plotly_chart")) == 2


def test_ui_all_page_renderers_with_populated_db(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    db_path = tmp_path / "ui_pages.db"
    monkeypatch.setenv("LOKAFIN_DB_PATH", str(db_path))
    init_db(db_path)

    parsed = parse_csv_content(
        REFERENCE_CSV_PATH.read_bytes(), source_name=REFERENCE_CSV_PATH.name, db_path=db_path
    )
    insert_transactions(parsed, source_file=REFERENCE_CSV_PATH.name, source_type="csv", db_path=db_path)

    def _run_importer() -> None:
        from app.ui.importer import render_importer

        render_importer()

    def _run_tx_manager() -> None:
        from app.ui.dashboard import render_transaction_manager

        render_transaction_manager()

    def _run_settings() -> None:
        from app.ui.settings import render_settings

        render_settings()

    # Importer page: load reference CSV into staging review table
    at_imp = AppTest.from_function(_run_importer).run(timeout=15)
    assert not at_imp.exception
    at_imp.button(key="importer_load_ref_btn").click().run(timeout=15)
    assert not at_imp.exception
    assert len(at_imp.data_editor) == 1
    assert len(at_imp.data_editor[0].value) == 90

    # Transaction manager page: verify 90-row table & search filter
    at_tx = AppTest.from_function(_run_tx_manager).run(timeout=15)
    assert not at_tx.exception
    assert len(at_tx.data_editor) == 1
    assert len(at_tx.data_editor[0].value) == 90

    at_tx.text_input(key="tx_search_memo").set_value("pangsit").run(timeout=15)
    assert not at_tx.exception
    assert len(at_tx.data_editor[0].value) == 2

    # Settings page: verify wallets, rules, live categorizer tester, and import logs
    at_set = AppTest.from_function(_run_settings).run(timeout=15)
    assert not at_set.exception
    at_set.text_input(key="rule_test_memo").set_value("Grab Car Rawa Buaya").run(timeout=15)
    assert not at_set.exception
    assert any("Transportasi" in m.value for m in at_set.info)
