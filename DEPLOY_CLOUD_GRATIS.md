# Panduan Deploy Gratis LokaFin v2 (Render.com Free + Turso Cloud)

Karena Hugging Face Spaces sekarang mewajibkan paket berbayar (PRO) untuk Docker, panduan ini menggunakan **Render.com (Free Docker Web Service)** + **Turso SQLite Cloud (Gratis)** agar **LokaFin v2 (UI React PWA + Dark Mode + 58 Icon + OCR Kamera Struk)** bisa diakses **24/7 dari HP Poco F4 tanpa laptop menyala**, dengan biaya **Rp 0/bulan**.

---

## Langkah 1: Pastikan Kredensial Turso Siap

Anda sudah memiliki database Turso (`TURSO_DATABASE_URL` & `TURSO_AUTH_TOKEN`):
- `TURSO_DATABASE_URL` = URL `libsql://...turso.io` dari dashboard Turso Anda
- `TURSO_AUTH_TOKEN` = Token JWT Read & Write dari dashboard Turso Anda

> **Tips Keamanan:** Simpan token hanya di **Environment Variables** hosting (atau file `.env` lokal yang sudah di-ignore Git). Jangan pernah menaruh token di dalam kode atau repo GitHub. Jika token pernah terbagikan di chat, sebaiknya klik **Rotate / Create New Token** di Turso lalu hapus token lama setelah selesai deploy.

---

## Langkah 2: Push Proyek ke Repository GitHub (Private Disarankan)

Pastikan file pribadi (`data/`, `.db`, `.csv`, `.pdf`, `.env`) tidak ikut ter-upload (sudah otomatis dicegah oleh [.gitignore](.gitignore) dan [.dockerignore](.dockerignore)).

Di PowerShell folder proyek:
```powershell
git init
git add .
git commit -m "Deploy LokaFin v2 ke Render + Turso"
git branch -M main
git remote add origin https://github.com/<USERNAME-GITHUB>/lokafin-v2.git
git push -u origin main
```

*(Anda bisa membuat repo GitHub dengan visibility **Private** agar lebih aman.)*

---

## Langkah 3: Deploy Gratis di Render.com (3 Menit)

Proyek ini sudah dilengkapi [Dockerfile](Dockerfile) dan [render.yaml](render.yaml) yang siap langsung dipakai di Render.

1. Buka [https://render.com](https://render.com) → login gratis menggunakan akun **GitHub**.
2. Klik **New +** → **Web Service**.
3. Pilih repository GitHub `lokafin-v2` Anda → klik **Connect**.
4. Pastikan pengaturan berikut:
   - **Runtime:** `Docker` (otomatis terdeteksi dari `Dockerfile`)
   - **Instance Type:** **Free** (`$0/month`)
   - **Health Check Path:** `/api/health`
5. Gulir ke bagian **Environment Variables**, lalu tambahkan **4 variabel** ini:
   | Key | Value |
   | :--- | :--- |
   | `PORT` | `10000` |
   | `LOKAFIN_AUTH_TOKEN` | *(buat password/PIN kuat untuk mengunci aplikasi Anda)* |
   | `TURSO_DATABASE_URL` | *(URL `libsql://...turso.io` dari Turso)* |
   | `TURSO_AUTH_TOKEN` | *(Token JWT baru dari Turso)* |
6. Klik **Create Web Service** → tunggu proses build & deploy selesai (biasanya 3–6 menit pertama kali).
7. Setelah status menjadi **Live**, Anda akan mendapat URL HTTPS permanen:
   ```text
   https://lokafin-v2.onrender.com
   ```
   *(Nama subdomain menyesuaikan nama service yang Anda pilih.)*

> **Catatan Render Free Tier:**
> - Server akan *sleep* otomatis jika tidak dibuka selama ~15 menit, dan butuh ~30–60 detik saat pertama kali dibangunkan kembali. **Data keuangan Anda tetap 100% aman** karena otomatis ditarik ulang dari **Turso Cloud** saat server bangun.
> - RAM free tier Render adalah **512 MB** — lancar untuk dashboard, pencatatan manual, budget, bills, debts, ekspor/impor CSV & PDF teks; untuk foto struk OCR resolusi tinggi dari HP, kompres/foto wajar agar penggunaan memori tetap ringan.

---

## Langkah 4: Pindahkan Data Lama dari Laptop ke Cloud (10 Detik)

1. Di laptop (server lokal), buka **Export & Backup** → klik **Unduh JSON Snapshot** (`lokafin_snapshot_*.json`).
2. Buka URL **Render** Anda (`https://...onrender.com`) → masukkan `LOKAFIN_AUTH_TOKEN`.
3. Masuk ke **Export & Backup** → centang **Timpa seluruh data lama (Replace All)** → klik **Restore JSON** → pilih file `lokafin_snapshot_*.json`.
4. Selesai! Seluruh transaksi, dompet + warna/icon, kategori + 58 icon, budget, tagihan, dan hutang/piutang langsung tersimpan permanen di **Turso Cloud**.

---

## Langkah 5: Pasang di Layar Utama HP Poco F4 (PWA)

1. Buka URL HTTPS Render Anda di **Chrome HP**.
2. Masukkan password `LOKAFIN_AUTH_TOKEN` (tersimpan otomatis selama 30 hari).
3. Ketuk menu titik tiga `⋮` → **Tambahkan ke layar utama (Add to Home screen)** → **Instal**.
4. Ikon LokaFin muncul di layar utama HP dan bisa diakses kapan saja dari mana saja!
