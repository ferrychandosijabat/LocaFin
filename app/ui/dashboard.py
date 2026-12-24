"""Light-Mode high-contrast dashboard, charts, wallet balances, and transaction manager."""

from __future__ import annotations

from datetime import date, datetime, time, timedelta
from pathlib import Path

import pandas as pd
import plotly.express as px
import plotly.graph_objects as go
import streamlit as st

from app.core.analytics import (
    format_idr,
    get_cashflow_summary,
    get_expense_by_category,
    get_time_series_cashflow,
    get_wallet_balances,
)
from app.core.categorizer import categorize_transaction
from app.database import (
    DEFAULT_DB_PATH,
    VALID_TYPES,
    delete_transaction,
    fetch_known_categories,
    fetch_transactions,
    fetch_wallets,
    init_db,
    insert_transactions,
    resolve_known_category,
    update_transaction,
)
from app.parsers.csv_handler import (
    export_transactions_to_csv,
    format_csv_datetime,
    generate_export_filename,
    parse_csv_content,
    parse_csv_datetime,
)

REFERENCE_CSV_PATH = Path("CSV_2026_12_18_09_00_15.csv")

HIGH_CONTRAST_PALETTE = [
    "#0F766E",
    "#0369A1",
    "#B45309",
    "#7C3AED",
    "#BE123C",
    "#047857",
    "#1D4ED8",
    "#9333EA",
    "#C2410C",
    "#475569",
]


def _resolve_period_bounds(
    period_choice: str,
    anchor_date: date,
    custom_start: date | None = None,
    custom_end: date | None = None,
) -> tuple[str | None, str | None]:
    if period_choice == "Semua":
        return None, None
    if period_choice == "Bulan Ini":
        start_d = anchor_date.replace(day=1)
        return f"{start_d.isoformat()} 00:00:00", f"{anchor_date.isoformat()} 23:59:59"
    if period_choice == "Bulan Lalu":
        first_this = anchor_date.replace(day=1)
        last_prev = first_this - timedelta(days=1)
        first_prev = last_prev.replace(day=1)
        return f"{first_prev.isoformat()} 00:00:00", f"{last_prev.isoformat()} 23:59:59"
    if period_choice == "30 Hari Terakhir":
        start_d = anchor_date - timedelta(days=29)
        return f"{start_d.isoformat()} 00:00:00", f"{anchor_date.isoformat()} 23:59:59"
    if period_choice == "Kustom" and custom_start and custom_end:
        lo, hi = min(custom_start, custom_end), max(custom_start, custom_end)
        return f"{lo.isoformat()} 00:00:00", f"{hi.isoformat()} 23:59:59"
    return None, None


def _render_empty_onboarding() -> None:
    st.info(
        "Database transaksi masih kosong. Anda dapat langsung mengimpor file referensi "
        "atau mengunggah CSV, PDF mutasi bank, dan tangkapan layar struk di halaman Impor & Staging.",
        title="Selamat datang di LokaFin",
        icon=":material/waving_hand:",
    )
    if REFERENCE_CSV_PATH.exists():
        if st.button(
            f"Impor cepat file referensi ({REFERENCE_CSV_PATH.name})",
            type="primary",
            icon=":material/bolt:",
            key="quick_import_ref_csv",
        ):
            parsed = parse_csv_content(
                REFERENCE_CSV_PATH.read_bytes(),
                source_name=REFERENCE_CSV_PATH.name,
                db_path=DEFAULT_DB_PATH,
            )
            inserted, skipped = insert_transactions(
                parsed,
                source_file=REFERENCE_CSV_PATH.name,
                source_type="csv",
                db_path=DEFAULT_DB_PATH,
            )
            st.success(
                f"Berhasil mengimpor {inserted} transaksi ({skipped} duplikat dilewati).",
                icon=":material/check_circle:",
            )
            st.rerun()


def render_dashboard() -> None:
    """Render the main cashflow dashboard, filter chips, wallet balances, and Plotly charts."""
    init_db(DEFAULT_DB_PATH)
    all_tx = fetch_transactions(db_path=DEFAULT_DB_PATH)

    if not all_tx:
        _render_empty_onboarding()
        return

    latest_ts = str(all_tx[0]["timestamp"])[:10]
    latest_date = date.fromisoformat(latest_ts)
    anchor_date = max(date.today(), latest_date)

    wallets = fetch_wallets(active_only=True, db_path=DEFAULT_DB_PATH)
    wallet_names = ["Semua"] + [w["name"] for w in wallets]

    # Quick-Action Filter Chips
    with st.container(border=True):
        col_p, col_w = st.columns([3, 4], vertical_alignment="top")
        with col_p:
            period_choice = st.segmented_control(
                "Rentang Waktu",
                ["Bulan Ini", "Bulan Lalu", "30 Hari Terakhir", "Semua", "Kustom"],
                default="Semua",
                required=True,
                key="dash_period_chip",
            )
        with col_w:
            if len(wallet_names) <= 7:
                wallet_choice = st.segmented_control(
                    "Filter Dompet",
                    wallet_names,
                    default="Semua",
                    required=True,
                    key="dash_wallet_chip",
                )
            else:
                wallet_choice = st.selectbox(
                    "Filter Dompet",
                    wallet_names,
                    index=0,
                    key="dash_wallet_select",
                )

        custom_start = None
        custom_end = None
        if period_choice == "Kustom":
            c1, c2 = st.columns(2)
            earliest_d = date.fromisoformat(str(all_tx[-1]["timestamp"])[:10])
            with c1:
                custom_start = st.date_input("Dari Tanggal", value=earliest_d, key="dash_c_start")
            with c2:
                custom_end = st.date_input("Sampai Tanggal", value=latest_date, key="dash_c_end")

    start_iso, end_iso = _resolve_period_bounds(
        period_choice, anchor_date, custom_start, custom_end
    )
    filtered_tx = fetch_transactions(
        start_dt=start_iso,
        end_dt=end_iso,
        wallet=wallet_choice,
        db_path=DEFAULT_DB_PATH,
    )

    summary = get_cashflow_summary(filtered_tx, wallet_filter=wallet_choice)
    wallet_balances, total_combined = get_wallet_balances(db_path=DEFAULT_DB_PATH, active_only=True)

    selected_balance = total_combined
    balance_label = "Total Saldo Gabungan"
    balance_sub = f"{len(wallet_balances)} dompet aktif"
    if wallet_choice != "Semua":
        match_w = next((w for w in wallet_balances if w["name"] == wallet_choice), None)
        selected_balance = match_w["balance"] if match_w else 0.0
        balance_label = f"Saldo Dompet {wallet_choice}"
        balance_sub = "Termasuk transfer masuk/keluar"

    # 4 High-Contrast KPI Metric Cards
    k1, k2, k3, k4 = st.columns(4)
    with k1:
        st.metric(
            f"Total Pemasukan ({period_choice})",
            format_idr(summary["total_income"]),
            delta=f"{summary['income_count']} transaksi masuk",
            delta_color="off",
            border=True,
            height="stretch",
        )
    with k2:
        st.metric(
            f"Total Pengeluaran ({period_choice})",
            format_idr(summary["total_expense_abs"]),
            delta=f"{summary['expense_count']} transaksi keluar",
            delta_color="off",
            border=True,
            height="stretch",
        )
    with k3:
        net_val = summary["net_cashflow"]
        net_tag = "Surplus" if net_val >= 0 else "Defisit"
        st.metric(
            "Net Cashflow (Non-Transfer)",
            format_idr(net_val, include_sign=True),
            delta=f"{net_tag} | Transfer: {format_idr(summary['transfer_volume'])}",
            delta_color="off",
            border=True,
            height="stretch",
        )
    with k4:
        st.metric(
            balance_label,
            format_idr(selected_balance),
            delta=balance_sub,
            delta_color="off",
            border=True,
            height="stretch",
        )

    # Charts Row
    chart_left, chart_right = st.columns([3, 2], gap="medium")

    with chart_left:
        with st.container(border=True):
            hdr_l, ctrl_l = st.columns([2, 1], vertical_alignment="center")
            with hdr_l:
                st.subheader("Arus Kas Pemasukan vs Pengeluaran", anchor=False)
            with ctrl_l:
                gran = st.segmented_control(
                    "Granularitas",
                    ["Otomatis", "Harian", "Bulanan"],
                    default="Otomatis",
                    required=True,
                    label_visibility="collapsed",
                    key="dash_granularity",
                )
            gran_arg = {"Otomatis": "auto", "Harian": "daily", "Bulanan": "monthly"}[gran]
            ts_df = get_time_series_cashflow(
                filtered_tx, granularity=gran_arg, wallet_filter=wallet_choice
            )

            if ts_df.empty:
                st.info("Tidak ada transaksi Pemasukan/Pengeluaran pada filter ini.")
            else:
                fig_bar = go.Figure()
                fig_bar.add_trace(
                    go.Bar(
                        name="Pemasukan",
                        x=ts_df["Periode"],
                        y=ts_df["Pemasukan"],
                        marker_color="#047857",
                        hovertemplate="<b>%{x}</b><br>Pemasukan: Rp %{y:,.0f}<extra></extra>",
                    )
                )
                fig_bar.add_trace(
                    go.Bar(
                        name="Pengeluaran",
                        x=ts_df["Periode"],
                        y=ts_df["Pengeluaran"],
                        marker_color="#B91C1C",
                        hovertemplate="<b>%{x}</b><br>Pengeluaran: Rp %{y:,.0f}<extra></extra>",
                    )
                )
                fig_bar.update_layout(
                    barmode="group",
                    paper_bgcolor="#FFFFFF",
                    plot_bgcolor="#FFFFFF",
                    font=dict(color="#0F172A", size=12),
                    legend=dict(orientation="h", yanchor="bottom", y=1.02, xanchor="right", x=1),
                    margin=dict(l=16, r=16, t=36, b=24),
                    height=360,
                    xaxis=dict(title=None, showgrid=False, linecolor="#CBD5E1"),
                    yaxis=dict(
                        title="Nominal (IDR)",
                        gridcolor="#E2E8F0",
                        zerolinecolor="#94A3B8",
                        tickprefix="Rp ",
                        tickformat=",.0f",
                    ),
                )
                st.plotly_chart(
                    fig_bar,
                    width="stretch",
                    alt="Grafik batang perbandingan pemasukan dan pengeluaran tanpa distorsi transfer",
                )

    with chart_right:
        with st.container(border=True):
            hdr_r, ctrl_r = st.columns([3, 2], vertical_alignment="center")
            with hdr_r:
                st.subheader("Pengeluaran per Kategori", anchor=False)
            with ctrl_r:
                chart_mode = st.segmented_control(
                    "Jenis Grafik Kategori",
                    ["Bar", "Donat"],
                    default="Bar",
                    required=True,
                    label_visibility="collapsed",
                    key="dash_cat_chart_mode",
                )

            cat_df = get_expense_by_category(filtered_tx, wallet_filter=wallet_choice)
            if cat_df.empty:
                st.info("Belum ada data pengeluaran pada filter ini.")
            else:
                if chart_mode == "Bar":
                    top_df = cat_df.head(12).iloc[::-1]
                    fig_cat = px.bar(
                        top_df,
                        x="Total",
                        y="Kategori",
                        orientation="h",
                        text=top_df["Persentase"].map(lambda p: f"{p:.1f}%"),
                        color_discrete_sequence=["#0F766E"],
                    )
                    fig_cat.update_traces(
                        textposition="outside",
                        hovertemplate="<b>%{y}</b><br>Total: Rp %{x:,.0f}<extra></extra>",
                    )
                    fig_cat.update_layout(
                        paper_bgcolor="#FFFFFF",
                        plot_bgcolor="#FFFFFF",
                        font=dict(color="#0F172A", size=12),
                        margin=dict(l=10, r=40, t=16, b=24),
                        height=360,
                        xaxis=dict(title=None, gridcolor="#E2E8F0", tickprefix="Rp ", tickformat=",.0f"),
                        yaxis=dict(title=None),
                        showlegend=False,
                    )
                else:
                    fig_cat = px.pie(
                        cat_df,
                        names="Kategori",
                        values="Total",
                        hole=0.48,
                        color_discrete_sequence=HIGH_CONTRAST_PALETTE,
                    )
                    fig_cat.update_traces(
                        textinfo="percent+label",
                        textposition="inside",
                        hovertemplate="<b>%{label}</b><br>Rp %{value:,.0f} (%{percent})<extra></extra>",
                    )
                    fig_cat.update_layout(
                        paper_bgcolor="#FFFFFF",
                        font=dict(color="#0F172A", size=12),
                        margin=dict(l=8, r=8, t=16, b=16),
                        height=360,
                        showlegend=False,
                    )
                st.plotly_chart(
                    fig_cat,
                    width="stretch",
                    alt="Proporsi pengeluaran per kategori diurutkan dari nominal terbesar",
                )

    # Wallet Balance Summary Cards
    with st.container(border=True):
        st.subheader("Ringkasan Saldo per Dompet", anchor=False)
        cols_per_row = min(4, max(1, len(wallet_balances)))
        for idx in range(0, len(wallet_balances), cols_per_row):
            chunk = wallet_balances[idx : idx + cols_per_row]
            cols = st.columns(cols_per_row)
            for c_idx, w in enumerate(chunk):
                with cols[c_idx]:
                    st.metric(
                        w["name"],
                        format_idr(w["balance"]),
                        delta=f"Saldo awal: {format_idr(w['initial_balance'])}",
                        delta_color="off",
                        border=True,
                    )


def render_transaction_manager() -> None:
    """Render searchable/filterable transaction table with inline editing, manual entry, and CSV export."""
    init_db(DEFAULT_DB_PATH)
    all_tx = fetch_transactions(db_path=DEFAULT_DB_PATH)
    wallets = fetch_wallets(active_only=False, db_path=DEFAULT_DB_PATH)
    wallet_options = [w["name"] for w in wallets]

    # Manual Transaction Entry Expander
    manual_exp = st.expander(
        "Tambah Transaksi Manual Cepat",
        icon=":material/add_circle:",
        on_change="rerun",
    )
    if manual_exp.open:
        with manual_exp:
            with st.form("manual_tx_form", border=False):
                c1, c2, c3 = st.columns(3)
                with c1:
                    m_date = st.date_input("Tanggal", value=date.today())
                    m_time = st.time_input("Jam", value=time(12, 0))
                with c2:
                    m_type = st.selectbox("Tipe Transaksi", list(VALID_TYPES))
                    m_amount = st.number_input("Nominal (IDR)", min_value=0.0, step=1000.0, value=25000.0)
                with c3:
                    m_src_wallet = st.selectbox("Dompet / Sumber", wallet_options or ["BCA"])
                    m_dst_wallet = st.selectbox(
                        "Dompet Tujuan (Khusus Transfer)",
                        wallet_options or ["SeaBank"],
                        index=min(1, max(0, len(wallet_options) - 1)),
                    )

                known_cats = fetch_known_categories(include_transfer=False, db_path=DEFAULT_DB_PATH)
                cat_choices = [
                    "Otomatis (Rule Engine -> Others)",
                    *known_cats,
                    "Belum ada di daftar (-> Others)",
                ]
                c4, c5 = st.columns([2, 1])
                with c4:
                    m_memo = st.text_input("Memo / Deskripsi", placeholder="Contoh: Makan siang nasi goreng")
                with c5:
                    m_cat = st.selectbox("Kategori", cat_choices)

                if st.form_submit_button("Simpan Transaksi", type="primary", icon=":material/save:"):
                    ts_iso = datetime.combine(m_date, m_time).strftime("%Y-%m-%d %H:%M:%S")
                    if m_type == "Transfer":
                        if m_src_wallet == m_dst_wallet:
                            st.error("Dompet sumber dan tujuan tidak boleh sama untuk Transfer.")
                        else:
                            wallet_raw = f"{m_src_wallet} -> {m_dst_wallet}"
                            cat = "Transfer"
                            inserted, skipped = insert_transactions(
                                [
                                    {
                                        "timestamp": ts_iso,
                                        "type": "Transfer",
                                        "category": cat,
                                        "amount": m_amount,
                                        "currency": "IDR",
                                        "memo": m_memo,
                                        "wallet_raw": wallet_raw,
                                    }
                                ],
                                source_file="manual",
                                source_type="manual",
                                db_path=DEFAULT_DB_PATH,
                            )
                            st.success(f"Transfer tersimpan ({inserted} baru, {skipped} duplikat).")
                            st.rerun()
                    else:
                        if m_cat == "Otomatis (Rule Engine -> Others)":
                            predicted = categorize_transaction(
                                m_memo, m_type, db_path=DEFAULT_DB_PATH
                            )
                            cat = resolve_known_category(
                                predicted, tx_type=m_type, db_path=DEFAULT_DB_PATH
                            )
                        elif m_cat == "Belum ada di daftar (-> Others)":
                            cat = "Others"
                        else:
                            cat = resolve_known_category(
                                m_cat, tx_type=m_type, db_path=DEFAULT_DB_PATH
                            )
                        inserted, skipped = insert_transactions(
                            [
                                {
                                    "timestamp": ts_iso,
                                    "type": m_type,
                                    "category": cat,
                                    "amount": m_amount,
                                    "currency": "IDR",
                                    "memo": m_memo,
                                    "wallet_raw": m_src_wallet,
                                }
                            ],
                            source_file="manual",
                            source_type="manual",
                            db_path=DEFAULT_DB_PATH,
                        )
                        st.success(f"Transaksi tersimpan ({inserted} baru, {skipped} duplikat).")
                        st.rerun()

    if not all_tx:
        st.info("Belum ada transaksi tersimpan. Tambahkan secara manual atau impor di halaman Impor & Staging.")
        return

    all_categories = sorted({str(t["category"]) for t in all_tx})
    with st.container(border=True):
        f1, f2, f3, f4 = st.columns([2, 1, 1, 1])
        with f1:
            q_memo = st.text_input("Cari Memo", placeholder="Ketik kata kunci memo...", key="tx_search_memo")
        with f2:
            f_type = st.selectbox("Tipe", ["Semua", *VALID_TYPES], key="tx_filter_type")
        with f3:
            f_cat = st.selectbox("Kategori", ["Semua", *all_categories], key="tx_filter_cat")
        with f4:
            f_wallet = st.selectbox("Dompet", ["Semua", *wallet_options], key="tx_filter_wallet")

    filtered = fetch_transactions(
        wallet=f_wallet,
        tx_type=f_type,
        category=f_cat,
        search_memo=q_memo,
        db_path=DEFAULT_DB_PATH,
    )

    csv_payload = export_transactions_to_csv(filtered)
    export_name = generate_export_filename()

    bar_left, bar_right = st.columns([3, 2], vertical_alignment="center")
    with bar_left:
        st.caption(f"Menampilkan **{len(filtered)}** dari **{len(all_tx)}** transaksi.")
    with bar_right:
        st.download_button(
            label=f"Export CSV ({len(filtered)} baris)",
            data=csv_payload,
            file_name=export_name,
            mime="text/csv",
            type="primary",
            icon=":material/download:",
            width="stretch",
            key="tx_export_csv_btn",
        )

    if not filtered:
        st.warning("Tidak ada transaksi yang cocok dengan filter.")
        return

    df_edit = pd.DataFrame(
        [
            {
                "id": t["id"],
                "Hapus": False,
                "Date": format_csv_datetime(t["timestamp"]),
                "Type": t["type"],
                "Category": t["category"],
                "Amount": float(t["amount"]),
                "Currency": t["currency"],
                "Memo": t["memo"] or "",
                "Wallet": t["wallet_raw"],
            }
            for t in filtered
        ]
    )

    edited_df = st.data_editor(
        df_edit,
        key="tx_manager_editor",
        hide_index=True,
        width="stretch",
        height=480,
        disabled=["id", "Currency"],
        column_config={
            "id": None,
            "Hapus": st.column_config.CheckboxColumn("Hapus", width="small"),
            "Date": st.column_config.TextColumn("Date (MM/DD/YYYY, H:MM AM/PM)"),
            "Type": st.column_config.SelectboxColumn("Type", options=list(VALID_TYPES), required=True),
            "Category": st.column_config.SelectboxColumn(
                "Category",
                options=fetch_known_categories(include_transfer=True, db_path=DEFAULT_DB_PATH),
                required=True,
            ),
            "Amount": st.column_config.NumberColumn("Amount", format="%.2f", required=True),
            "Currency": st.column_config.TextColumn("Currency", width="small"),
            "Memo": st.column_config.TextColumn("Memo"),
            "Wallet": st.column_config.TextColumn("Wallet", required=True),
        },
        alt="Tabel manajemen transaksi untuk edit inline dan hapus baris",
    )

    if st.button("Simpan Perubahan Tabel", icon=":material/save:", type="secondary", key="save_tx_edits"):
        orig_by_id = {int(row["id"]): row for _, row in df_edit.iterrows()}
        updated_cnt = 0
        deleted_cnt = 0
        errors: list[str] = []

        for _, row in edited_df.iterrows():
            tx_id = int(row["id"])
            if bool(row["Hapus"]):
                if delete_transaction(tx_id, db_path=DEFAULT_DB_PATH):
                    deleted_cnt += 1
                continue

            orig = orig_by_id[tx_id]
            changed = any(
                [
                    str(row["Date"]) != str(orig["Date"]),
                    str(row["Type"]) != str(orig["Type"]),
                    str(row["Category"]) != str(orig["Category"]),
                    abs(float(row["Amount"]) - float(orig["Amount"])) > 1e-6,
                    str(row["Memo"]) != str(orig["Memo"]),
                    str(row["Wallet"]) != str(orig["Wallet"]),
                ]
            )
            if changed:
                try:
                    ts_iso = parse_csv_datetime(str(row["Date"]))
                    update_transaction(
                        tx_id,
                        {
                            "timestamp": ts_iso,
                            "type": str(row["Type"]).strip(),
                            "category": str(row["Category"]).strip(),
                            "amount": float(row["Amount"]),
                            "memo": str(row["Memo"]),
                            "wallet_raw": str(row["Wallet"]).strip(),
                        },
                        db_path=DEFAULT_DB_PATH,
                    )
                    updated_cnt += 1
                except Exception as exc:
                    errors.append(f"Baris ID {tx_id}: {exc}")

        if errors:
            st.error("\n".join(errors), title="Sebagian perubahan gagal disimpan")
        if updated_cnt or deleted_cnt:
            st.success(f"{updated_cnt} transaksi diperbarui, {deleted_cnt} transaksi dihapus.")
            st.rerun()
        elif not errors:
            st.info("Tidak ada perubahan yang terdeteksi.")
