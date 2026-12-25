# Money Compass

Aplikasi pencatat dan pengelola keuangan pribadi **mobile-first** yang mendukung mode **local-first / offline-first** sekaligus **cloud deploy gratis** via **Vercel + Turso (libSQL)**.

- **Live App:** https://money-compass.vercel.app
- **Repository:** https://github.com/ferrychandosijabat/LocaFin
- **Auto-Deploy:** Aktif — setiap `git push` ke branch `main` otomatis membangun & memperbarui Vercel.

---

## Ringkasan Arsitektur

Money Compass berjalan dalam dua mode fleksibel dengan basis kode yang sama:

| Mode | Stack | Database | Cocok Untuk |
| :--- | :--- | :--- | :--- |
| **Cloud (Vercel + Turso)** | FastAPI Serverless (`api/index.py`) + React/Vite PWA (`frontend/dist`) | SQLite lokal `/tmp/lokafin.db` + sync **Turso HRANA v2** | Akses harian dari HP & laptop di mana saja tanpa laptop nyala |
| **Lokal / Self-Hosted** | FastAPI + Uvicorn (atau Docker / Streamlit legacy UI) | SQLite WAL (`data/lokafin.db`) | Privasi penuh, OCR struk gambar lokal (OpenCV + RapidOCR) |

---

## Fitur Utama

### 1. Dashboard, Quick-Entry & Halaman Transaksi
- Ringkasan **Overview** (`Income`, `Expense`, `Total`, `Carry over`, dan `Total Saldo Gabungan` yang menyertakan `initial_balance` setiap dompet).
- Memisahkan arus kas riil (`Income`/`Expense`) dari perpindahan antar dompet (`Transfer`) agar metrik tidak terdistorsi.
- **Filter Periode Fleksibel**: stepper periode (`< >`) + 1 tombol pemilih mode (`Daily`, `Weekly`, `Monthly`, `Quarterly`, `Yearly`, `All`, dan `Custom` Start–End date).
- **Daftar Transaksi Harian Bersama (`DailyTransactionList`)**: dikelompokkan per tanggal dengan badge tanggal menonjol dan latar header kontras; dipakai konsisten di Dashboard dan Wallet.
- **Menu Tombol `+` di Navigation Bar**: klik `+` menampilkan pilihan **Tambah Cepat** (`QuickEntrySheet` 1 tangan dengan chip nominal `15rb`, `25rb`, `50rb`, `100rb` & parser natural seperti `"kopi 24rb gopay"`) dan **Tambah Manual** (`TransactionPage`).
- **Halaman Detail, Tambah, Edit & Duplikat Transaksi (`TransactionPage`)**: klik transaksi dari Dashboard, Calendar, Wallet, maupun Kategori selalu membuka halaman detail transaksi dengan tombol **Duplikat**, **Edit**, **Hapus** (konfirmasi), dan **Kembali**. Form memakai 2 picker terpisah (**Tanggal** & **Waktu**) serta layar pemilih khusus **Select wallet** dan **Select Category** (tab `INCOME`/`EXPENSE`, pencarian, subkategori, serta tombol **+ Tambah** dompet/kategori/subkategori langsung).
- **Navigasi & Back Button HP**: tombol/gesture Back di HP mundur ke halaman/view sebelumnya (bukan keluar aplikasi), dan klik tab `Transaction` selalu kembali ke Dashboard.
- **Offline Queue** otomatis menyimpan mutasi saat jaringan terputus dan mengirim ulang dengan `Idempotency-Key` saat koneksi kembali.
- **Mode Gelap / Terang** (default terang), **Multi-Akun**, dan **Mode Review**.

### 2. Dompet & Kategori Kustom
- **Dashboard Dompet (`CategoriesWallets`)**: tambah/edit dompet membuka halaman baru penuh. Klik kartu dompet membuka halaman **Detail Dompet** berisi ikon, dropdown ganti dompet, tombol **Adjust Balance** (otomatis mencatat transaksi `Adjustment` sebesar selisih), jumlah transaksi (`Masuk`, `Keluar`, `Transfer`), ringkasan kategori, dan tombol **Lihat Semua** (tampilan ala Dashboard khusus untuk dompet tersebut).
- **Dashboard Kategori (`CategoriesDashboard`)**: tambah/edit kategori membuka halaman baru penuh lengkap dengan pengelolaan **subkategori** (mis. `Makan` → `Jajan`, `Online Food`, `Lauk Pauk`), proporsi pengeluaran, aturan auto-categorization, dan daftar transaksi yang dapat diklik ke detailnya.
- Kustomisasi **warna** (palet 28 warna + input kode Hex `#RRGGBB` / `#RGB`) dan **ikon** (12 ikon dompet, 58 ikon kategori).

### 3. Anggaran Bulanan (`Budgets`)
- Batas anggaran per `Category` per bulan (`YYYY-MM`), dihitung hanya dari transaksi `Expense` (mengecualikan `Transfer`).
- Status akurat tanpa terpotong: `SAFE` (< 75%), `NEAR LIMIT` (75–100%), `OVER BUDGET` (> 100%).
- Fitur **Salin Anggaran Bulan Lalu** dengan opsi **rollover** sisa anggaran.

### 4. Tagihan Berulang (`Bills`)
- Jadwal tagihan rutin (`WEEKLY`, `MONTHLY`, `YEARLY`), hari jatuh tempo, dan pengingat otomatis (`auto_remind_days`).
- Status: `OVERDUE`, `DUE TODAY`, `UPCOMING`, `SCHEDULED`.
- Aksi **Catat & Bayar Sekarang**: membuat transaksi `Expense` dan memajukan `next_due_date` secara atomik (mendukung `Idempotency-Key`).

### 5. Hutang, Piutang & Talangan (`Debts`)
- Mendukung `DEBT_OWED` (hutang/cicilan) dan `RECEIVABLE` (piutang/dana talangan seperti `Uang Testing`).
- Riwayat pembayaran (`debt_payments`), progress bar pelunasan, status `ACTIVE` / `PARTIAL` / `PAID`.
- Opsi menghubungkan pembayaran ke `transactions` tanpa menggandakan saldo, serta *unlink/recalc* otomatis jika transaksi terkait diubah/dihapus.

### 6. Insights & Karantina Impulsif (`Insights`)
- **Safe-to-Spend & Payday Runway**: estimasi batas belanja harian aman hingga tanggal gajian/tagihan berikutnya.
- **Impulse Quarantine (24h Cool-Off)**: daftar tunggu (`quarantined_items`) sebelum rencana belanja non-esensial dipromosikan menjadi `Expense`.
- **Subscription & Admin Leakage Radar**: deteksi biaya langganan/admin berulang dan kalkulasi dampak tahunannya.
- **Patungan / Split Quick Note** dan **Calendar & Streak View**.

### 7. Multi-Format Import, Staging Review & Auto-Categorization
- **CSV Round-Trip**: impor dan ekspor 100% kompatibel dengan format referensi `CSV_2026_12_18_09_00_15.csv`.
- **PDF Mutasi Bank (`pdfplumber`)**: parser modular untuk **BCA**, **SeaBank**, dan **BNI** (fallback OCR untuk PDF scan).
- **OCR Struk / QRIS Lokal (`rapidocr-onnxruntime` + OpenCV)**: membaca screenshot bukti transfer/struk di mode lokal (lazy-imported agar aman di Vercel serverless).
- **Rule Engine + Fuzzy Match (`rapidfuzz` ≥ 80%)**: kategorisasi otomatis berbasis aturan SQLite (`category_rules`) dan riwayat transaksi.
- **Staging Review**: tabel desktop dengan sticky header + tooltip `Memo`, tampilan kartu ringkas di mobile, deteksi duplikat (`SHA-256` + window ±1 hari + skor `rapidfuzz`), tombol **Pilih Semua Non-Duplikat** & **Hapus Duplikat**.

### 8. Export, Snapshot & Backup
- **Export CSV**: nama file `CSV_YYYY_MM_DD_HH_MM_SS.csv` (filter rentang tanggal & dompet).
- **JSON Snapshot & Restore**: untuk migrasi/sinkronisasi data antar perangkat (lokal ↔ Vercel/Turso).
- **Rekap Bulanan**: format `.xlsx` (Excel) dan `.html`.
- **Full Backup `.zip`**: arsip checkpoint SQLite (`VACUUM INTO` / backup API), folder `uploads/`, dan `exports/`.

---

## Kontrak Kompatibilitas CSV (Wajib Dipertahankan)

| Kolom | Tipe | Format & Contoh | Catatan |
| :--- | :--- | :--- | :--- |
| `Date` | String | `MM/DD/YYYY, H:MM AM/PM` (`12/18/2026, 8:05 PM`) | Format 12-jam tanpa leading zero jam |
| `Type` | Enum | `Expense`, `Income`, `Transfer` | Case-sensitive saat ekspor |
| `Category` | String | `Makan`, `Transportasi`, `Transfer`, `Others`, dll. | Default `Transfer` jika `Type = Transfer` |
| `Amount` | Numeric | Negatif untuk `Expense` (`-500000.0`), positif untuk `Income`/`Transfer` (`300000.0`) | Tanpa simbol mata uang/pemisah ribuan |
| `Currency` | String | `IDR` | Ekstensibel |
| `Memo` | String | Boleh kosong (`""` / `NaN`) | Aman saat impor/ekspor |
| `Wallet` | String | Tunggal (`BCA`, `SeaBank`, `GoPay`, `Cash`) atau transfer (`GoPay -> SeaBank`) | Spasi di sekitar panah `->` |

Header wajib: `Date,Type,Category,Amount,Currency,Memo,Wallet`

---

## Tech Stack

- **Backend:** Python 3.11+, FastAPI, Uvicorn, Pydantic, `httpx`
- **Database:** SQLite (`PRAGMA journal_mode=WAL; busy_timeout=5000;`, migrasi `user_version = 3`), opsional **Turso (libSQL)** lewat HRANA v2 HTTP pipeline (`/v2/pipeline`)
- **Parsing & OCR:** `pdfplumber`, `pypdf`, `rapidfuzz`, `pandas`, `openpyxl`, `Pillow`, `opencv-python-headless`, `rapidocr-onnxruntime`
- **Frontend:** React 18, TypeScript, Vite 6, Tailwind CSS, Recharts, `lucide-react`
- **PWA:** `manifest.json` (`display: standalone`), Service Worker (`sw.js` — network-first untuk HTML, stale-while-revalidate untuk aset statis, tanpa cache `/api/*`)
- **Testing:** `pytest` (**61 automated tests**)

---

## Struktur Direktori

```text
.
├── api/
│   └── index.py                  # Entrypoint Vercel Python Function (FastAPI)
├── app/
│   ├── api/                      # Router FastAPI (REST API)
│   │   ├── main.py               # App init, CORS, auth middleware, Turso bootstrap, static PWA
│   │   ├── auth.py               # PIN/Token auth (HttpOnly cookie + rate limit)
│   │   ├── transactions.py       # CRUD transaksi, dompet, kategori, dashboard
│   │   ├── budgets.py            # Anggaran bulanan & rollover
│   │   ├── bills.py              # Tagihan berulang & one-tap pay
│   │   ├── debts.py              # Hutang/piutang & pembayaran
│   │   ├── quarantine.py         # Impulse Quarantine (24h cool-off)
│   │   ├── ingest.py             # Upload CSV, PDF, OCR & staging commit
│   │   └── exports.py            # Export CSV, XLSX, HTML, JSON snapshot/restore, ZIP
│   ├── core/                     # Business logic (Decimal-safe)
│   │   ├── analytics.py          # Saldo dompet, arus kas, time series, insights
│   │   ├── budgets_service.py
│   │   ├── bills_service.py
│   │   ├── debts_service.py
│   │   ├── quarantine_service.py
│   │   ├── categorizer.py        # Rule engine + rapidfuzz
│   │   ├── deduplicator.py       # SHA-256 + window ±1 hari + fuzzy score
│   │   └── export_service.py
│   ├── parsers/                  # Parser multi-format
│   │   ├── csv_handler.py
│   │   ├── ocr_engine.py         # Lazy OpenCV + RapidOCR (aman di serverless)
│   │   ├── pdf_parser.py
│   │   ├── bca_statement_parser.py
│   │   ├── seabank_statement_parser.py
│   │   ├── bni_statement_parser.py
│   │   └── receipt_regex.py
│   ├── ui/                       # UI Streamlit (legacy v1)
│   ├── cloud_sync.py             # Sinkronisasi Turso HRANA v2 (auto-pull/push)
│   ├── database.py               # Skema SQLite, WAL, migrasi inkremental & backup
│   └── main.py                   # Entrypoint Streamlit
├── frontend/                     # React + Vite + Tailwind PWA
│   ├── public/
│   │   ├── manifest.json         # Konfigurasi install PWA
│   │   ├── sw.js                 # Service Worker (auto-update & offline shell)
│   │   └── icons/
│   └── src/
│       ├── App.tsx               # Shell, auth lock, history back, nav desktop & bottom nav mobile
│       ├── components/           # DailyTransactionList, QuickEntrySheet, ColorPalette, Visuals
│       ├── lib/                  # api.ts, offlineQueue.ts, useFormDraft.ts, theme.tsx
│       └── pages/                # Dashboard, TransactionPage, Calendar, Statistic, Wallets, Categories, Budgets, Goals, Bills, Debts, Settings, Staging, Export
├── tests/                        # 61 unit & integration tests (pytest)
├── vercel.json                   # Konfigurasi build & routing Vercel
├── requirements.txt              # Dependensi lengkap (lokal & Vercel)
├── requirements-vercel.txt       # Daftar dependensi ramping (tanpa Streamlit/Plotly/pytest)
├── Dockerfile & docker-compose.yml
├── DEPLOY_VERCEL.md              # Panduan deploy Vercel + Turso
└── .env.example                  # Contoh environment variables
```

---

## Ringkasan Endpoint API

Semua endpoint di bawah `/api/*` dilindungi autentikasi bila `LOKAFIN_AUTH_TOKEN` diisi, **kecuali**: `/api/health`, `/api/auth/status`, `/api/auth/login`, `/api/auth/logout`.

| Prefix | Fungsi Utama |
| :--- | :--- |
| `/api/health` | Status server, SQLite pragma (`wal`, `busy_timeout`), dan status `cloud_sync` Turso |
| `/api/auth/*` | Cek status sesi, login (tukar token → `HttpOnly` cookie, rate limit 5x/60s), logout |
| `/api/dashboard` | Ringkasan arus kas, saldo dompet, grafik, anggaran, tagihan mendatang, hutang |
| `/api/transactions` | CRUD transaksi (mendukung header `Idempotency-Key` pada `POST`) |
| `/api/wallets` | CRUD dompet, warna, ikon, saldo awal, dan transaksi per dompet |
| `/api/categories` | CRUD kategori, warna, ikon, dan aturan auto-categorization |
| `/api/budgets` | Atur batas anggaran bulanan, status realisasi, dan salin/rollover bulan lalu |
| `/api/bills` | CRUD tagihan berulang dan `POST /{id}/pay` (idempotent) |
| `/api/debts` | CRUD hutang/piutang dan `POST /{id}/payments` (idempotent) |
| `/api/quarantine` | Daftar tunggu belanja impulsif (approve → `Expense` atau dismiss) |
| `/api/ingest/*` | `/parse` (multi-file CSV/PDF/OCR), `/ocr` (kamera HP), `/commit` (staging → DB) |
| `/api/exports/*` | Export CSV, XLSX, HTML, JSON snapshot, restore JSON, dan ZIP backup |
| `/api/cloud/sync` | Sinkronisasi manual `pull` / `push` ke Turso |

---

## Pembaruan Money Compass (Multi-Account, Goals, Calendar & Statistic)
- **Skema SQLite `user_version = 4`** (migrasi inkremental + auto backup `.db` + auto `ALTER TABLE` pada Turso Cloud):
  - `accounts` (default `Ferry`, dukungan CRUD & reorder multi-akun).
  - `goals` (`ONGOING` / `ACHIEVED`, target nominal, tanggal, warna, progress lingkaran & auto-achieved).
  - `subcategories` (subkategori per kategori induk).
  - `app_settings` (PIN/password opsional + preferensi: `carry_over`, `ignore_future_balance`, `first_day_of_week`, `first_day_of_month`, `keyboard_zero_mode`, `startup_screen`, warna Income/Expense).
- **Transfer Fee terpisah:** Biaya admin pada `Transfer` dicatat sebagai `Expense` terpisah (idempotent) sehingga saldo sumber/tujuan akurat tanpa menggandakan volume transfer.
- **Navigasi Mobile-First:** Header dengan *Account Switcher* & *Settings*, serta bottom navigation `Transaction | Calendar | + (FAB) | Statistic | Wallet`.

## Skema Database SQLite (`user_version = 4`)

Migrasi dijalankan otomatis dan selalu membuat backup file `.db` sebelum migrasi:
- `wallets` — dompet, `initial_balance`, `is_active`, `color`, `icon`
- `categories` — kategori kustom, `color`, `icon`
- `transactions` — seluruh transaksi (`timestamp`, `type`, `category`, `amount`, `currency`, `memo`, `wallet_raw`, `source_wallet`, `target_wallet`, `fingerprint UNIQUE`, `idempotency_key UNIQUE`)
- `category_rules` — aturan keyword/regex auto-categorization
- `category_budgets` — batas anggaran per `(category, month_key)` dan flag rollover
- `recurring_bills` — jadwal tagihan rutin
- `debts` & `debt_payments` — hutang/piutang & cicilan (`idempotency_key UNIQUE`)
- `quarantined_items` — item karantina impulsif 24 jam
- `schema_migrations` — riwayat versi migrasi

---

## Environment Variables

Salin `.env.example` untuk konfigurasi lokal atau atur di **Vercel → Settings → Environment Variables**:

| Variabel | Wajib | Keterangan |
| :--- | :---: | :--- |
| `LOKAFIN_AUTH_TOKEN` | Disarankan | Password/PIN login aplikasi (ditukar menjadi cookie `HttpOnly` selama 30 hari) |
| `TURSO_DATABASE_URL` | Cloud | URL database Turso (`libsql://...turso.io`) |
| `TURSO_AUTH_TOKEN` | Cloud | Auth token Turso (jangan pernah commit ke Git!) |
| `LOKAFIN_DB_PATH` | Opsional | Default `data/lokafin.db` (otomatis `/tmp/lokafin.db` saat `VERCEL` aktif) |
| `VERCEL_SUPPORT_LARGE_FUNCTIONS` | Vercel | Set `1` agar function Python dengan dependensi OCR/PDF lolos batas ukuran Vercel |

---

## Menjalankan Secara Lokal

### FastAPI + React PWA
```powershell
# 1. Aktifkan virtual environment & install backend
python -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install -r requirements.txt

# 2. Build frontend PWA
cd frontend
npm install
npm run build
cd ..

# 3. Opsional: aktifkan password login
$env:LOKAFIN_AUTH_TOKEN = "password-anda"

# 4. Jalankan server
.\.venv\Scripts\uvicorn.exe app.api.main:app --host 0.0.0.0 --port 8000
```

### Mode Streamlit (Legacy UI v1)
```powershell
.\.venv\Scripts\streamlit.exe run app/main.py
```

### Docker Compose
```powershell
docker compose up --build -d
```

---

## Pengujian Otomatis (`pytest`)

```powershell
.\.venv\Scripts\python.exe -m pytest -q
```
Semua **61 pengujian** mencakup:
- Round-trip CSV (`CSV_2026_12_18_09_00_15.csv`, 90 baris: 64 `Expense`, 22 `Income`, 4 `Transfer`)
- Kategorisasi & deduplikasi (`SHA-256` + `rapidfuzz`)
- Transfer antar dompet, self-transfer guard, dan presisi `Decimal`
- `Idempotency-Key`, Budgets exact 100%, Recurring Bills, Debts unlink/recalc
- Quarantined items, Backup `.zip`, Cookie auth & rate limiter
- Turso cloud sync pull/push & cold-start recovery

---

## Keamanan & Privasi
- File privat (`data/`, `*.db*`, `*.csv`, `*.pdf`, `.env`) di-ignore di `.gitignore` dan tidak pernah boleh di-commit ke Git.
- Token `LOKAFIN_AUTH_TOKEN` tidak disimpan di `localStorage` atau query URL; pertukaran dilakukan melalui cookie `HttpOnly`.
- Pada runtime Vercel, `cv2` (OpenCV) di-import secara *lazy* sehingga server tetap boot cepat; OCR gambar struk paling optimal dijalankan di laptop lokal.
- Setiap perubahan pada `frontend/` otomatis memperbarui HP yang sudah install PWA (**network-first** HTML + **stale-while-revalidate** aset) tanpa perlu install ulang.
