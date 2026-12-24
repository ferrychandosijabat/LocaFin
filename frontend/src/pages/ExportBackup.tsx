import React, { useEffect, useState } from "react";
import {
  Archive,
  Cloud,
  Download,
  FileCode2,
  FileSpreadsheet,
  FileText,
  RefreshCw,
  ShieldCheck,
  Smartphone,
  Upload,
} from "lucide-react";
import { apiFetch, currentMonthKey, DashboardPayload, downloadFile } from "../lib/api";

interface HealthInfo {
  status: string;
  version: string;
  auth_required: boolean;
  cloud_sync?: {
    enabled: boolean;
    provider: string;
    host: string | null;
    last_pull_at: string | null;
    last_push_at: string | null;
    last_error: string | null;
    pushed_batches: number;
    pulled_rows: number;
  };
}

export const ExportBackup: React.FC = () => {
  const [monthKey, setMonthKey] = useState(currentMonthKey());
  const [wallet, setWallet] = useState("Semua");
  const [lanHint, setLanHint] = useState("http://<IP-LAPTOP>:8000");
  const [health, setHealth] = useState<HealthInfo | null>(null);
  const [syncBusy, setSyncBusy] = useState(false);
  const [restoreBusy, setRestoreBusy] = useState(false);
  const [replaceAll, setReplaceAll] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);

  const loadMeta = () => {
    apiFetch<DashboardPayload>("/api/dashboard")
      .then((d) => {
        if (d.lan_hint) setLanHint(d.lan_hint);
      })
      .catch(() => {});
    apiFetch<HealthInfo>("/api/health")
      .then((h) => setHealth(h))
      .catch(() => {});
  };

  useEffect(() => {
    loadMeta();
  }, []);

  const runDownload = async (path: string, fallback: string) => {
    setError(null);
    setMsg(null);
    try {
      await downloadFile(path, fallback);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Gagal mengunduh.");
    }
  };

  const handleManualSync = async (mode: "pull" | "push") => {
    setSyncBusy(true);
    setError(null);
    setMsg(null);
    try {
      const res = await apiFetch<{
        enabled: boolean;
        action?: string;
        rows?: number;
        pushed?: number;
        cloud_sync?: HealthInfo["cloud_sync"];
      }>(`/api/cloud/sync?mode=${mode}`, { method: "POST" });
      if (res.cloud_sync) {
        setHealth((prev) => (prev ? { ...prev, cloud_sync: res.cloud_sync } : prev));
      }
      setMsg(
        mode === "push"
          ? `Push penuh ke Turso Cloud berhasil (${res.pushed ?? 0} operasi).`
          : `Sinkronisasi Turso Cloud selesai (${res.action || "ok"}, ${res.rows ?? res.pushed ?? 0} baris).`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : "Gagal sinkronisasi cloud.");
    } finally {
      setSyncBusy(false);
    }
  };

  const handleRestoreSnapshot = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    const file = files[0];
    if (
      replaceAll &&
      !window.confirm(
        "Mode 'Timpa seluruh data lama' aktif. Data yang ada sekarang akan diganti dengan isi file JSON. Lanjutkan?"
      )
    ) {
      return;
    }
    setRestoreBusy(true);
    setError(null);
    setMsg(null);
    try {
      const fd = new FormData();
      fd.append("file", file);
      const res = await apiFetch<{
        restored: boolean;
        counts: Record<string, number>;
      }>(`/api/exports/restore?replace_all=${replaceAll ? "true" : "false"}`, {
        method: "POST",
        body: fd,
      });
      const c = res.counts;
      setMsg(
        `Restore "${file.name}" sukses! (${c.wallets ?? 0} dompet, ${c.categories ?? 0} kategori kustom, ${c.transactions ?? 0} transaksi, ${c.budgets ?? 0} budget, ${c.bills ?? 0} tagihan, ${c.debts ?? 0} hutang/piutang).`
      );
      loadMeta();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Gagal memulihkan file JSON.");
    } finally {
      setRestoreBusy(false);
    }
  };

  const cloud = health?.cloud_sync;

  return (
    <div className="space-y-6">
      <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
        <h2 className="text-lg font-bold text-slate-900">
          Export Multi-Format, Cloud Sync & Full Backup
        </h2>
        <p className="mt-1 text-xs text-slate-600">
          Unduh CSV kompatibel 100% dengan skema referensi, rekap bulanan XLSX/HTML, JSON snapshot (plus Restore 1-klik untuk migrasi ke cloud), atau ZIP backup penuh.
        </p>

        <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-700">
              Bulan Rekap (XLSX / HTML)
            </label>
            <input
              type="month"
              value={monthKey}
              onChange={(e) => setMonthKey(e.target.value)}
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-700">
              Filter Dompet untuk CSV (opsional)
            </label>
            <input
              value={wallet}
              onChange={(e) => setWallet(e.target.value)}
              placeholder="Semua / BCA / SeaBank"
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            />
          </div>
        </div>
      </div>

      {/* Cloud Sync & Security Status */}
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Cloud className={`h-5 w-5 ${cloud?.enabled ? "text-emerald-700" : "text-slate-500"}`} />
              <div>
                <h3 className="text-sm font-bold text-slate-900">
                  Penyimpanan Cloud (Turso SQLite)
                </h3>
                <p className="text-[11px] text-slate-600">
                  {cloud?.enabled
                    ? `Aktif · ${cloud.host || "turso.io"}`
                    : "Mode Lokal (data/lokafin.db)"}
                </p>
              </div>
            </div>
            <span
              className={`rounded-full border px-2.5 py-0.5 text-[11px] font-bold ${
                cloud?.enabled
                  ? "border-emerald-300 bg-emerald-100 text-emerald-800"
                  : "border-slate-300 bg-slate-100 text-slate-700"
              }`}
            >
              {cloud?.enabled ? "CLOUD AKTIF" : "LOKAL"}
            </span>
          </div>
          {cloud?.enabled && (
            <div className="mt-3 space-y-2">
              <div className="text-[11px] text-slate-600">
                Pull terakhir: {cloud.last_pull_at || "-"} · Push terakhir: {cloud.last_push_at || "-"}
              </div>
              {cloud.last_error && (
                <div className="rounded border border-red-300 bg-red-50 px-2.5 py-1.5 text-[11px] font-semibold text-red-800">
                  Error sync terakhir: {cloud.last_error}
                </div>
              )}
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  disabled={syncBusy}
                  onClick={() => handleManualSync("pull")}
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-slate-50 px-3 py-1.5 text-xs font-semibold text-slate-800 hover:bg-slate-100 disabled:opacity-60"
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${syncBusy ? "animate-spin" : ""}`} />
                  Tarik dari Cloud
                </button>
                <button
                  type="button"
                  disabled={syncBusy}
                  onClick={() => handleManualSync("push")}
                  className="inline-flex items-center gap-1 rounded-lg bg-teal-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-teal-800 disabled:opacity-60"
                >
                  <Upload className="h-3.5 w-3.5" />
                  Push Penuh ke Cloud
                </button>
              </div>
            </div>
          )}
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <ShieldCheck
                className={`h-5 w-5 ${health?.auth_required ? "text-emerald-700" : "text-amber-600"}`}
              />
              <div>
                <h3 className="text-sm font-bold text-slate-900">
                  Keamanan Akses (`LOKAFIN_AUTH_TOKEN`)
                </h3>
                <p className="text-[11px] text-slate-600">
                  {health?.auth_required
                    ? "Wajib PIN/Password untuk membuka API & data"
                    : "Belum dikunci PIN (atur sebelum hosting publik)"}
                </p>
              </div>
            </div>
            <span
              className={`rounded-full border px-2.5 py-0.5 text-[11px] font-bold ${
                health?.auth_required
                  ? "border-emerald-300 bg-emerald-100 text-emerald-800"
                  : "border-amber-300 bg-amber-100 text-amber-900"
              }`}
            >
              {health?.auth_required ? "TERKUNCI" : "TANPA PIN"}
            </span>
          </div>
        </div>
      </div>

      {error && (
        <div className="rounded-lg border border-red-300 bg-red-50 px-4 py-3 text-sm font-medium text-red-800">
          {error}
        </div>
      )}
      {msg && (
        <div className="rounded-lg border border-emerald-300 bg-emerald-50 px-4 py-3 text-sm font-medium text-emerald-800">
          {msg}
        </div>
      )}

      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
          <div className="flex items-center gap-2 text-teal-800">
            <FileSpreadsheet className="h-5 w-5" />
            <h3 className="font-bold text-slate-900">Export CSV Referensi (Primary)</h3>
          </div>
          <p className="mt-1 text-xs text-slate-600">
            Header identik `Date,Type,Category,Amount,Currency,Memo,Wallet`, format `MM/DD/YYYY, H:MM AM/PM`.
          </p>
          <button
            onClick={() =>
              runDownload(
                `/api/exports/csv${wallet && wallet !== "Semua" ? `?wallet=${encodeURIComponent(wallet)}` : ""}`,
                "CSV_export.csv"
              )
            }
            className="mt-4 inline-flex items-center gap-1.5 rounded-lg bg-teal-700 px-4 py-2 text-xs font-semibold text-white hover:bg-teal-800"
          >
            <Download className="h-4 w-4" />
            Unduh CSV Kompatibel
          </button>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
          <div className="flex items-center gap-2 text-sky-800">
            <FileText className="h-5 w-5" />
            <h3 className="font-bold text-slate-900">Rekap Bulanan (.xlsx & .html)</h3>
          </div>
          <p className="mt-1 text-xs text-slate-600">
            Berisi sheet arus kas, realisasi anggaran kategori, saldo dompet, dan posisi hutang/piutang.
          </p>
          <div className="mt-4 flex flex-wrap gap-2">
            <button
              onClick={() =>
                runDownload(
                  `/api/exports/xlsx?month=${encodeURIComponent(monthKey)}`,
                  `LokaFin_Summary_${monthKey}.xlsx`
                )
              }
              className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800"
            >
              <Download className="h-4 w-4" />
              Unduh XLSX
            </button>
            <button
              onClick={() =>
                runDownload(
                  `/api/exports/html?month=${encodeURIComponent(monthKey)}`,
                  `LokaFin_Summary_${monthKey}.html`
                )
              }
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-50"
            >
              <Download className="h-4 w-4" />
              Unduh HTML
            </button>
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
          <div className="flex items-center gap-2 text-violet-800">
            <FileCode2 className="h-5 w-5" />
            <h3 className="font-bold text-slate-900">JSON Snapshot &amp; Restore 1-Klik</h3>
          </div>
          <p className="mt-1 text-xs text-slate-600">
            Ekspor &amp; pulihkan seluruh tabel (dompet + warna/icon, kategori + 58 icon, transaksi, aturan, budget, tagihan, hutang) untuk migrasi cepat laptop → cloud.
          </p>
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <button
              onClick={() => runDownload("/api/exports/json", "lokafin_snapshot.json")}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-50"
            >
              <Download className="h-4 w-4" />
              Unduh JSON Snapshot
            </button>
            <label
              className={`inline-flex cursor-pointer items-center gap-1.5 rounded-lg bg-teal-700 px-4 py-2 text-xs font-semibold text-white hover:bg-teal-800 ${
                restoreBusy ? "opacity-60" : ""
              }`}
            >
              <Upload className="h-4 w-4" />
              {restoreBusy ? "Memulihkan..." : "Restore JSON"}
              <input
                type="file"
                accept=".json,application/json"
                disabled={restoreBusy}
                onChange={(e) => {
                  handleRestoreSnapshot(e.target.files);
                  e.target.value = "";
                }}
                className="hidden"
              />
            </label>
          </div>
          <label className="mt-2.5 inline-flex cursor-pointer items-center gap-2 text-[11px] font-medium text-slate-600">
            <input
              type="checkbox"
              checked={replaceAll}
              onChange={(e) => setReplaceAll(e.target.checked)}
              className="h-3.5 w-3.5 rounded border-slate-300 text-teal-700"
            />
            Timpa seluruh data lama (Replace All) saat restore
          </label>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
          <div className="flex items-center gap-2 text-amber-800">
            <Archive className="h-5 w-5" />
            <h3 className="font-bold text-slate-900">Full Local Backup (.zip)</h3>
          </div>
          <p className="mt-1 text-xs text-slate-600">
            Membungkus `lokafin.db` (SQLite WAL checkpoint), `snapshot.json`, serta folder `uploads/` & `exports/`.
          </p>
          <button
            onClick={() => runDownload("/api/exports/backup.zip", "lokafin_backup.zip")}
            className="mt-4 inline-flex items-center gap-1.5 rounded-lg bg-amber-700 px-4 py-2 text-xs font-semibold text-white hover:bg-amber-800"
          >
            <Download className="h-4 w-4" />
            Unduh Full Backup ZIP
          </button>
        </div>
      </div>

      {/* Multi-device Cloud + LAN / Tailscale access guide */}
      <div className="rounded-xl border border-teal-200 bg-teal-50 p-5">
        <div className="flex items-center gap-2 text-teal-900">
          <Smartphone className="h-5 w-5" />
          <h3 className="font-bold">Akses dari HP Poco F4 (Cloud Gratis 24/7 atau Lokal)</h3>
        </div>
        <ul className="mt-2 list-disc space-y-1 pl-5 text-xs text-slate-800">
          <li>
            <strong>Cloud Gratis 24/7 (Hugging Face Spaces + Turso):</strong> Laptop tidak perlu menyala. Ikuti panduan singkat di{" "}
            <code className="rounded bg-white px-1.5 py-0.5 font-mono">DEPLOY_CLOUD_GRATIS.md</code>, lalu pindahkan data dengan <strong>Unduh JSON Snapshot &rarr; Restore JSON</strong>.
          </li>
          <li>
            <strong>Satu Wi-Fi (LAN):</strong> Buka{" "}
            <code className="rounded bg-white px-1.5 py-0.5 font-mono">{lanHint}</code>{" "}
            dari browser HP, lalu pilih <em>Add to Home Screen</em> untuk menginstal PWA.
          </li>
          <li>
            <strong>Luar Jaringan (Tailscale):</strong> Aktifkan <strong>Tailscale</strong> di laptop dan HP, lalu akses{" "}
            <code className="rounded bg-white px-1.5 py-0.5 font-mono">
              http://&lt;tailscale-ip&gt;:8000
            </code>.
          </li>
        </ul>
      </div>
    </div>
  );
};
