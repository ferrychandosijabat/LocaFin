"""LokaFin Streamlit entrypoint with multipage navigation and offline privacy status."""

from __future__ import annotations

import sys
from pathlib import Path

# Ensure workspace root is importable when launched via `streamlit run app/main.py`
ROOT_DIR = Path(__file__).resolve().parent.parent
if str(ROOT_DIR) not in sys.path:
    sys.path.insert(0, str(ROOT_DIR))

import streamlit as st

from app.database import DEFAULT_DB_PATH, init_db
from app.ui.dashboard import render_dashboard, render_transaction_manager
from app.ui.importer import render_importer
from app.ui.settings import render_settings

st.set_page_config(page_icon=":material/account_balance_wallet:", layout="wide")
init_db(DEFAULT_DB_PATH)

with st.sidebar:
    st.markdown("### :material/account_balance_wallet: LokaFin")
    st.caption("Smart Struk, Mutasi & Cashflow Parser")
    st.success(
        "100% Lokal & Offline — tidak ada data yang dikirim ke cloud.",
        icon=":material/verified_user:",
    )

page = st.navigation(
    [
        st.Page(
            render_dashboard,
            title="Dashboard Arus Kas",
            icon=":material/dashboard:",
            url_path="dashboard",
            default=True,
            help="Ringkasan pemasukan, pengeluaran, net cashflow, saldo dompet, dan grafik interaktif.",
        ),
        st.Page(
            render_importer,
            title="Impor & Staging",
            icon=":material/document_scanner:",
            url_path="importer",
            help="Unggah CSV, PDF mutasi bank, atau gambar struk/QRIS ke tabel staging untuk review dan cek duplikat.",
        ),
        st.Page(
            render_transaction_manager,
            title="Manajemen Transaksi",
            icon=":material/receipt_long:",
            url_path="transactions",
            help="Cari, filter, edit inline, tambah transaksi manual, dan ekspor CSV kompatibel referensi.",
        ),
        st.Page(
            render_settings,
            title="Dompet & Aturan",
            icon=":material/tune:",
            url_path="settings",
            help="Kelola saldo awal dompet, aturan auto-kategorisasi lokal, dan log riwayat impor.",
        ),
    ],
    position="sidebar",
)

st.title(page.title, icon=page.icon, anchor=False)
page.run()
