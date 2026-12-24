"""Multi-format document uploader and Human-in-the-Loop staging review table."""

from __future__ import annotations

from pathlib import Path
from typing import Any

import pandas as pd
import streamlit as st

from app.core.categorizer import categorize_transaction
from app.core.deduplicator import (
    STATUS_EXACT_BATCH,
    STATUS_EXACT_DB,
    STATUS_NEW,
    STATUS_POTENTIAL_DUP,
    annotate_staging_rows,
)
from app.database import (
    DEFAULT_DB_PATH,
    DEFAULT_UPLOADS_DIR,
    VALID_TYPES,
    fetch_category_rules,
    fetch_transactions,
    fetch_wallets,
    init_db,
    insert_transactions,
)
from app.parsers.csv_handler import parse_csv_content, parse_csv_datetime
from app.parsers.ocr_engine import parse_receipt_image
from app.parsers.pdf_parser import parse_pdf_statement

REFERENCE_CSV_PATH = Path("CSV_2026_12_18_09_00_15.csv")


def _rows_to_staging_df(rows: list[dict[str, Any]]) -> pd.DataFrame:
    if not rows:
        return pd.DataFrame(
            {
                "approved": pd.Series(dtype="bool"),
                "dup_status": pd.Series(dtype="string"),
                "dup_detail": pd.Series(dtype="string"),
                "date_display": pd.Series(dtype="string"),
                "type": pd.Series(dtype="string"),
                "category": pd.Series(dtype="string"),
                "amount": pd.Series(dtype="float"),
                "currency": pd.Series(dtype="string"),
                "memo": pd.Series(dtype="string"),
                "wallet_raw": pd.Series(dtype="string"),
                "source_file": pd.Series(dtype="string"),
            }
        )
    return pd.DataFrame(
        [
            {
                "approved": bool(r.get("approved", True)),
                "dup_status": str(r.get("dup_status", STATUS_NEW)),
                "dup_detail": str(r.get("dup_detail", "")),
                "date_display": str(r["date_display"]),
                "type": str(r["type"]),
                "category": str(r["category"]),
                "amount": float(r["amount"]),
                "currency": str(r.get("currency", "IDR")),
                "memo": str(r.get("memo", "")),
                "wallet_raw": str(r["wallet_raw"]),
                "source_file": str(r.get("source_file", "upload")),
            }
            for r in rows
        ]
    )


def _load_files_into_staging(
    uploaded_files: list[Any],
    default_wallet: str,
    save_archive: bool,
) -> tuple[list[dict[str, Any]], list[str]]:
    staged_rows: list[dict[str, Any]] = []
    messages: list[str] = []

    for uf in uploaded_files:
        raw_bytes = uf.getvalue()
        name = uf.name
        ext = Path(name).suffix.lower()

        if save_archive:
            DEFAULT_UPLOADS_DIR.mkdir(parents=True, exist_ok=True)
            (DEFAULT_UPLOADS_DIR / Path(name).name).write_bytes(raw_bytes)

        if ext == ".csv":
            rows = parse_csv_content(raw_bytes, source_name=name, db_path=DEFAULT_DB_PATH)
            staged_rows.extend(rows)
            messages.append(f"CSV `{name}`: {len(rows)} baris diekstrak.")
        elif ext == ".pdf":
            rows, meta = parse_pdf_statement(
                raw_bytes,
                source_name=name,
                default_wallet=default_wallet,
                db_path=DEFAULT_DB_PATH,
            )
            staged_rows.extend(rows)
            ocr_note = " (OCR fallback)" if meta.get("used_ocr_fallback") else ""
            messages.append(
                f"PDF `{name}` ({meta['parser_used']}{ocr_note}): {len(rows)} baris diekstrak."
            )
        elif ext in (".png", ".jpg", ".jpeg"):
            rows, ocr_info = parse_receipt_image(
                raw_bytes,
                source_name=name,
                default_wallet=default_wallet,
                db_path=DEFAULT_DB_PATH,
            )
            staged_rows.extend(rows)
            messages.append(
                f"Gambar `{name}` ({ocr_info['engine']}, {ocr_info['elapsed_ms']:.0f} ms): "
                f"{len(rows)} draf diekstrak."
            )
        else:
            messages.append(f"Format file `{name}` tidak didukung.")

    return staged_rows, messages


def render_importer() -> None:
    """Render drag-and-drop file uploader and editable staging review table."""
    init_db(DEFAULT_DB_PATH)
    wallets = fetch_wallets(active_only=False, db_path=DEFAULT_DB_PATH)
    wallet_names = [w["name"] for w in wallets] or ["BCA", "SeaBank", "GoPay", "Cash"]

    if "staging_df" not in st.session_state:
        st.session_state["staging_df"] = None
    if "staging_source_type" not in st.session_state:
        st.session_state["staging_source_type"] = "upload"
    if "staging_logs" not in st.session_state:
        st.session_state["staging_logs"] = []

    with st.container(border=True):
        st.markdown(
            "Unggah satu atau beberapa file sekaligus (**CSV**, **PDF Mutasi Bank**, atau **Gambar Struk / QRIS / Bukti Transfer**). "
            "Semua ekstraksi OCR dan kategorisasi berjalan **100% lokal**."
        )
        uploaded_files = st.file_uploader(
            "Pilih atau seret file dokumen keuangan",
            type=["csv", "pdf", "png", "jpg", "jpeg"],
            accept_multiple_files=True,
            key="importer_uploader",
        )

        opt1, opt2, opt3 = st.columns([2, 2, 2], vertical_alignment="bottom")
        with opt1:
            default_wallet = st.selectbox(
                "Dompet Default (jika tidak terdeteksi di struk/PDF)",
                wallet_names,
                index=0,
                key="importer_default_wallet",
            )
        with opt2:
            save_archive = st.toggle(
                "Arsipkan salinan file ke data/uploads/",
                value=False,
                key="importer_save_archive",
            )
        with opt3:
            process_clicked = st.button(
                "Ekstrak ke Staging Area",
                type="primary",
                icon=":material/document_scanner:",
                disabled=not uploaded_files,
                width="stretch",
                key="importer_process_btn",
            )

        if REFERENCE_CSV_PATH.exists():
            if st.button(
                f"Muat File Referensi ({REFERENCE_CSV_PATH.name}) ke Staging",
                icon=":material/upload_file:",
                type="secondary",
                key="importer_load_ref_btn",
            ):
                parsed = parse_csv_content(
                    REFERENCE_CSV_PATH.read_bytes(),
                    source_name=REFERENCE_CSV_PATH.name,
                    db_path=DEFAULT_DB_PATH,
                )
                annotated = annotate_staging_rows(parsed, db_path=DEFAULT_DB_PATH)
                st.session_state["staging_df"] = _rows_to_staging_df(annotated)
                st.session_state["staging_source_type"] = "csv"
                st.session_state["staging_logs"] = [
                    f"CSV `{REFERENCE_CSV_PATH.name}` dimuat ke staging ({len(annotated)} baris)."
                ]

        if process_clicked and uploaded_files:
            with st.spinner("Memproses dokumen secara lokal..."):
                raw_rows, msgs = _load_files_into_staging(
                    uploaded_files, default_wallet=default_wallet, save_archive=save_archive
                )
            annotated = annotate_staging_rows(raw_rows, db_path=DEFAULT_DB_PATH)
            st.session_state["staging_df"] = _rows_to_staging_df(annotated)
            exts = {Path(f.name).suffix.lower().lstrip(".") for f in uploaded_files}
            st.session_state["staging_source_type"] = "+".join(sorted(exts))
            st.session_state["staging_logs"] = msgs

    for msg in st.session_state.get("staging_logs", []):
        st.caption(f"• {msg}")

    staging_df: pd.DataFrame | None = st.session_state.get("staging_df")
    if staging_df is None or staging_df.empty:
        st.info("Belum ada draf di Staging Area. Unggah file di atas untuk memulai review.")
        return

    # Summary counters
    cnt_total = len(staging_df)
    cnt_new = int((staging_df["dup_status"] == STATUS_NEW).sum())
    cnt_pot = int((staging_df["dup_status"] == STATUS_POTENTIAL_DUP).sum())
    cnt_exact = int(staging_df["dup_status"].isin([STATUS_EXACT_DB, STATUS_EXACT_BATCH]).sum())

    m1, m2, m3, m4 = st.columns(4)
    m1.metric("Total Baris Draf", str(cnt_total), border=True)
    m2.metric("Baris Baru", str(cnt_new), border=True)
    m3.metric("Potensi Duplikat (±1 Hari)", str(cnt_pot), border=True)
    m4.metric("Duplikat Persis", str(cnt_exact), border=True)

    if cnt_pot > 0 or cnt_exact > 0:
        st.warning(
            "Baris bertanda **⚠️ Potensi Duplikat** memiliki tanggal ±1 hari, nominal, dan dompet yang sama dengan data tersimpan. "
            "Hapus centang pada kolom **Setuju** jika Anda tidak ingin menyimpannya.",
            title="Peringatan Duplikat Terdeteksi",
            icon=":material/warning:",
        )

    # Known category options for convenient dropdown editing
    rules_cats = {r["target_category"] for r in fetch_category_rules(DEFAULT_DB_PATH)}
    tx_cats = {t["category"] for t in fetch_transactions(db_path=DEFAULT_DB_PATH)}
    cat_options = sorted(rules_cats | tx_cats | {"Makan", "Transportasi", "Belanja", "Transfer", "Others"})

    edited_staging = st.data_editor(
        staging_df,
        key="staging_review_editor",
        num_rows="dynamic",
        hide_index=True,
        width="stretch",
        height=440,
        disabled=["dup_status", "dup_detail", "source_file"],
        column_config={
            "approved": st.column_config.CheckboxColumn("Setuju", width="small"),
            "dup_status": st.column_config.TextColumn("Status Duplikat", width="medium"),
            "dup_detail": st.column_config.TextColumn("Keterangan Duplikat"),
            "date_display": st.column_config.TextColumn("Date (MM/DD/YYYY, H:MM AM/PM)", required=True),
            "type": st.column_config.SelectboxColumn("Type", options=list(VALID_TYPES), required=True),
            "category": st.column_config.SelectboxColumn("Category", options=cat_options, required=True),
            "amount": st.column_config.NumberColumn("Amount", format="%.2f", required=True),
            "currency": st.column_config.TextColumn("Currency", width="small"),
            "memo": st.column_config.TextColumn("Memo"),
            "wallet_raw": st.column_config.TextColumn("Wallet", required=True),
            "source_file": st.column_config.TextColumn("Sumber"),
        },
        alt="Tabel review staging sebelum transaksi disimpan ke database SQLite",
    )

    b1, b2, b3, b4 = st.columns([2, 2, 2, 2])
    with b1:
        if st.button("Hapus Duplikat dari Draf", icon=":material/filter_alt:", width="stretch"):
            kept = edited_staging[
                ~edited_staging["dup_status"].isin([STATUS_EXACT_DB, STATUS_EXACT_BATCH, STATUS_POTENTIAL_DUP])
            ].reset_index(drop=True)
            st.session_state["staging_df"] = kept
            st.rerun()
    with b2:
        if st.button("Jalankan Auto-Kategori", icon=":material/auto_awesome:", width="stretch"):
            updated = edited_staging.copy()
            for idx, r in updated.iterrows():
                if str(r["type"]) == "Transfer":
                    updated.at[idx, "category"] = "Transfer"
                else:
                    updated.at[idx, "category"] = categorize_transaction(
                        str(r["memo"]), str(r["type"]), db_path=DEFAULT_DB_PATH
                    )
            st.session_state["staging_df"] = updated
            st.rerun()
    with b3:
        if st.button("Kosongkan Staging", icon=":material/delete_sweep:", width="stretch"):
            st.session_state["staging_df"] = None
            st.session_state["staging_logs"] = []
            st.rerun()
    with b4:
        commit_clicked = st.button(
            "Simpan ke Database",
            type="primary",
            icon=":material/save:",
            width="stretch",
            key="staging_commit_btn",
        )

    if commit_clicked:
        approved_rows = edited_staging[edited_staging["approved"] == True]  # noqa: E712
        if approved_rows.empty:
            st.warning("Tidak ada baris yang dicentang untuk disimpan.")
            return

        payload: list[dict[str, Any]] = []
        errors: list[str] = []
        for idx, r in approved_rows.iterrows():
            try:
                ts_iso = parse_csv_datetime(str(r["date_display"]))
                payload.append(
                    {
                        "timestamp": ts_iso,
                        "type": str(r["type"]).strip(),
                        "category": str(r["category"]).strip(),
                        "amount": float(r["amount"]),
                        "currency": str(r["currency"] or "IDR").strip(),
                        "memo": "" if pd.isna(r["memo"]) else str(r["memo"]),
                        "wallet_raw": str(r["wallet_raw"]).strip(),
                        "source_file": str(r.get("source_file") or "staging"),
                    }
                )
            except Exception as exc:
                errors.append(f"Baris {idx + 1}: {exc}")

        if errors:
            st.error("\n".join(errors), title="Validasi Staging Gagal")
            return

        src_names = ", ".join(sorted({p["source_file"] for p in payload}))
        inserted, skipped = insert_transactions(
            payload,
            source_file=src_names,
            source_type=st.session_state.get("staging_source_type", "staging"),
            db_path=DEFAULT_DB_PATH,
        )
        st.session_state["staging_df"] = None
        st.session_state["staging_logs"] = []
        st.success(
            f"Berhasil menyimpan **{inserted}** transaksi ke database ({skipped} duplikat dilewati).",
            icon=":material/check_circle:",
        )
        st.rerun()
