# LokaFin — Smart Struk, Mutasi & Cashflow Parser (100% Offline-First)

LokaFin adalah aplikasi pencatatan dan analisis keuangan pribadi yang berjalan **100% lokal / offline** tanpa pengiriman data ke cloud API pihak ketiga.

## Fitur Utama

1. **Multi-Format Document Parser (Staging -> Commit)**
   - **CSV Bidirectional Round-Trip**: Impor dan ekspor penuh sesuai skema `CSV_2026_12_18_09_00_15.csv` (`Date,Type,Category,Amount,Currency,Memo,Wallet`, format tanggal `MM/DD/YYYY, H:MM AM/PM`, tanda negatif untuk `Expense`, positif untuk `Income`/`Transfer`, serta format `"{Sumber} -> {Tujuan}"` untuk transfer antar dompet).
   - **Image OCR Lokal (`rapidocr-onnxruntime` + OpenCV)**: Membaca tangkapan layar bukti transfer, struk belanja, dan QRIS (`.png`, `.jpg`, `.jpeg`) dengan preprocessing kontras & *deskew*.
   - **PDF Mutasi Bank Parser (`pdfplumber` + OCR Fallback)**: Mendukung parser modular (`bca_statement_parser.py`, `seabank_statement_parser.py`, `bni_statement_parser.py`) dengan fallback otomatis ke OCR jika PDF merupakan hasil scan gambar.
2. **Rule-Based Auto-Categorization & Fuzzy History (`rapidfuzz`)**
   - Aturan kata kunci (*contains* & *regex*) yang tersimpan di SQLite (`category_rules`) dan dapat diedit dari antarmuka.
   - Pencocokan fuzzy ($\ge 80\%$) terhadap riwayat transaksi pengguna yang sudah dikonfirmasi.
3. **Human-in-the-Loop Staging & Deteksi Duplikat**
   - Mendeteksi duplikat persis (SHA-256 *fingerprint*) maupun potensi duplikat ($\pm 1$ hari, nominal & dompet sama) sebelum data masuk ke SQLite.
4. **Dashboard Arus Kas & Manajemen Dompet (Light Mode, High-Contrast)**
   - Memisahkan arus kas riil (`Income` vs `Expense`) dari perpindahan antar dompet (`Transfer`) agar laporan tidak terdistorsi.
   - Quick-action filter chips, grafik interaktif Plotly, manajemen transaksi inline, dan Export CSV kapan saja.

## Struktur Proyek

```text
lokafin/
├── .streamlit/config.toml
├── app/
│   ├── main.py
│   ├── database.py
│   ├── parsers/
│   │   ├── csv_handler.py
│   │   ├── ocr_engine.py
│   │   ├── pdf_parser.py
│   │   ├── bca_statement_parser.py
│   │   ├── seabank_statement_parser.py
│   │   ├── bni_statement_parser.py
│   │   └── receipt_regex.py
│   ├── core/
│   │   ├── categorizer.py
│   │   ├── deduplicator.py
│   │   └── analytics.py
│   └── ui/
│       ├── dashboard.py
│       ├── importer.py
│       └── settings.py
├── data/                # Di-ignore oleh .gitignore (lokafin.db, uploads/)
├── tests/
│   ├── test_csv_roundtrip.py
│   ├── test_categorizer.py
│   └── test_parsers.py
└── requirements.txt
```

## Cara Menjalankan

```powershell
# 1. Buat & aktifkan virtual environment
python -m venv .venv
.\.venv\Scripts\Activate.ps1

# 2. Instal dependensi
pip install -r requirements.txt

# 3. Jalankan aplikasi Streamlit (100% lokal)
streamlit run app/main.py
```

## Menjalankan Pengujian Otomatis (`pytest`)

```powershell
.\.venv\Scripts\pytest.exe -v
```

---

## Pembaruan LokaFin v2 (Self-Hosted Multi-Device Money Manager)

Fitur tambahan v2 (tanpa mengubah kompatibilitas CSV & tabel v1):
- **SQLite WAL Mode + `busy_timeout=5000`**: Aman diakses bersamaan dari laptop & HP.
- **Anggaran Bulanan per Kategori (`/api/budgets`)**: Status `SAFE`, `NEAR LIMIT`, `OVER BUDGET`, serta opsi *rollover* (mengecualikan `Transfer`).
- **Recurring Bills (`/api/bills`)**: Jadwal tagihan rutin (`WEEKLY`/`MONTHLY`/`YEARLY`), panel jatuh tempo, dan *One-Tap Catat & Bayar*.
- **Debt & Receivable Tracker (`/api/debts`)**: Pelacakan `DEBT_OWED` & `RECEIVABLE` (`Uang Testing`), cicilan, progress bar, dan opsi *Link ke Transaksi*.
- **Export & Backup (`/api/exports`)**: CSV referensi, JSON snapshot, rekap bulanan `.xlsx`/`.html`, dan backup `.zip` penuh.
- **PWA + Multi-Device LAN / Tailscale + PIN/Token Auth**:
  ```powershell
  # Build frontend PWA (sekali saja atau setelah perubahan frontend)
  cd frontend; npm install; npm run build; cd ..

  # Opsional: aktifkan PIN/Token autentikasi
  $env:LOKAFIN_AUTH_TOKEN = "246810"

  # Jalankan server FastAPI + PWA untuk akses Laptop & HP (LAN / Tailscale)
  .\.venv\Scripts\uvicorn.exe app.api.main:app --host 0.0.0.0 --port 8000
  ```
- **Docker Compose**: `docker compose up --build -d` (membuka port `8000` dengan volume `./data:/app/data`).
