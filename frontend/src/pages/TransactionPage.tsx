import React, { useEffect, useMemo, useState } from "react";
import {
  ArrowLeft,
  ArrowLeftRight,
  Check,
  ChevronRight,
  Copy,
  Pencil,
  Search,
  Trash2,
  X,
} from "lucide-react";
import { CategoryIcon } from "../components/CategoryVisuals";
import { WalletIcon } from "../components/WalletVisuals";
import {
  apiFetch,
  CategoryDetail,
  fetchCategories,
  fetchCategoryDetails,
  fetchWallets,
  formatIDR,
  postTransactionIdempotent,
  Preferences,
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
  const [wallets, setWallets] = useState<WalletBalance[]>([]);

  const [pickerView, setPickerView] = useState<
    null | "wallet-src" | "wallet-dst" | "category"
  >(null);
  const [catTab, setCatTab] = useState<"INCOME" | "EXPENSE">("EXPENSE");
  const [catSearchOpen, setCatSearchOpen] = useState(false);
  const [catSearch, setCatSearch] = useState("");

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
    setPickerView(null);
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

  const activeWallets = useMemo(
    () => wallets.filter((w) => !w.is_archived),
    [wallets]
  );

  const includedWallets = useMemo(
    () => activeWallets.filter((w) => !w.exclude_from_balance),
    [activeWallets]
  );

  const excludedWallets = useMemo(
    () => activeWallets.filter((w) => Boolean(w.exclude_from_balance)),
    [activeWallets]
  );

  const mergedCategories = useMemo<CategoryDetail[]>(() => {
    const byName = new Map<string, CategoryDetail>();
    for (const c of catDetails) {
      byName.set(c.name, c);
    }
    for (const name of categories) {
      if (name !== "Transfer" && !byName.has(name)) {
        byName.set(name, {
          name,
          color: "#0F766E",
          icon: "tag",
          type: "EXPENSE",
          subcategories: [],
          tx_count: 0,
          expense_count: 0,
          income_count: 0,
          total_expense: 0,
          total_income: 0,
          net_amount: 0,
          expense_share_pct: 0,
          rule_count: 0,
          is_deletable: false,
        });
      }
    }
    return Array.from(byName.values());
  }, [catDetails, categories]);

  const filteredCategories = useMemo(() => {
    const q = catSearch.trim().toLowerCase();
    return mergedCategories
      .filter((c) => {
        if (c.name === "Transfer") return false;
        const cType = c.type || "EXPENSE";
        if (!q && cType !== catTab) return false;
        if (!q) return true;
        if (c.name.toLowerCase().includes(q)) return true;
        return (c.subcategories || []).some((s) =>
          s.name.toLowerCase().includes(q)
        );
      })
      .map((c) => {
        if (!q) return c;
        const catMatches = c.name.toLowerCase().includes(q);
        const subs = catMatches
          ? c.subcategories || []
          : (c.subcategories || []).filter((s) =>
              s.name.toLowerCase().includes(q)
            );
        return { ...c, subcategories: subs };
      });
  }, [mergedCategories, catTab, catSearch]);

  const srcWalletObj = activeWallets.find((w) => w.name === srcWallet);
  const dstWalletObj = activeWallets.find((w) => w.name === dstWallet);
  const selectedCatObj = mergedCategories.find((c) => c.name === category);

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

  /* ------------------------ Sub-menu: Select Wallet ------------------------ */
  if (pickerView === "wallet-src" || pickerView === "wallet-dst") {
    const selectedName = pickerView === "wallet-src" ? srcWallet : dstWallet;
    const handleSelectWallet = (name: string) => {
      if (pickerView === "wallet-src") {
        setSrcWallet(name);
      } else {
        setDstWallet(name);
      }
      setPickerView(null);
    };

    const renderWalletRow = (w: WalletBalance) => {
      const checked = selectedName === w.name;
      return (
        <button
          key={w.id || w.name}
          type="button"
          onClick={() => handleSelectWallet(w.name)}
          className="flex w-full items-center justify-between gap-3 rounded-xl px-3 py-2.5 text-left transition hover:bg-slate-50"
        >
          <div className="flex min-w-0 flex-1 items-center gap-3">
            <span
              className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-white shadow-sm"
              style={{ backgroundColor: w.color || "#0F766E" }}
            >
              <WalletIcon icon={w.icon || "wallet"} className="h-5 w-5" />
            </span>
            <div className="min-w-0 flex-1">
              <div className="truncate text-sm font-bold text-slate-900">
                {w.name}
              </div>
              <div className="text-xs font-medium text-slate-500">
                {formatIDR(w.balance)}
              </div>
            </div>
          </div>
          <span
            className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full border-2 transition ${
              checked
                ? "border-teal-600 bg-teal-600 text-white"
                : "border-slate-300 bg-transparent"
            }`}
          >
            {checked && <Check className="h-3.5 w-3.5 stroke-[3]" />}
          </span>
        </button>
      );
    };

    return (
      <div className="mx-auto max-w-xl space-y-3">
        <div className="flex items-center justify-between rounded-xl border border-slate-200 bg-white px-3 py-2.5 shadow-sm">
          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={() => setPickerView(null)}
              aria-label="Kembali"
              className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-slate-700 hover:bg-slate-100"
            >
              <ArrowLeft className="h-5 w-5" />
            </button>
            <h2 className="text-base font-bold text-slate-900">
              {pickerView === "wallet-dst" ? "Pilih Dompet Tujuan" : "Select wallet"}
            </h2>
          </div>
        </div>

        <div className="space-y-4 rounded-xl border border-slate-200 bg-white p-3 shadow-sm">
          {includedWallets.length > 0 && (
            <div className="space-y-1">
              <div className="px-2 pb-1 text-xs font-semibold text-slate-500">
                Included in total
              </div>
              {includedWallets.map(renderWalletRow)}
            </div>
          )}

          {excludedWallets.length > 0 && (
            <div className="space-y-1 border-t border-slate-100 pt-3">
              <div className="px-2 pb-1 text-xs font-semibold text-slate-500">
                Excluded from total
              </div>
              {excludedWallets.map(renderWalletRow)}
            </div>
          )}

          {activeWallets.length === 0 && (
            <div className="py-8 text-center text-xs text-slate-500">
              Belum ada dompet aktif.
            </div>
          )}
        </div>
      </div>
    );
  }

  /* ------------------------ Sub-menu: Select Category ------------------------ */
  if (pickerView === "category") {
    return (
      <div className="mx-auto max-w-xl space-y-3">
        <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
          <div className="flex items-center justify-between px-3 py-2.5">
            <div className="flex items-center gap-2.5">
              <button
                type="button"
                onClick={() => setPickerView(null)}
                aria-label="Kembali"
                className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-slate-700 hover:bg-slate-100"
              >
                <ArrowLeft className="h-5 w-5" />
              </button>
              <h2 className="text-base font-bold text-slate-900">Select Category</h2>
            </div>
            <button
              type="button"
              onClick={() => {
                setCatSearchOpen((v) => {
                  if (v) setCatSearch("");
                  return !v;
                });
              }}
              aria-label="Cari kategori"
              className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-slate-700 hover:bg-slate-100"
            >
              {catSearchOpen ? <X className="h-4 w-4" /> : <Search className="h-4 w-4" />}
            </button>
          </div>

          {catSearchOpen && (
            <div className="border-t border-slate-100 px-3 py-2">
              <input
                type="text"
                autoFocus
                value={catSearch}
                onChange={(e) => setCatSearch(e.target.value)}
                placeholder="Cari kategori atau subkategori..."
                className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-sm"
              />
            </div>
          )}

          <div className="grid grid-cols-2 border-t border-slate-100 text-xs font-bold">
            {(["INCOME", "EXPENSE"] as const).map((t) => {
              const active = catTab === t;
              return (
                <button
                  key={t}
                  type="button"
                  onClick={() => setCatTab(t)}
                  className={`border-b-2 py-2.5 text-center tracking-wide transition ${
                    active
                      ? "border-teal-700 text-slate-900"
                      : "border-transparent text-slate-500 hover:text-slate-700"
                  }`}
                >
                  {t}
                </button>
              );
            })}
          </div>
        </div>

        <div className="space-y-1 rounded-xl border border-slate-200 bg-white p-2.5 shadow-sm">
          {filteredCategories.map((c) => {
            const catSelected = category === c.name && !subcategory;
            const subs = c.subcategories || [];
            const catColor = c.color || "#0F766E";
            return (
              <div key={c.name} className="space-y-0.5">
                <button
                  type="button"
                  onClick={() => {
                    setCategory(c.name);
                    setSubcategory("");
                    setPickerView(null);
                  }}
                  className="flex w-full items-center justify-between gap-3 rounded-xl px-2.5 py-2 text-left transition hover:bg-slate-50"
                >
                  <div className="flex min-w-0 flex-1 items-center gap-3">
                    <span
                      className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-white shadow-sm"
                      style={{ backgroundColor: catColor }}
                    >
                      <CategoryIcon icon={c.icon || "tag"} className="h-5 w-5" />
                    </span>
                    <span className="truncate text-sm font-bold text-slate-900">
                      {c.name}
                    </span>
                  </div>
                  <span
                    className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full border-2 transition ${
                      catSelected
                        ? "border-teal-600 bg-teal-600 text-white"
                        : "border-slate-300 bg-transparent"
                    }`}
                  >
                    {catSelected && <Check className="h-3.5 w-3.5 stroke-[3]" />}
                  </span>
                </button>

                {subs.length > 0 && (
                  <div className="ml-7 border-l border-dashed border-slate-300 pl-4">
                    {subs.map((sub) => {
                      const subSelected =
                        category === c.name && subcategory === sub.name;
                      return (
                        <button
                          key={sub.id}
                          type="button"
                          onClick={() => {
                            setCategory(c.name);
                            setSubcategory(sub.name);
                            setPickerView(null);
                          }}
                          className="flex w-full items-center justify-between gap-3 rounded-xl px-2.5 py-2 text-left transition hover:bg-slate-50"
                        >
                          <div className="flex min-w-0 flex-1 items-center gap-3">
                            <span
                              className="h-2.5 w-2.5 shrink-0 rounded-full"
                              style={{ backgroundColor: catColor }}
                            />
                            <span className="truncate text-sm font-medium text-slate-800">
                              {sub.name}
                            </span>
                          </div>
                          <span
                            className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full border-2 transition ${
                              subSelected
                                ? "border-teal-600 bg-teal-600 text-white"
                                : "border-slate-300 bg-transparent"
                            }`}
                          >
                            {subSelected && (
                              <Check className="h-3.5 w-3.5 stroke-[3]" />
                            )}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })}

          {filteredCategories.length === 0 && (
            <div className="py-8 text-center text-xs text-slate-500">
              Tidak ada kategori yang cocok.
            </div>
          )}
        </div>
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
            <button
              type="button"
              onClick={() => setPickerView("wallet-src")}
              className="flex w-full items-center justify-between gap-2 rounded-lg border border-slate-300 bg-white px-3 py-2 text-left text-sm transition hover:bg-slate-50"
            >
              <span className="flex min-w-0 items-center gap-2.5">
                <span
                  className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-white"
                  style={{ backgroundColor: srcWalletObj?.color || "#0F766E" }}
                >
                  <WalletIcon
                    icon={srcWalletObj?.icon || "wallet"}
                    className="h-3.5 w-3.5"
                  />
                </span>
                <span className="truncate font-semibold text-slate-900">
                  {srcWallet || "Pilih dompet"}
                </span>
              </span>
              <ChevronRight className="h-4 w-4 shrink-0 text-slate-400" />
            </button>
          </div>
          {type === "Transfer" && (
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700">
                Ke Dompet
              </label>
              <button
                type="button"
                onClick={() => setPickerView("wallet-dst")}
                className="flex w-full items-center justify-between gap-2 rounded-lg border border-slate-300 bg-white px-3 py-2 text-left text-sm transition hover:bg-slate-50"
              >
                <span className="flex min-w-0 items-center gap-2.5">
                  <span
                    className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-white"
                    style={{ backgroundColor: dstWalletObj?.color || "#0284C7" }}
                  >
                    <WalletIcon
                      icon={dstWalletObj?.icon || "wallet"}
                      className="h-3.5 w-3.5"
                    />
                  </span>
                  <span className="truncate font-semibold text-slate-900">
                    {dstWallet || "Pilih dompet tujuan"}
                  </span>
                </span>
                <ChevronRight className="h-4 w-4 shrink-0 text-slate-400" />
              </button>
            </div>
          )}
        </div>

        {type !== "Transfer" && (
          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-700">
              Kategori
            </label>
            <button
              type="button"
              onClick={() => {
                setCatTab(type === "Income" ? "INCOME" : "EXPENSE");
                setCatSearch("");
                setCatSearchOpen(false);
                setPickerView("category");
              }}
              className="flex w-full items-center justify-between gap-2 rounded-lg border border-slate-300 bg-white px-3 py-2 text-left text-sm transition hover:bg-slate-50"
            >
              <span className="flex min-w-0 items-center gap-2.5">
                <span
                  className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-white"
                  style={{ backgroundColor: selectedCatObj?.color || "#0F766E" }}
                >
                  <CategoryIcon
                    icon={selectedCatObj?.icon || "tag"}
                    className="h-3.5 w-3.5"
                  />
                </span>
                <span className="truncate font-semibold text-slate-900">
                  {subcategory ? `${category} · ${subcategory}` : category || "Pilih kategori"}
                </span>
              </span>
              <ChevronRight className="h-4 w-4 shrink-0 text-slate-400" />
            </button>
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
