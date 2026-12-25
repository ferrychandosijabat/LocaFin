---
name: locafin-dev
description: Development, debugging, testing, and Vercel+Turso deployment guide for the Money Compass personal money manager repository. Use when modifying backend FastAPI routes, SQLite migrations, CSV/PDF/OCR parsers, React/Vite PWA frontend, or deploying to Vercel.
---

# Money Compass Engineering Skill

Panduan teknis untuk AI coding agent yang memelihara atau mengembangkan repositori **Money Compass** (`ferrychandosijabat/LocaFin`).

## Golden Rules (Wajib Dipatuhi)

1. **Delta-Only Changes**: Jangan menulis ulang modul yang sudah stabil. Lakukan perubahan minimal yang terarah.
2. **CSV Round-Trip Contract (Sacred)**: Jangan pernah mengubah header atau format ekspor/impor CSV:
   - Header: `Date,Type,Category,Amount,Currency,Memo,Wallet`
   - `Date`: `MM/DD/YYYY, H:MM AM/PM` (tanpa leading zero jam)
   - `Type`: `Expense` | `Income` | `Transfer`
   - `Amount`: negatif untuk `Expense`, positif untuk `Income`/`Transfer`
   - `Wallet`: nama tunggal atau `"{Sumber} -> {Tujuan}"` (dengan spasi)
   - `Memo`: nullable (`""` / `NaN`)
3. **Never Commit Private Data or Secrets**: Jangan pernah `git add` atau commit `data/`, `*.db*`, `*.csv`, `*.pdf`, `.env`, `TURSO_AUTH_TOKEN`, atau `LOKAFIN_AUTH_TOKEN`.
4. **Transfer Isolation**: `Transfer` hanya mengubah saldo `source_wallet` (−) dan `target_wallet` (+). Jangan pernah memasukkannya ke total `Expense`, `Income`, atau realisasi `Budgets`. Tolak self-transfer (`A -> A`).
5. **Decimal & Idempotency**: Gunakan helper `Decimal` (`to_decimal`, `round_money`) untuk kalkulasi uang/rollover, dan pertahankan dukungan header `Idempotency-Key` pada `POST /api/transactions`, `POST /api/debts/{id}/payments`, dan `POST /api/bills/{id}/pay`.
6. **Budget Threshold**: Status `100%` persis adalah **`NEAR LIMIT`** (bukan `OVER BUDGET`). `OVER BUDGET` hanya jika `spent > effective_limit`.

## Architecture Map

- **Vercel Entrypoint:** `api/index.py` → meng-import `app` dari `app/api/main.py`
- **FastAPI Routers:** `app/api/{auth,transactions,budgets,bills,debts,quarantine,ingest,exports}.py`
- **Core Services:** `app/core/{analytics,budgets_service,bills_service,debts_service,quarantine_service,categorizer,deduplicator,export_service}.py`
- **Parsers:** `app/parsers/{csv_handler,ocr_engine,pdf_parser,bca_statement_parser,seabank_statement_parser,bni_statement_parser,receipt_regex}.py`
- **Database & Sync:** `app/database.py` (WAL, `busy_timeout=5000`, `user_version=4`, pre-migration `.db` backup, `accounts`, `goals`, `subcategories`, `app_settings`) & `app/cloud_sync.py` (Turso HRANA v2 `/v2/pipeline` dengan `_HYDRATING` guard + `_ensure_remote_turso_schema()` auto `ALTER TABLE`)
- **Frontend PWA:** `frontend/src/` (React 18 + Vite 6 + Tailwind + Recharts + `lucide-react`)
  - Branding & Icon: **`Money Compass`** dengan ikon kompas emas/teal dari `App Icon.png` (`/icons/icon-192.png`, `/icons/icon-512.png`, `/icons/apple-touch-icon.png`, `theme_color: #11615F`).
  - Lock screen: hanya brand `Money Compass`, ikon, theme toggle, pesan singkat, input password/PIN, dan tombol `Masuk`.
  - Navigasi & Back HP: `navigateTab` di `App.tsx` menutup `txView`/overlay; `popstate` + event `mc-back` membuat tombol Back/gesture HP mundur ke halaman sebelumnya tanpa keluar aplikasi. Tombol `+` di bottom nav membuka pilihan **Tambah Cepat** (`QuickEntrySheet`) dan **Tambah Manual** (`TransactionPage`).
  - Shared Transaction UI: `DailyTransactionList.tsx` dipakai bersama di `Dashboard.tsx` & `CategoriesWallets.tsx`; klik transaksi di Dashboard, Calendar, Wallet, maupun Kategori selalu membuka `TransactionPage.tsx` (`detail`, `edit`, `duplicate`, `create` dengan 2 picker Tanggal & Waktu serta sub-halaman `Select wallet` / `Select Category` yang mendukung `+ Tambah` langsung).
  - Wallet & Category Pages: tambah/edit dompet & kategori membuka halaman penuh (bukan inline); klik dompet membuka halaman detail dengan switcher, **Adjust Balance**, statistik Masuk/Keluar/Transfer, ringkasan kategori, dan **Lihat Semua**; kategori mendukung CRUD subkategori.
  - Drafts: `useFormDraft.ts` (scoped `localStorage`) + konfirmasi buang perubahan saat batal.
  - Offline: `offlineQueue.ts` + `frontend/public/sw.js` (network-first HTML, stale-while-revalidate aset statis, bypass `/api/*`).

## Known Vercel & Serverless Gotchas

1. **Jangan tambahkan rewrite `{ "source": "/api/(.*)", "destination": "/api/index.py" }` di `vercel.json`!**
   - Pada proyek Vercel dengan `framework: "fastapi"`, rewrite tersebut mengubah `request.url.path` di FastAPI menjadi `/api/index.py`, sehingga `/api/auth/status` dan `/api/health` tidak dikenali sebagai public path dan terkena `401`.
2. **Jangan rewrite aset statis atau file PWA ke `/index.html`!**
   - Pertahankan negative lookahead di `vercel.json`:
     ```json
     "rewrites": [
       { "source": "/((?!api/|assets/|icons/|manifest\\.json|sw\\.js).*)", "destination": "/index.html" }
     ]
     ```
3. **OpenCV (`cv2`) wajib tetap lazy-import di `app/parsers/ocr_engine.py`!**
   - `rapidocr-onnxruntime` menarik `opencv-python` non-headless yang membutuhkan `libxcb.so.1` (tidak tersedia di Linux serverless Vercel). Import top-level `cv2` akan membuat seluruh app crash (`FUNCTION_INVOCATION_FAILED`).
4. **Environment Vercel:** Pastikan `VERCEL_SUPPORT_LARGE_FUNCTIONS=1` aktif dan `LOKAFIN_DB_PATH=/tmp/lokafin.db`.
5. **Auth Cookie:** Gunakan `HttpOnly` cookie (`lokafin_token`) lewat `POST /api/auth/login`. Jangan menyimpan token mentah di `localStorage` atau query URL.
6. **Turso Cold-Start Race:** Di `app/cloud_sync.py`, selalu bungkus `init_db()` dengan `_HYDRATING` saat `pull_from_turso()` agar seed default tidak menimpa data cloud.

## Verification Checklist

Sebelum commit perubahan:

1. **Backend / Logic:**
   ```powershell
   .\.venv\Scripts\python.exe -m pytest -q
   ```
   (Target: semua test lulus — saat ini **61 passed**.)
2. **Frontend (jika mengubah `frontend/`):**
   ```powershell
   Push-Location frontend; npm run build; Pop-Location
   ```
   (Target: `tsc -b && vite build` keluar dengan exit code `0`.)
3. **Git Safety:**
   ```powershell
   git status -s
   ```
   Pastikan tidak ada `.env`, `.db`, `.csv`, `.pdf`, atau `data/` yang ikut ter-stage.
4. **Deploy:** Commit di branch `main` lalu push (`git push`); Vercel otomatis build & deploy ke `https://money-compass.vercel.app`. Verifikasi `/api/auth/status` (`200`), `/api/health` (`200`, `last_error: null`), `/manifest.json` (`200`), dan `/assets/*.js` (`200`).
