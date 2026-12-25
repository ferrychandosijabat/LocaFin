import React, { useEffect, useMemo, useState } from "react";
import {
  ArrowLeft,
  ArrowLeftRight,
  Copy,
  Pencil,
  Trash2,
} from "lucide-react";
import { CategoryIcon } from "../components/CategoryVisuals";
import {
  apiFetch,
  CategoryDetail,
  fetchCategories,
  fetchCategoryDetails,
  fetchSubcategories,
  fetchWallets,
  formatIDR,
  postTransactionIdempotent,
  Preferences,
  SubcategoryItem,
  TransactionRow,
  WalletBalance,
} from "../lib/api";

import {
  getLastTransferTarget,
  getLastWallet,
  setLastTransferTarget,
  setLastWallet,
} from "../lib/useFormDraft";

export type TransactionPageMode = "detail" | "edit" | "duplicate" | "create";

const MANUAL_DRAFT_KEY = "lokafin_draft_dashboard_manual";

interface TransactionPageProps {
  mode: TransactionPageMode;
  tx?: TransactionRow | null;
  accountId?: number | null;
  preferences?: Preferences;
  onChangeMode: (mode: TransactionPageMode) => void;
  /** Called when leaving the page; `changed` = true if data was created/edited/deleted. */
  onClose: (changed: boolean) => void;
}

function nowDatePart(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(
    d.getDate()
  ).padStart(2, "0")}`;
}

function nowTimePart(): string {
  const d = new Date();
  return `${String(d.getHours()).padStart(2, "0")}:${String(
    d.getMinutes()
  ).padStart(2, "0")}`;
}

function parseDateDisplayToParts(display?: string): {
  datePart: string;
  timePart: string;
} | null {
  if (!display) return null;
  const m = display
    .trim()
    .match(/^(\d{1,2})\/(\d{1,2})\/(\d{4}),\s*(\d{1,2}):(\d{2})\s*(AM|PM)$/i);
  if (!m) return null;
  const mm = m[1].padStart(2, "0");
  const dd = m[2].padStart(2, "0");
  const yyyy = m[3];
  let hh = parseInt(m[4], 10);
  const min = m[5];
  const ampm = m[6].toUpperCase();
  if (ampm === "AM") {
    if (hh === 12) hh = 0;
  } else if (hh !== 12) {
    hh += 12;
  }
  return {
    datePart: `${yyyy}-${mm}-${dd}`,
    timePart: `${String(hh).padStart(2, "0")}:${min}`,
  };
}

function splitTxDateTime(tx?: TransactionRow | null): {
  datePart: string;
  timePart: string;
} {
  if (tx?.timestamp) {
    const iso = String(tx.timestamp).trim();
    if (/^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}/.test(iso)) {
      return {
        datePart: iso.slice(0, 10),
        timePart: iso.slice(11, 16),
      };
    }
  }
  const fromDisplay = parseDateDisplayToParts(tx?.date_display);
  if (fromDisplay) return fromDisplay;
  return { datePart: nowDatePart(), timePart: nowTimePart() };
}

function combineDateTimeToDisplay(datePart: string, timePart: string): string {
  const [yyyy, mm, dd] = datePart.split("-");
  const [hStr, mStr] = (timePart || "00:00").split(":");
  const h24 = parseInt(hStr || "0", 10);
  const min = (mStr || "00").padStart(2, "0");
  const ampm = h24 < 12 ? "AM" : "PM";
  const h12 = h24 % 12 || 12;
  return `${mm}/${dd}/${yyyy}, ${h12}:${min} ${ampm}`;
}

function DetailRow({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-4 py-2.5 text-sm">
      <span className="shrink-0 text-slate-500">{label}</span>
      <span className="min-w-0 break-words text-right font-semibold text-slate-900">
        {value}
      </span>
    </div>
  );
}

export const TransactionPage: React.FC<TransactionPageProps> = ({
  mode,
  tx,
  accountId,
  preferences,
  onChangeMode,
  onClose,
}) => {
  const incomeColor = preferences?.income_color || "#059669";
  const expenseColor = preferences?.expense_color || "#DC2626";

  const [catDetails, setCatDetails] = useState<CategoryDetail[]>([]);
  const [categories, setCategories] = useState<string[]>([]);
  const [subcategories, setSubcategories] = useState<SubcategoryItem[]>([]);
  const [wallets, setWallets] = useState<WalletBalance[]>([]);

  const initialSrc = tx ? tx.source_wallet || tx.wallet_raw : getLastWallet("BCA");
  const initialDst = tx ? tx.target_wallet || "" : getLastTransferTarget("SeaBank");
  const initialDT = splitTxDateTime(tx);

  const [datePart, setDatePart] = useState(initialDT.datePart);
  const [timePart, setTimePart] = useState(initialDT.timePart);
  const [type, setType] = useState<"Expense" | "Income" | "Transfer">(
    tx ? tx.type : "Expense"
  );
  const [amount, setAmount] = useState(tx ? String(Math.abs(tx.amount)) : "");
  const [srcWallet, setSrcWallet] = useState(initialSrc);
  const [dstWallet, setDstWallet] = useState(initialDst);
  const [category, setCategory] = useState(tx ? tx.category : "Others");
  const [subcategory, setSubcategory] = useState(tx?.subcategory || "");
  const [memo, setMemo] = useState(tx?.memo || "");

  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);

  // Reset the form whenever a different transaction/mode is shown
  useEffect(() => {
    if (mode === "create" || !tx) {
      let restored: Partial<{
        date: string;
        datePart: string;
        timePart: string;
        type: "Expense" | "Income" | "Transfer";
        amount: string;
        srcWallet: string;
        dstWallet: string;
        category: string;
        subcategory: string;
        memo: string;
      }> | null = null;
      try {
        const raw = window.localStorage.getItem(MANUAL_DRAFT_KEY);
        if (raw) restored = JSON.parse(raw);
      } catch {
        restored = null;
      }
      const parsedOld = parseDateDisplayToParts(restored?.date);
      setDatePart(restored?.datePart || parsedOld?.datePart || nowDatePart());
      setTimePart(restored?.timePart || parsedOld?.timePart || nowTimePart());
      setType(restored?.type || "Expense");
      setAmount(restored?.amount || "");
      setSrcWallet(restored?.srcWallet || getLastWallet("BCA"));
      setDstWallet(restored?.dstWallet || getLastTransferTarget("SeaBank"));
      setCategory(restored?.category || "Others");
      setSubcategory(restored?.subcategory || "");
      setMemo(restored?.memo || "");
    } else {
      const dt = splitTxDateTime(tx);
      setDatePart(dt.datePart);
      setTimePart(dt.timePart);
      setType(tx.type);
      setAmount(String(Math.abs(tx.amount)));
      setSrcWallet(tx.source_wallet || tx.wallet_raw);
      setDstWallet(tx.target_wallet || "");
      setCategory(tx.category);
      setSubcategory(tx.subcategory || "");
      setMemo(tx.memo || "");
    }
    setErr(null);
    setConfirmDelete(false);
  }, [tx, mode]);

  // Persist create-mode draft to localStorage
  useEffect(() => {
    if (mode !== "create") return;
    try {
      window.localStorage.setItem(
        MANUAL_DRAFT_KEY,
        JSON.stringify({
          datePart,
          timePart,
          type,
          amount,
          srcWallet,
          dstWallet,
          category,
          subcategory,
          memo,
        })
      );
    } catch {
      // ignore storage errors
    }
  }, [
    mode,
    datePart,
    timePart,
    type,
    amount,
    srcWallet,
    dstWallet,
    category,
    subcategory,
    memo,
  ]);

  useEffect(() => {
    fetchCategoryDetails()
      .then((r) => setCatDetails(r.details))
      .catch(() => {});
    fetchCategories(false)
      .then(setCategories)
      .catch(() => {});
    fetchWallets(false, true, accountId)
      .then(setWallets)
      .catch(() => {});
  }, [accountId]);

  useEffect(() => {
    if (mode === "detail" || type === "Transfer" || !category) {
      setSubcategories([]);
      return;
    }
    fetchSubcategories(category)
      .then(setSubcategories)
      .catch(() => setSubcategories([]));
  }, [mode, type, category]);

  const catStyle = tx ? catDetails.find((c) => c.name === tx.category) : undefined;
  const isTransfer = tx ? tx.type === "Transfer" : type === "Transfer";
  const iconBg = isTransfer ? "#0284C7" : catStyle?.color || "#0F766E";
  const amtColor = isTransfer
    ? "#0284C7"
    : tx?.type === "Income"
    ? incomeColor
    : expenseColor;
  const amtText = tx
    ? isTransfer
      ? formatIDR(Math.abs(tx.amount))
      : formatIDR(tx.type === "Expense" ? -Math.abs(tx.amount) : Math.abs(tx.amount))
    : formatIDR(0);

  const walletOptions = useMemo(() => {
    const names = wallets.filter((w) => !w.is_archived).map((w) => w.name);
    for (const n of [initialSrc, initialDst]) {
      if (n && !names.includes(n)) names.push(n);
    }
    return names;
  }, [wallets, initialSrc, initialDst]);

  const categoryOptions = useMemo(() => {
    const list = categories.length > 0 ? [...categories] : ["Others"];
    if (tx?.category && tx.category !== "Transfer" && !list.includes(tx.category)) {
      list.push(tx.category);
    }
    return list;
  }, [categories, tx?.category]);

  const buildPayload = (): Record<string, unknown> | null => {
    const amt = parseFloat(amount);
    if (!amt || amt <= 0) {
      setErr("Nominal harus lebih dari 0.");
      return null;
    }
    if (!datePart || !timePart) {
      setErr("Tanggal dan waktu wajib diisi.");
      return null;
    }
    if (!srcWallet) {
      setErr("Dompet wajib dipilih.");
      return null;
    }
    if (type === "Transfer") {
      if (!dstWallet) {
        setErr("Dompet tujuan wajib dipilih untuk Transfer.");
        return null;
      }
      if (dstWallet === srcWallet) {
        setErr("Dompet sumber dan tujuan tidak boleh sama untuk Transfer.");
        return null;
      }
    }
    return {
      timestamp: combineDateTimeToDisplay(datePart, timePart),
      type,
      category: type === "Transfer" ? "Transfer" : category || "Others",
      subcategory: type === "Transfer" ? "" : subcategory,
      amount: amt,
      currency: tx?.currency || "IDR",
      memo: memo.trim(),
      wallet_raw: type === "Transfer" ? `${srcWallet} -> ${dstWallet}` : srcWallet,
    };
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr(null);
    const payload = buildPayload();
    if (!payload) return;
    setBusy(true);
    try {
      if (mode === "edit" && tx) {
        await apiFetch(`/api/transactions/${tx.id}`, {
          method: "PUT",
          body: JSON.stringify(payload),
        });
      } else {
        const res = await postTransactionIdempotent(
          { ...payload, fee_amount: 0 },
          `${mode === "duplicate" ? "Duplikat" : type}: ${memo.trim() || category}`
        );
        if (!res.queued && res.inserted === 0) {
          setErr(
            "Transaksi identik sudah ada (terdeteksi duplikat). Ubah tanggal, nominal, atau memo lalu simpan lagi."
          );
          setBusy(false);
          return;
        }
        setLastWallet(srcWallet);
        if (type === "Transfer") {
          setLastTransferTarget(dstWallet);
        }
        if (mode === "create") {
          try {
            window.localStorage.removeItem(MANUAL_DRAFT_KEY);
          } catch {
            // ignore
          }
        }
      }
      onClose(true);
    } catch (error) {
      setErr(error instanceof Error ? error.message : "Gagal menyimpan transaksi.");
    } finally {
      setBusy(false);
    }
  };

  const handleDelete = async () => {
    if (!tx) return;
    setBusy(true);
    setErr(null);
    try {
      await apiFetch(`/api/transactions/${tx.id}`, { method: "DELETE" });
      onClose(true);
    } catch (error) {
      setErr(error instanceof Error ? error.message : "Gagal menghapus transaksi.");
      setConfirmDelete(false);
    } finally {
      setBusy(false);
    }
  };

  /* ---------------------------- Detail view ---------------------------- */
  if (mode === "detail" && tx) {
    return (
      <div className="mx-auto max-w-xl space-y-4">
        <button
          type="button"
          onClick={() => onClose(false)}
          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
        >
          <ArrowLeft className="h-4 w-4" />
          Kembali
        </button>

        {err && (
          <div className="rounded-lg border border-red-300 bg-red-50 px-3 py-2 text-xs font-semibold text-red-800">
            {err}
          </div>
        )}

        <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
          <div className="flex items-center gap-3 border-b border-slate-100 px-4 py-4">
            <span
              className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full text-white"
              style={{ backgroundColor: iconBg }}
            >
              {isTransfer ? (
                <ArrowLeftRight className="h-5 w-5" />
              ) : (
                <CategoryIcon icon={catStyle?.icon || "tag"} className="h-5 w-5" />
              )}
            </span>
            <div className="min-w-0 flex-1">
              <div className="truncate text-sm font-bold text-slate-900">
                {tx.memo?.trim() || tx.category}
              </div>
              <div className="text-xs text-slate-500">{tx.type}</div>
            </div>
            <div className="text-right text-lg font-extrabold" style={{ color: amtColor }}>
              {amtText}
            </div>
          </div>

          <div className="divide-y divide-slate-100 px-4">
            <DetailRow label="Tanggal" value={tx.date_display} />
            <DetailRow label="Tipe" value={tx.type} />
            {!isTransfer && (
              <DetailRow
                label="Kategori"
                value={tx.subcategory ? `${tx.category} · ${tx.subcategory}` : tx.category}
              />
            )}
            <DetailRow
              label={isTransfer ? "Dari → Ke" : "Dompet"}
              value={isTransfer ? `${tx.source_wallet} → ${tx.target_wallet}` : tx.wallet_raw}
            />
            <DetailRow label="Memo" value={tx.memo?.trim() || "-"} />
            <DetailRow label="Mata Uang" value={tx.currency || "IDR"} />
            {tx.source_file && <DetailRow label="Sumber Data" value={tx.source_file} />}
          </div>
        </div>

        <div className="grid grid-cols-3 gap-2">
          <button
            type="button"
            onClick={() => onChangeMode("duplicate")}
            className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-slate-300 bg-white py-2.5 text-xs font-semibold text-slate-800 hover:bg-slate-50"
          >
            <Copy className="h-4 w-4" />
            Duplikat
          </button>
          <button
            type="button"
            onClick={() => onChangeMode("edit")}
            className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-teal-700 py-2.5 text-xs font-semibold text-white hover:bg-teal-800"
          >
            <Pencil className="h-4 w-4" />
            Edit
          </button>
          <button
            type="button"
            onClick={() => setConfirmDelete(true)}
            className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-red-300 bg-red-50 py-2.5 text-xs font-semibold text-red-800 hover:bg-red-100"
          >
            <Trash2 className="h-4 w-4" />
            Hapus
          </button>
        </div>

        {confirmDelete && (
          <div
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4"
            onClick={() => !busy && setConfirmDelete(false)}
          >
            <div
              role="alertdialog"
              aria-modal="true"
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-sm space-y-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-2xl"
            >
              <div>
                <h3 className="text-base font-bold text-slate-900">Hapus transaksi?</h3>
                <p className="mt-1 text-sm text-slate-600">
                  {tx.memo?.trim() || tx.category} · {amtText}. Tindakan ini tidak dapat
                  dibatalkan.
                </p>
              </div>
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => setConfirmDelete(false)}
                  className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                >
                  Batal
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={handleDelete}
                  className="rounded-lg bg-red-600 px-4 py-2 text-xs font-semibold text-white hover:bg-red-700 disabled:opacity-60"
                >
                  {busy ? "Menghapus..." : "Ya, Hapus"}
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    );
  }

  /* ------------------------ Create / Edit / Duplicate form ------------------------ */
  const isEdit = mode === "edit";
  const isCreate = mode === "create";
  return (
    <div className="mx-auto max-w-xl space-y-4">
      <button
        type="button"
        onClick={() => (isEdit ? onChangeMode("detail") : onClose(false))}
        className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
      >
        <ArrowLeft className="h-4 w-4" />
        Kembali
      </button>

      <form
        onSubmit={handleSave}
        className="space-y-3.5 rounded-xl border border-slate-200 bg-white p-4 shadow-sm"
      >
        <div>
          <h2 className="text-base font-bold text-slate-900">
            {isEdit
              ? "Edit Transaksi"
              : isCreate
              ? "Tambah Transaksi"
              : "Duplikat Transaksi"}
          </h2>
          <p className="text-[11px] text-slate-500">
            {isEdit
              ? "Ubah data lalu simpan perubahan."
              : isCreate
              ? "Catat transaksi manual baru."
              : "Data disalin dari transaksi asal. Ubah seperlunya lalu simpan sebagai transaksi baru."}
          </p>
        </div>

        {err && (
          <div className="rounded-lg border border-red-300 bg-red-50 px-3 py-2 text-xs font-semibold text-red-800">
            {err}
          </div>
        )}

        <div className="grid grid-cols-3 gap-1.5">
          {(["Expense", "Income", "Transfer"] as const).map((t) => (
            <button
              key={t}
              type="button"
              onClick={() => setType(t)}
              className={`rounded-lg border py-1.5 text-xs font-bold transition ${
                type === t
                  ? t === "Income"
                    ? "border-emerald-700 bg-emerald-700 text-white"
                    : t === "Transfer"
                    ? "border-sky-700 bg-sky-700 text-white"
                    : "border-red-700 bg-red-700 text-white"
                  : "border-slate-300 bg-slate-50 text-slate-700"
              }`}
            >
              {t}
            </button>
          ))}
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-700">
              Tanggal
            </label>
            <input
              type="date"
              value={datePart}
              onChange={(e) => setDatePart(e.target.value)}
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              required
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-700">
              Waktu
            </label>
            <input
              type="time"
              value={timePart}
              onChange={(e) => setTimePart(e.target.value)}
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              required
            />
          </div>
        </div>

        <div>
          <label className="mb-1 block text-xs font-semibold text-slate-700">
            Nominal (IDR)
          </label>
          <input
            type="number"
            min="1"
            step="any"
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
            className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-bold"
            required
          />
        </div>

        <div className={`grid gap-2.5 ${type === "Transfer" ? "grid-cols-2" : "grid-cols-1"}`}>
          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-700">
              {type === "Transfer" ? "Dari Dompet" : "Dompet"}
            </label>
            <select
              value={srcWallet}
              onChange={(e) => setSrcWallet(e.target.value)}
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
            >
              {walletOptions.map((n) => (
                <option key={n} value={n}>
                  {n}
                </option>
              ))}
            </select>
          </div>
          {type === "Transfer" && (
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700">
                Ke Dompet
              </label>
              <select
                value={dstWallet}
                onChange={(e) => setDstWallet(e.target.value)}
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
              >
                <option value="">Pilih dompet tujuan</option>
                {walletOptions.map((n) => (
                  <option key={n} value={n}>
                    {n}
                  </option>
                ))}
              </select>
            </div>
          )}
        </div>

        {type !== "Transfer" && (
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700">
                Kategori
              </label>
              <select
                value={category}
                onChange={(e) => {
                  setCategory(e.target.value);
                  setSubcategory("");
                }}
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
              >
                {categoryOptions.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </div>
            {subcategories.length > 0 && (
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700">
                  Subkategori
                </label>
                <select
                  value={subcategory}
                  onChange={(e) => setSubcategory(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                >
                  <option value="">— Tanpa subkategori —</option>
                  {subcategories.map((s) => (
                    <option key={s.id} value={s.name}>
                      {s.name}
                    </option>
                  ))}
                </select>
              </div>
            )}
          </div>
        )}

        <div>
          <label className="mb-1 block text-xs font-semibold text-slate-700">Memo</label>
          <input
            value={memo}
            onChange={(e) => setMemo(e.target.value)}
            className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
          />
        </div>

        <div className="flex gap-2 pt-1">
          <button
            type="button"
            disabled={busy}
            onClick={() => (isEdit ? onChangeMode("detail") : onClose(false))}
            className="rounded-lg border border-slate-300 bg-white px-4 py-2.5 text-sm font-semibold text-slate-700 hover:bg-slate-50"
          >
            Batal
          </button>
          <button
            type="submit"
            disabled={busy}
            className="flex-1 rounded-lg bg-teal-700 py-2.5 text-sm font-semibold text-white hover:bg-teal-800 disabled:opacity-60"
          >
            {busy ? "Menyimpan..." : isEdit ? "Simpan Perubahan" : "Simpan Sebagai Transaksi Baru"}
          </button>
        </div>
      </form>
    </div>
  );
};
