import React, { useEffect, useState } from "react";
import { Camera, FileSpreadsheet, Save, Trash2, Upload } from "lucide-react";
import { apiFetch, fetchCategories, fetchWallets, formatIDR, StagingRow } from "../lib/api";
import { notifyFeedback } from "../lib/feedback";
import { confirmIfDirty, getLastWallet, setLastWallet } from "../lib/useFormDraft";

const STAGING_SESSION_KEY = "lokafin_draft_staging_session";

function readStagingDraft(): { rows: StagingRow[]; summaries: string[] } {
  try {
    const raw = localStorage.getItem(STAGING_SESSION_KEY);
    if (!raw) return { rows: [], summaries: [] };
    const parsed = JSON.parse(raw);
    return {
      rows: Array.isArray(parsed.rows) ? parsed.rows : [],
      summaries: Array.isArray(parsed.summaries) ? parsed.summaries : [],
    };
  } catch {
    return { rows: [], summaries: [] };
  }
}

export const StagingImport: React.FC = () => {
  const initialDraft = readStagingDraft();
  const [rows, setRows] = useState<StagingRow[]>(initialDraft.rows);
  const [knownCategories, setKnownCategories] = useState<string[]>([
    "Makan",
    "Transportasi",
    "Belanja",
    "Others",
  ]);
  const [knownWallets, setKnownWallets] = useState<string[]>([
    "BCA",
    "SeaBank",
    "GoPay",
    "Cash",
  ]);
  const [summaries, setSummaries] = useState<string[]>(initialDraft.summaries);
  const [defaultWallet, setDefaultWallet] = useState(() => getLastWallet("BCA"));
  const [saveArchive, setSaveArchive] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [memoTip, setMemoTip] = useState<{
    text: string;
    left: number;
    top: number;
    placeBelow: boolean;
  } | null>(null);

  const showMemoTip = (el: HTMLElement, text: string) => {
    const clean = (text || "").trim();
    if (!clean) {
      setMemoTip(null);
      return;
    }
    const rect = el.getBoundingClientRect();
    const placeBelow = rect.top < 96;
    const left = Math.min(Math.max(12, rect.left), window.innerWidth - 300);
    const top = placeBelow ? rect.bottom + 6 : rect.top - 6;
    setMemoTip({ text: clean, left, top, placeBelow });
  };

  useEffect(() => {
    fetchCategories(false)
      .then((cats) => {
        if (cats.length > 0) setKnownCategories(cats);
      })
      .catch(() => {});
    fetchWallets(true)
      .then((ws) => {
        if (ws.length > 0) setKnownWallets(ws.map((w) => w.name));
      })
      .catch(() => {});
  }, []);

  // Persist staging rows in localStorage so drafts aren't lost on refresh / tab switch
  useEffect(() => {
    try {
      if (rows.length === 0 && summaries.length === 0) {
        localStorage.removeItem(STAGING_SESSION_KEY);
      } else {
        localStorage.setItem(STAGING_SESSION_KEY, JSON.stringify({ rows, summaries }));
      }
    } catch {
      // ignore storage errors
    }
  }, [rows, summaries]);

  // Listen for quick camera OCR results fired from Mobile Bottom Navigation
  useEffect(() => {
    const syncFromStorage = () => {
      const latest = readStagingDraft();
      setRows(latest.rows);
      setSummaries(latest.summaries);
    };
    window.addEventListener("lokafin-staging-updated", syncFromStorage);
    return () => window.removeEventListener("lokafin-staging-updated", syncFromStorage);
  }, []);

  // Warn before page close/reload when staging rows exist
  useEffect(() => {
    if (rows.length === 0) return;
    const handler = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", handler);
    return () => window.removeEventListener("beforeunload", handler);
  }, [rows.length]);

  const handleMultiUpload = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    setLoading(true);
    setError(null);
    setMsg(null);
    try {
      const fd = new FormData();
      Array.from(files).forEach((f) => fd.append("files", f));
      fd.append("default_wallet", defaultWallet);
      fd.append("save_archive", String(saveArchive));

      const res = await apiFetch<{ items: StagingRow[]; summaries: string[] }>(
        "/api/ingest/parse",
        { method: "POST", body: fd }
      );
      setRows(res.items);
      setSummaries(res.summaries);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Gagal memproses dokumen.");
    } finally {
      setLoading(false);
    }
  };

  const handleMobileCameraOcr = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    setLoading(true);
    setError(null);
    setMsg(null);
    try {
      const fd = new FormData();
      fd.append("file", files[0]);
      fd.append("default_wallet", defaultWallet);
      fd.append("save_archive", String(saveArchive));

      const res = await apiFetch<{
        items: StagingRow[];
        telemetry: { filename: string; engine: string; elapsed_ms: number };
      }>("/api/ingest/ocr", { method: "POST", body: fd });
      setRows((prev) => [...res.items, ...prev]);
      setSummaries([
        `OCR HP ${res.telemetry.filename} (${res.telemetry.engine}, ${res.telemetry.elapsed_ms} ms): ${res.items.length} baris`,
      ]);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Gagal OCR foto struk.");
    } finally {
      setLoading(false);
    }
  };

  const handleLoadReference = async () => {
    setLoading(true);
    setError(null);
    setMsg(null);
    try {
      const res = await apiFetch<{ items: StagingRow[]; summaries: string[] }>(
        "/api/ingest/reference",
        { method: "POST" }
      );
      setRows(res.items);
      setSummaries(res.summaries);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Gagal memuat CSV referensi.");
    } finally {
      setLoading(false);
    }
  };

  const updateRow = (idx: number, patch: Partial<StagingRow>) => {
    setRows((prev) => prev.map((r, i) => (i === idx ? { ...r, ...patch } : r)));
  };

  const removeRow = (idx: number) => {
    setRows((prev) => prev.filter((_, i) => i !== idx));
  };

  const handleCommit = async () => {
    setLoading(true);
    setError(null);
    setMsg(null);
    try {
      const res = await apiFetch<{ inserted: number; skipped: number }>(
        "/api/ingest/commit",
        {
          method: "POST",
          body: JSON.stringify({ rows, source_type: "staging" }),
        }
      );
      const okMsg = `Berhasil menyimpan ${res.inserted} transaksi ke SQLite (${res.skipped} duplikat dilewati).`;
      setMsg(okMsg);
      notifyFeedback("success", okMsg);
      setRows([]);
      setSummaries([]);
      try {
        localStorage.removeItem(STAGING_SESSION_KEY);
      } catch {
        // ignore
      }
    } catch (err) {
      const eMsg = err instanceof Error ? err.message : "Gagal menyimpan ke database.";
      setError(eMsg);
      notifyFeedback("error", eMsg);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
        <h2 className="text-lg font-bold text-slate-900">
          Impor Multi-Format & Staging Review
        </h2>
        <p className="mt-1 text-xs text-slate-600">
          Unggah CSV, PDF mutasi bank (BCA/SeaBank/BNI), atau foto struk/QRIS langsung dari kamera HP ke server lokal.
        </p>

        <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-3">
          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-700">
              Dompet Default (OCR/PDF)
            </label>
            <select
              value={defaultWallet}
              onChange={(e) => {
                setDefaultWallet(e.target.value);
                setLastWallet(e.target.value);
              }}
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
            >
              {knownWallets.map((w) => (
                <option key={w} value={w}>
                  {w}
                </option>
              ))}
            </select>
          </div>
          <div className="flex items-end pb-2">
            <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-semibold text-slate-700">
              <input
                type="checkbox"
                checked={saveArchive}
                onChange={(e) => setSaveArchive(e.target.checked)}
                className="h-4 w-4 rounded border-slate-300 text-teal-700"
              />
              Arsipkan file ke data/uploads/
            </label>
          </div>
          <div className="flex items-end">
            <button
              onClick={handleLoadReference}
              disabled={loading}
              className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg border border-slate-300 bg-slate-50 px-3 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-100"
            >
              <FileSpreadsheet className="h-4 w-4 text-teal-700" />
              Muat CSV Referensi
            </button>
          </div>
        </div>

        <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
          <label className="flex cursor-pointer flex-col items-center justify-center gap-2 rounded-xl border-2 border-dashed border-slate-300 bg-slate-50 p-5 text-center hover:border-teal-600 hover:bg-teal-50">
            <Upload className="h-6 w-6 text-teal-700" />
            <span className="text-sm font-semibold text-slate-900">
              Pilih File CSV / PDF / Gambar Struk
            </span>
            <span className="text-xs text-slate-500">
              Mendukung multi-file (.csv, .pdf, .png, .jpg)
            </span>
            <input
              type="file"
              multiple
              accept=".csv,.pdf,.png,.jpg,.jpeg"
              onChange={(e) => handleMultiUpload(e.target.files)}
              className="hidden"
            />
          </label>

          <label className="flex cursor-pointer flex-col items-center justify-center gap-2 rounded-xl border-2 border-dashed border-teal-400 bg-teal-50 p-5 text-center hover:bg-teal-100">
            <Camera className="h-6 w-6 text-teal-800" />
            <span className="text-sm font-semibold text-teal-900">
              Foto Struk / Pilih Gambar (Kamera &amp; Galeri)
            </span>
            <span className="text-xs text-teal-800">
              Ambil foto langsung atau pilih gambar struk dari galeri/file &rarr; /api/ingest/ocr
            </span>
            <input
              type="file"
              accept="image/*"
              onChange={(e) => handleMobileCameraOcr(e.target.files)}
              className="hidden"
            />
          </label>
        </div>

        {loading && (
          <div className="mt-3 text-xs font-semibold text-teal-800">
            Memproses dokumen secara lokal...
          </div>
        )}
        {summaries.length > 0 && (
          <ul className="mt-3 list-disc pl-5 text-xs text-slate-700">
            {summaries.map((s, i) => (
              <li key={i}>{s}</li>
            ))}
          </ul>
        )}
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

      {rows.length > 0 && (
        <div className="space-y-3 rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="text-sm font-bold text-slate-900">
              Tabel Review Staging ({rows.length} baris ·{" "}
              {rows.filter((r) => r.approved).length} disetujui)
            </div>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() =>
                  setRows((prev) =>
                    prev.map((r) => ({ ...r, approved: r.dup_status === "✅ Baru" }))
                  )
                }
                className="rounded-lg border border-emerald-300 bg-emerald-50 px-3 py-1.5 text-xs font-semibold text-emerald-800 hover:bg-emerald-100"
              >
                Pilih Semua Non-Duplikat
              </button>
              <button
                type="button"
                onClick={() =>
                  setRows((prev) =>
                    prev.filter((r) => r.dup_status === "✅ Baru")
                  )
                }
                className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
              >
                Hapus Duplikat
              </button>
              <button
                type="button"
                onClick={() => {
                  if (
                    confirmIfDirty(
                      rows.length > 0,
                      `Ada ${rows.length} baris draf di Staging Review. Yakin ingin mengosongkan semua?`
                    )
                  ) {
                    setRows([]);
                    setSummaries([]);
                  }
                }}
                className="rounded-lg border border-red-300 bg-red-50 px-3 py-1.5 text-xs font-semibold text-red-800 hover:bg-red-100"
              >
                Bersihkan
              </button>
              <button
                onClick={handleCommit}
                disabled={loading}
                className="inline-flex items-center gap-1.5 rounded-lg bg-teal-700 px-4 py-1.5 text-xs font-semibold text-white hover:bg-teal-800"
              >
                <Save className="h-4 w-4" />
                Simpan ke Database
              </button>
            </div>
          </div>

          {/* Mobile Compact Cards (Poco F4 Ergonomic Staging Review) */}
          <div className="space-y-3 md:hidden">
            {rows.map((r, idx) => (
              <div
                key={`mob-${idx}`}
                className="space-y-2 rounded-xl border border-slate-200 bg-slate-50 p-3"
              >
                <div className="flex items-center justify-between gap-2">
                  <label className="inline-flex items-center gap-2 text-xs font-semibold text-slate-800">
                    <input
                      type="checkbox"
                      checked={r.approved}
                      onChange={(e) => updateRow(idx, { approved: e.target.checked })}
                      className="h-4 w-4 rounded border-slate-300 text-teal-700"
                    />
                    <span
                      className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
                        r.dup_status.includes("Potensi")
                          ? "bg-amber-100 text-amber-900"
                          : r.dup_status.includes("Duplikat")
                          ? "bg-red-100 text-red-800"
                          : "bg-emerald-100 text-emerald-800"
                      }`}
                    >
                      {r.dup_status}
                    </span>
                  </label>
                  <button
                    type="button"
                    onClick={() => removeRow(idx)}
                    className="rounded p-1 text-slate-400 hover:bg-red-50 hover:text-red-700"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
                {r.dup_detail && (
                  <p className="text-[11px] font-medium text-amber-800">{r.dup_detail}</p>
                )}
                <div className="grid grid-cols-2 gap-2">
                  <input
                    value={r.date_display}
                    onChange={(e) => updateRow(idx, { date_display: e.target.value })}
                    className="rounded border border-slate-300 bg-white px-2 py-1.5 text-xs"
                  />
                  <input
                    type="number"
                    step="any"
                    value={r.amount}
                    onChange={(e) =>
                      updateRow(idx, { amount: parseFloat(e.target.value) || 0 })
                    }
                    className="rounded border border-slate-300 bg-white px-2 py-1.5 text-right text-xs font-bold"
                  />
                  <select
                    value={r.type}
                    onChange={(e) =>
                      updateRow(idx, {
                        type: e.target.value as "Expense" | "Income" | "Transfer",
                      })
                    }
                    className="rounded border border-slate-300 bg-white px-2 py-1.5 text-xs"
                  >
                    <option value="Expense">Expense</option>
                    <option value="Income">Income</option>
                    <option value="Transfer">Transfer</option>
                  </select>
                  <input
                    value={r.wallet_raw}
                    onChange={(e) => updateRow(idx, { wallet_raw: e.target.value })}
                    placeholder="Dompet"
                    className="rounded border border-slate-300 bg-white px-2 py-1.5 text-xs"
                  />
                </div>
                {r.type !== "Transfer" && (
                  <select
                    value={r.category}
                    onChange={(e) => updateRow(idx, { category: e.target.value })}
                    className="w-full rounded border border-slate-300 bg-white px-2 py-1.5 text-xs"
                  >
                    {Array.from(
                      new Set([...knownCategories, ...(r.category ? [r.category] : []), "Others"])
                    ).map((cat) => (
                      <option key={cat} value={cat}>
                        {cat === "Others" ? "Others (Lainnya)" : cat}
                      </option>
                    ))}
                  </select>
                )}
                <textarea
                  rows={2}
                  value={r.memo}
                  onChange={(e) => updateRow(idx, { memo: e.target.value })}
                  placeholder="Memo..."
                  className="w-full rounded border border-slate-300 bg-white px-2 py-1.5 text-xs"
                />
              </div>
            ))}
          </div>

          {/* Desktop Full Table */}
          <div
            className="hidden max-h-[480px] overflow-auto rounded-lg border border-slate-200 md:block"
            onScroll={() => setMemoTip(null)}
          >
            <table className="min-w-full divide-y divide-slate-200 text-left text-xs">
              <thead className="sticky top-0 z-20 bg-slate-900 text-white">
                <tr>
                  <th className="px-2 py-2">Setuju</th>
                  <th className="px-2 py-2">Status</th>
                  <th className="px-2 py-2">Date</th>
                  <th className="px-2 py-2">Type</th>
                  <th className="px-2 py-2">Category</th>
                  <th className="px-2 py-2">Amount</th>
                  <th className="px-2 py-2">Memo</th>
                  <th className="px-2 py-2">Wallet</th>
                  <th className="px-2 py-2">Hapus</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 bg-white">
                {rows.map((r, idx) => (
                  <tr key={idx} className="hover:bg-slate-50">
                    <td className="px-2 py-1.5 text-center">
                      <input
                        type="checkbox"
                        checked={r.approved}
                        onChange={(e) =>
                          updateRow(idx, { approved: e.target.checked })
                        }
                      />
                    </td>
                    <td className="whitespace-nowrap px-2 py-1.5">
                      <span
                        className={`whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] font-semibold ${
                          r.dup_status.includes("Potensi")
                            ? "bg-amber-100 text-amber-900"
                            : r.dup_status.includes("Duplikat")
                            ? "bg-red-100 text-red-800"
                            : "bg-emerald-100 text-emerald-800"
                        }`}
                        title={r.dup_detail || ""}
                      >
                        {r.dup_status}
                      </span>
                    </td>
                    <td className="px-2 py-1.5">
                      <input
                        value={r.date_display}
                        onChange={(e) =>
                          updateRow(idx, { date_display: e.target.value })
                        }
                        className="w-40 rounded border border-slate-300 px-2 py-1 text-xs"
                      />
                    </td>
                    <td className="px-2 py-1.5">
                      <select
                        value={r.type}
                        onChange={(e) =>
                          updateRow(idx, {
                            type: e.target.value as "Expense" | "Income" | "Transfer",
                          })
                        }
                        className="rounded border border-slate-300 px-1.5 py-1 text-xs"
                      >
                        <option value="Expense">Expense</option>
                        <option value="Income">Income</option>
                        <option value="Transfer">Transfer</option>
                      </select>
                    </td>
                    <td className="px-2 py-1.5">
                      {r.type === "Transfer" ? (
                        <select
                          value="Transfer"
                          disabled
                          className="w-44 rounded border border-slate-300 bg-slate-100 px-2 py-1 text-xs"
                        >
                          <option value="Transfer">Transfer</option>
                        </select>
                      ) : (
                        <select
                          value={
                            knownCategories.includes(r.category)
                              ? r.category
                              : r.category && rows.some((x) => x.source_file.endsWith(".csv"))
                              ? r.category
                              : "Others"
                          }
                          title={r.category}
                          onChange={(e) =>
                            updateRow(idx, { category: e.target.value })
                          }
                          className="w-44 rounded border border-slate-300 bg-white px-2 py-1 text-xs"
                        >
                          {Array.from(
                            new Set([
                              ...knownCategories,
                              ...(r.category ? [r.category] : []),
                              "Others",
                            ])
                          ).map((cat) => (
                            <option key={cat} value={cat}>
                              {cat === "Others" ? "Others (Lainnya)" : cat}
                            </option>
                          ))}
                        </select>
                      )}
                    </td>
                    <td className="px-2 py-1.5">
                      <input
                        type="number"
                        step="any"
                        value={r.amount}
                        onChange={(e) =>
                          updateRow(idx, {
                            amount: parseFloat(e.target.value) || 0,
                          })
                        }
                        title={formatIDR(r.amount)}
                        className="w-28 rounded border border-slate-300 px-2 py-1 text-right text-xs font-semibold"
                      />
                    </td>
                    <td className="px-2 py-1.5">
                      <input
                        value={r.memo}
                        title={r.memo || "(Memo kosong)"}
                        onMouseEnter={(e) => showMemoTip(e.currentTarget, r.memo)}
                        onMouseLeave={() => setMemoTip(null)}
                        onFocus={(e) => showMemoTip(e.currentTarget, r.memo)}
                        onBlur={() => setMemoTip(null)}
                        onChange={(e) => {
                          updateRow(idx, { memo: e.target.value });
                          showMemoTip(e.currentTarget, e.target.value);
                        }}
                        className="w-48 rounded border border-slate-300 px-2 py-1 text-xs"
                      />
                    </td>
                    <td className="px-2 py-1.5">
                      <input
                        value={r.wallet_raw}
                        title={r.wallet_raw}
                        onChange={(e) =>
                          updateRow(idx, { wallet_raw: e.target.value })
                        }
                        className="w-40 rounded border border-slate-300 px-2 py-1 text-xs"
                      />
                    </td>
                    <td className="px-2 py-1.5 text-center">
                      <button
                        onClick={() => removeRow(idx)}
                        className="rounded p-1 text-slate-400 hover:bg-red-50 hover:text-red-700"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {memoTip && (
        <div
          className="pointer-events-none fixed z-50 max-w-xs whitespace-normal break-words rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs font-medium text-white shadow-xl"
          style={{
            left: memoTip.left,
            top: memoTip.top,
            transform: memoTip.placeBelow ? "none" : "translateY(-100%)",
          }}
        >
          {memoTip.text}
        </div>
      )}
    </div>
  );
};
