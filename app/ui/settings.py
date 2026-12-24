"""Wallet configuration, category rule management, live categorizer tester, and import logs."""

from __future__ import annotations

import pandas as pd
import streamlit as st

from app.core.analytics import get_wallet_balances
from app.core.categorizer import explain_categorization
from app.database import (
    DEFAULT_DB_PATH,
    add_category_rule,
    delete_category_rule,
    fetch_category_rules,
    fetch_import_logs,
    fetch_known_categories,
    init_db,
    reset_transactions,
    update_category_rule,
    update_wallet,
    upsert_category,
    upsert_wallet,
)


def render_settings() -> None:
    """Render wallet settings, category rules CRUD, and import history logs."""
    init_db(DEFAULT_DB_PATH)

    # 1. Wallet Management
    with st.container(border=True):
        st.subheader("Manajemen Dompet (Wallet)", anchor=False)
        wallet_rows, total_combined = get_wallet_balances(db_path=DEFAULT_DB_PATH, active_only=False)
        w_df = pd.DataFrame(
            [
                {
                    "id": w["id"],
                    "Nama Dompet": w["name"],
                    "Saldo Awal": float(w["initial_balance"]),
                    "Saldo Saat Ini": float(w["balance"]),
                    "Aktif": bool(w["is_active"]),
                }
                for w in wallet_rows
            ]
        )

        edited_w = st.data_editor(
            w_df,
            key="settings_wallets_editor",
            hide_index=True,
            width="stretch",
            disabled=["id", "Nama Dompet", "Saldo Saat Ini"],
            column_config={
                "id": None,
                "Nama Dompet": st.column_config.TextColumn("Nama Dompet"),
                "Saldo Awal": st.column_config.NumberColumn("Saldo Awal (IDR)", format="%.2f"),
                "Saldo Saat Ini": st.column_config.NumberColumn("Saldo Saat Ini (IDR)", format="%.2f"),
                "Aktif": st.column_config.CheckboxColumn("Aktif"),
            },
            alt="Daftar dompet dan saldo awal untuk perhitungan saldo berjalan",
        )

        col_ws, col_wa = st.columns([2, 3], vertical_alignment="bottom")
        with col_ws:
            if st.button("Simpan Pengaturan Dompet", type="primary", icon=":material/save:", key="save_wallets_btn"):
                for _, row in edited_w.iterrows():
                    update_wallet(
                        int(row["id"]),
                        float(row["Saldo Awal"]),
                        bool(row["Aktif"]),
                        db_path=DEFAULT_DB_PATH,
                    )
                st.success("Pengaturan dompet diperbarui.")
                st.rerun()
        with col_wa:
            with st.form("add_wallet_form", border=False):
                f_c1, f_c2, f_c3 = st.columns([2, 2, 1], vertical_alignment="bottom")
                with f_c1:
                    new_w_name = st.text_input("Dompet Baru", placeholder="Contoh: OVO / Dana / Mandiri")
                with f_c2:
                    new_w_bal = st.number_input("Saldo Awal", value=0.0, step=10000.0)
                with f_c3:
                    if st.form_submit_button("Tambah", icon=":material/add:"):
                        if new_w_name.strip():
                            upsert_wallet(
                                new_w_name.strip(),
                                initial_balance=new_w_bal,
                                is_active=True,
                                db_path=DEFAULT_DB_PATH,
                            )
                            st.success(f"Dompet `{new_w_name.strip()}` ditambahkan.")
                            st.rerun()

    # 2. Category Management & Rules
    with st.container(border=True):
        st.subheader("Daftar Kategori & Aturan Auto-Kategorisasi", anchor=False)
        with st.form("add_category_form", border=False):
            cc1, cc2 = st.columns([3, 1], vertical_alignment="bottom")
            with cc1:
                new_cat_name = st.text_input(
                    "Tambah Kategori Baru",
                    placeholder="Contoh: Hiburan, Skincare, Investasi",
                )
            with cc2:
                if st.form_submit_button("Tambah Kategori", icon=":material/add:"):
                    if new_cat_name.strip():
                        res_cat = upsert_category(new_cat_name.strip(), db_path=DEFAULT_DB_PATH)
                        st.success(f"Kategori `{res_cat['name']}` ditambahkan.")
                        st.rerun()

        known_cats = fetch_known_categories(include_transfer=False, db_path=DEFAULT_DB_PATH)
        st.caption("Kategori aktif: " + ", ".join(known_cats))

        st.divider()
        st.caption(
            "Aturan dijalankan berurutan berdasarkan prioritas tertinggi. Jika tidak cocok, "
            "sistem menggunakan fuzzy matching (>= 80%) terhadap riwayat transaksi."
        )

        t1, t2 = st.columns([3, 1], vertical_alignment="bottom")
        with t1:
            test_memo = st.text_input(
                "Uji Coba Kategorisasi",
                placeholder="Ketik contoh memo: mis. 'Tianlala Da Hong Pao' atau 'Grab Car'",
                key="rule_test_memo",
            )
        with t2:
            test_type = st.selectbox("Tipe Uji", ["Expense", "Income", "Transfer"], key="rule_test_type")

        if test_memo.strip() or test_type == "Transfer":
            res = explain_categorization(test_memo, test_type, db_path=DEFAULT_DB_PATH)
            st.info(
                f"Hasil Prediksi: **{res['category']}** — Metode: `{res['method']}` ({res['detail']})"
            )

        rules = fetch_category_rules(DEFAULT_DB_PATH)
        r_df = pd.DataFrame(
            [
                {
                    "id": r["id"],
                    "Hapus": False,
                    "Keyword": r["keyword"],
                    "Match": r["match_type"],
                    "Target Category": r["target_category"],
                    "Target Type": r["target_type"] or "",
                    "Priority": int(r["priority"]),
                }
                for r in rules
            ]
        )

        edited_r = st.data_editor(
            r_df,
            key="settings_rules_editor",
            hide_index=True,
            width="stretch",
            height=340,
            disabled=["id"],
            column_config={
                "id": None,
                "Hapus": st.column_config.CheckboxColumn("Hapus", width="small"),
                "Keyword": st.column_config.TextColumn("Keyword / Pattern", required=True),
                "Match": st.column_config.SelectboxColumn("Match Type", options=["contains", "regex"], required=True),
                "Target Category": st.column_config.TextColumn("Target Category", required=True),
                "Target Type": st.column_config.SelectboxColumn("Target Type", options=["", "Expense", "Income"]),
                "Priority": st.column_config.NumberColumn("Priority", min_value=1, max_value=100, step=1),
            },
            alt="Tabel aturan kategorisasi transaksi berbasis kata kunci dan regex",
        )

        if st.button("Simpan Perubahan Aturan", icon=":material/save:", type="primary", key="save_rules_btn"):
            for _, row in edited_r.iterrows():
                rid = int(row["id"])
                if bool(row["Hapus"]):
                    delete_category_rule(rid, db_path=DEFAULT_DB_PATH)
                else:
                    update_category_rule(
                        rid,
                        str(row["Keyword"]),
                        str(row["Match"]),
                        str(row["Target Category"]),
                        str(row["Target Type"]) or None,
                        int(row["Priority"]),
                        db_path=DEFAULT_DB_PATH,
                    )
            st.success("Aturan kategorisasi diperbarui.")
            st.rerun()

        with st.form("add_rule_form", border=False):
            st.markdown("**Tambah Aturan Baru**")
            rc1, rc2, rc3, rc4, rc5 = st.columns([2, 1, 2, 1, 1], vertical_alignment="bottom")
            with rc1:
                r_kw = st.text_input("Kata Kunci / Regex", placeholder="mis. kopikenangan")
            with rc2:
                r_match = st.selectbox("Tipe Cocok", ["contains", "regex"])
            with rc3:
                r_cat = st.text_input("Kategori Tujuan", placeholder="mis. Makan")
            with rc4:
                r_ttype = st.selectbox("Filter Tipe", ["Semua", "Expense", "Income"])
            with rc5:
                r_prio = st.number_input("Prioritas", min_value=1, max_value=100, value=15)

            if st.form_submit_button("Tambah Aturan", icon=":material/add:"):
                if r_kw.strip() and r_cat.strip():
                    add_category_rule(
                        r_kw.strip(),
                        r_cat.strip(),
                        match_type=r_match,
                        target_type=None if r_ttype == "Semua" else r_ttype,
                        priority=int(r_prio),
                        db_path=DEFAULT_DB_PATH,
                    )
                    st.success(f"Aturan `{r_kw.strip()}` -> `{r_cat.strip()}` ditambahkan.")
                    st.rerun()

    # 3. Import Logs & Reset Utility
    with st.container(border=True):
        st.subheader("Riwayat Impor & Pemeliharaan Data", anchor=False)
        logs = fetch_import_logs(limit=25, db_path=DEFAULT_DB_PATH)
        if logs:
            st.dataframe(
                pd.DataFrame(logs),
                hide_index=True,
                width="stretch",
                alt="Riwayat log impor dokumen transaksi ke database lokal",
            )
        else:
            st.caption("Belum ada riwayat impor.")

        reset_exp = st.expander("Zona Berbahaya: Reset Transaksi", icon=":material/delete_forever:", on_change="rerun")
        if reset_exp.open:
            with reset_exp:
                st.warning("Tindakan ini menghapus seluruh transaksi dan log impor dari SQLite lokal. Aturan kategori dan daftar dompet tetap dipertahankan.")
                confirm_reset = st.checkbox("Saya yakin ingin menghapus seluruh data transaksi lokal", key="confirm_reset_chk")
                if st.button("Hapus Semua Transaksi", type="primary", disabled=not confirm_reset, key="do_reset_btn"):
                    reset_transactions(DEFAULT_DB_PATH)
                    st.success("Seluruh transaksi telah dihapus.")
                    st.rerun()
