# Panduan Deploy LokaFin v2.1 ke Vercel (Gratis, Tanpa Localhost)

Proyek ini sudah dilengkapi [vercel.json](vercel.json), [api/index.py](api/index.py), dan [requirements-vercel.txt](requirements-vercel.txt) untuk menjalankan **React PWA + FastAPI Backend** di Vercel dengan **Turso SQLite Cloud** sebagai database permanen.

---

## Langkah 1: Push ke GitHub (Repo Private Disarankan)

File sensitif (`data/`, `.db`, `.csv`, `.pdf`, `.env`) sudah otomatis diabaikan oleh [.gitignore](.gitignore).

```powershell
git init
git add .
git commit -m "Deploy LokaFin v2.1 ke Vercel + Turso"
git branch -M main
git remote add origin https://github.com/<USERNAME-GITHUB>/lokafin-v2.git
git push -u origin main
```

---

## Langkah 2: Import ke Vercel

1. Buka [https://vercel.com/new](https://vercel.com/new) → login dengan GitHub.
2. Pilih repository `lokafin-v2` → klik **Import**.
3. Biarkan **Framework Preset** default (`Other` — karena `vercel.json` sudah mengatur build frontend & rewrite `/api/*`).
4. Di bagian **Environment Variables**, tambahkan variabel berikut:

| Key | Value |
| :--- | :--- |
| `LOKAFIN_DB_PATH` | `/tmp/lokafin.db` |
| `LOKAFIN_AUTH_TOKEN` | *(buat password/PIN kuat untuk mengunci aplikasi Anda)* |
| `TURSO_DATABASE_URL` | *(URL `libsql://...turso.io` dari dashboard Turso)* |
| `TURSO_AUTH_TOKEN` | *(Token JWT Read & Write dari Turso — disarankan rotate token baru)* |
| `VERCEL_SUPPORT_LARGE_FUNCTIONS` | `1` *(opsional, aktifkan jika build Python melewati 500 MB karena library OCR OpenCV/ONNX)* |

5. Klik **Deploy** → tunggu build selesai (1–3 menit).

> **Catatan Ukuran Bundle Python:** Jika Vercel mengeluhkan ukuran bundle `requirements.txt` terlalu besar (karena masih memuat `streamlit` dan `plotly` untuk mode lokal), cukup salin isi [requirements-vercel.txt](requirements-vercel.txt) ke `requirements.txt` pada branch khusus deploy Vercel.

---

## Langkah 3: Pindahkan Data dari Laptop ke Vercel (10 Detik)

1. Di laptop: buka **Export & Backup → Unduh JSON Snapshot**.
2. Buka URL Vercel Anda (`https://...vercel.app`) → masukkan `LOKAFIN_AUTH_TOKEN`.
3. Masuk ke **Export & Backup** → centang **Timpa seluruh data lama (Replace All)** → klik **Restore JSON** → pilih file snapshot.
4. Di Chrome HP Poco F4, ketuk `⋮` → **Tambahkan ke layar utama (Add to Home screen)** untuk memasang PWA!

---

## Batasan yang Perlu Diketahui di Vercel
- **Batas Upload Request:** **4,5 MB** (cukup untuk CSV, PDF mutasi, dan foto struk normal; jika foto kamera HP terlalu besar, kompres terlebih dahulu).
- **Database Sementara `/tmp`:** Vercel bersifat serverless, sehingga seluruh penyimpanan permanen otomatis ditangani oleh **Turso Cloud** ([app/cloud_sync.py](app/cloud_sync.py)).
