import React, { useEffect, useState } from "react";
import { ArrowLeftRight, Camera, ChevronRight, Loader2, Sparkles, X, Zap } from "lucide-react";
import { notifyFeedback } from "../lib/feedback";
import {
  CategoryDetail,
  fetchCategories,
  fetchCategoryDetails,
  fetchPreferences,
  fetchWallets,
  formatIDR,
  postTransactionIdempotent,
  WalletBalance,
} from "../lib/api";
import { CategoryPickerPage } from "./CategoryPickerPage";
import { CategoryIcon } from "./CategoryVisuals";
import { WalletPickerPage } from "./WalletPickerPage";
import { WalletIcon } from "./WalletVisuals";
import {
  getLastTransferTarget,
  getLastWallet,
  setLastTransferTarget,
  setLastWallet,
} from "../lib/useFormDraft";

const QUICK_AMOUNTS = [
  { label: "15rb", value: 15000 },
  { label: "25rb", value: 25000 },
  { label: "50rb", value: 50000 },
  { label: "100rb", value: 100000 },
] as const;

function formatNowDisplay(): string {
  const d = new Date();
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  const h = d.getHours() % 12 || 12;
  const min = String(d.getMinutes()).padStart(2, "0");
  const ampm = d.getHours() < 12 ? "AM" : "PM";
  return `${mm}/${dd}/${d.getFullYear()}, ${h}:${min} ${ampm}`;
}

export function parseQuickText(
  raw: string,
  wallets: string[]
): { memo: string; amount: number | null; wallet: string | null } {
  const text = (raw || "").trim();
  if (!text) return { memo: "", amount: null, wallet: null };

  let working = text;
  let amount: number | null = null;
  let wallet: string | null = null;

  // Match patterns like "24rb", "24.5rb", "24k", "1.5jt", "25000"
  const amtMatch = working.match(/(\d+(?:[.,]\d+)?)\s*(jt|juta|rb|ribu|k)?\b/i);
  if (amtMatch) {
    const num = parseFloat(amtMatch[1].replace(",", "."));
    const unit = (amtMatch[2] || "").toLowerCase();
    if (unit === "jt" || unit === "juta") {
      amount = Math.round(num * 1_000_000);
    } else if (unit === "rb" || unit === "ribu" || unit === "k") {
      amount = Math.round(num * 1_000);
    } else if (num >= 100) {
      amount = Math.round(num);
    }
    if (amount !== null) {
      working = working.replace(amtMatch[0], " ");
    }
  }

  // Match known wallet name case-insensitively
  const lowerWallets = [...wallets].sort((a, b) => b.length - a.length);
  for (const w of lowerWallets) {
    const esc = w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const rx = new RegExp(`\\b${esc}\\b`, "i");
    if (rx.test(working)) {
      wallet = w;
      working = working.replace(rx, " ");
      break;
    }
  }

  const memo = working.replace(/\s+/g, " ").trim();
  return { memo, amount, wallet };
}

interface QuickEntrySheetProps {
  open: boolean;
  onClose: () => void;
  onSuccess: (msg: string) => void;
  onOpenCamera: () => void;
  defaultDate?: string;
  accountId?: number | null;
}

export const QuickEntrySheet: React.FC<QuickEntrySheetProps> = ({
  open,
  onClose,
  onSuccess,
  onOpenCamera,
  defaultDate,
  accountId,
}) => {
  const [walletItems, setWalletItems] = useState<WalletBalance[]>([]);
  const [catDetails, setCatDetails] = useState<CategoryDetail[]>([]);
  const [categories, setCategories] = useState<string[]>(["Makan", "Transportasi", "Belanja", "Others"]);
  const [pickerView, setPickerView] = useState<null | "wallet-src" | "wallet-dst" | "category">(null);
  const [txType, setTxType] = useState<"Expense" | "Income" | "Transfer">("Expense");
  const [naturalText, setNaturalText] = useState("");
  const [amount, setAmount] = useState("25000");
  const [memo, setMemo] = useState("");
  const [category, setCategory] = useState("");
  const [subcategory, setSubcategory] = useState("");
  const [srcWallet, setSrcWallet] = useState(() => getLastWallet("BCA"));
  const [dstWallet, setDstWallet] = useState(() => getLastTransferTarget("SeaBank"));
  const [feeEnabled, setFeeEnabled] = useState(false);
  const [feeAmount, setFeeAmount] = useState("2500");
  const [zeroMode, setZeroMode] = useState<"none" | "000">("none");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const wallets = walletItems.length > 0 ? walletItems.map((w) => w.name) : ["BCA", "SeaBank", "GoPay", "Cash"];

  useEffect(() => {
    if (!open) return;
    setErr(null);
    setPickerView(null);
    fetchWallets(true, false, accountId)
      .then((ws) => {
        if (ws.length > 0) setWalletItems(ws);
      })
      .catch(() => {});
    fetchCategoryDetails("Semua")
      .then((cds) => setCatDetails(cds.details || []))
      .catch(() => {});
    fetchCategories(false)
      .then((cs) => {
        if (cs.length > 0) setCategories(cs);
      })
      .catch(() => {});
    fetchPreferences()
      .then((p) => setZeroMode(p.keyboard_zero_mode || "none"))
      .catch(() => {});
  }, [open, accountId]);

  if (!open) return null;

  const mergedCategories: CategoryDetail[] = (() => {
    const byName = new Map<string, CategoryDetail>();
    for (const c of catDetails) byName.set(c.name, c);
    for (const name of categories) {
      if (!byName.has(name)) {
        byName.set(name, {
          name,
          color: "#0F766E",
          icon: "tag",
          type: name === "Savings Interest" ? "INCOME" : "EXPENSE",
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
  })();

  const srcWalletObj = walletItems.find((w) => w.name === srcWallet);
  const dstWalletObj = walletItems.find((w) => w.name === dstWallet);
  const selectedCatObj = mergedCategories.find((c) => c.name === category);

  const handleApplyNatural = () => {
    const parsed = parseQuickText(naturalText, wallets);
    if (parsed.amount !== null) setAmount(String(parsed.amount));
    if (parsed.memo) setMemo(parsed.memo);
    if (parsed.wallet) {
      setSrcWallet(parsed.wallet);
      setLastWallet(parsed.wallet);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr(null);
    const amt = parseFloat(amount);
    if (!amt || amt <= 0) {
      setErr("Nominal harus lebih dari 0.");
      return;
    }
    if (txType === "Transfer" && srcWallet === dstWallet) {
      setErr("Dompet sumber dan tujuan tidak boleh sama.");
      return;
    }

    setBusy(true);
    try {
      const walletRaw = txType === "Transfer" ? `${srcWallet} -> ${dstWallet}` : srcWallet;
      const feeVal = txType === "Transfer" && feeEnabled ? Math.max(0, parseFloat(feeAmount) || 0) : 0;
      const res = await postTransactionIdempotent(
        {
          timestamp: defaultDate || formatNowDisplay(),
          type: txType,
          category: txType === "Transfer" ? "Transfer" : category,
          subcategory: txType === "Transfer" ? "" : subcategory,
          amount: amt,
          currency: "IDR",
          memo: memo.trim(),
          wallet_raw: walletRaw,
          fee_amount: feeVal,
          fee_category: "Admin Bank BCA",
        },
        `${txType}: ${memo.trim() || formatIDR(amt)}`
      );
      setLastWallet(srcWallet);
      if (txType === "Transfer") setLastTransferTarget(dstWallet);
      setNaturalText("");
      setMemo("");
      setCategory("");
      setSubcategory("");
      setFeeEnabled(false);
      const doneMsg = res.queued
        ? "Offline: transaksi masuk Offline Queue & akan sync otomatis."
        : `Tersimpan! ${txType} ${formatIDR(amt)} (${walletRaw})`;
      notifyFeedback(res.queued ? "info" : "success", doneMsg);
      onSuccess(doneMsg);
      onClose();
    } catch (error) {
      const msg = error instanceof Error ? error.message : "Gagal menyimpan.";
      setErr(msg);
      notifyFeedback("error", msg);
    } finally {
      setBusy(false);
    }
  };

  if (pickerView === "wallet-src" || pickerView === "wallet-dst") {
    const selectedName = pickerView === "wallet-src" ? srcWallet : dstWallet;
    return (
      <div
        className="fixed inset-0 z-50 flex items-end justify-center bg-black/45 p-0 sm:items-center sm:p-4"
        onClick={onClose}
      >
        <div
          onClick={(e) => e.stopPropagation()}
          className="max-h-[85vh] w-full max-w-md overflow-y-auto rounded-t-2xl border border-slate-200 bg-slate-50 p-3 pb-6 shadow-2xl sm:rounded-2xl"
        >
          <WalletPickerPage
            title={pickerView === "wallet-dst" ? "Pilih Dompet Tujuan" : "Select wallet"}
            wallets={walletItems}
            selectedWallet={selectedName}
            onSelect={(name) => {
              if (pickerView === "wallet-src") {
                setSrcWallet(name);
                setLastWallet(name);
              } else {
                setDstWallet(name);
                setLastTransferTarget(name);
              }
              setPickerView(null);
            }}
            onBack={() => setPickerView(null)}
          />
        </div>
      </div>
    );
  }

  if (pickerView === "category") {
    return (
      <div
        className="fixed inset-0 z-50 flex items-end justify-center bg-black/45 p-0 sm:items-center sm:p-4"
        onClick={onClose}
      >
        <div
          onClick={(e) => e.stopPropagation()}
          className="max-h-[85vh] w-full max-w-md overflow-y-auto rounded-t-2xl border border-slate-200 bg-slate-50 p-3 pb-6 shadow-2xl sm:rounded-2xl"
        >
          <CategoryPickerPage
            title="Select Category"
            categories={mergedCategories}
            selectedCategory={category}
            selectedSubcategory={subcategory}
            initialTab={txType === "Income" ? "INCOME" : "EXPENSE"}
            allowSubcategories
            onSelect={(catName, subName) => {
              setCategory(catName);
              setSubcategory(subName);
              setPickerView(null);
            }}
            onBack={() => setPickerView(null)}
          />
        </div>
      </div>
    );
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/45 p-0 sm:items-center sm:p-4"
      onClick={onClose}
    >
      <form
        onSubmit={handleSubmit}
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-md space-y-3 rounded-t-2xl border border-slate-200 bg-white p-4 pb-6 shadow-2xl sm:rounded-2xl"
      >
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2 text-teal-800">
            <Zap className="h-5 w-5" />
            <h3 className="text-base font-bold text-slate-900">Quick-Entry 1 Tangan</h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1 text-slate-500 hover:bg-slate-100"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Natural Text Quick Parser */}
        <div className="flex gap-1.5">
          <input
            value={naturalText}
            onChange={(e) => setNaturalText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                handleApplyNatural();
              }
            }}
            placeholder='Cepat: "kopi 24rb gopay"'
            className="flex-1 rounded-lg border border-slate-300 px-3 py-2 text-xs"
          />
          <button
            type="button"
            onClick={handleApplyNatural}
            className="inline-flex items-center gap-1 rounded-lg bg-slate-900 px-3 py-2 text-xs font-semibold text-white hover:bg-slate-800"
          >
            <Sparkles className="h-3.5 w-3.5" />
            Parse
          </button>
        </div>

        {/* Type Chips */}
        <div className="grid grid-cols-3 gap-1.5">
          {(["Expense", "Income", "Transfer"] as const).map((t) => (
            <button
              key={t}
              type="button"
              onClick={() => setTxType(t)}
              className={`rounded-lg border py-1.5 text-xs font-bold transition ${
                txType === t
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

        {/* Quick Amount Chips */}
        <div className="space-y-1.5">
          <div className="flex flex-wrap gap-1.5">
            {QUICK_AMOUNTS.map((qa) => (
              <button
                key={qa.label}
                type="button"
                onClick={() => setAmount(String(qa.value))}
                className={`rounded-full border px-3 py-1 text-xs font-bold ${
                  amount === String(qa.value)
                    ? "border-teal-700 bg-teal-700 text-white"
                    : "border-slate-300 bg-slate-50 text-slate-700 hover:bg-slate-100"
                }`}
              >
                {qa.label}
              </button>
            ))}
          </div>
          <div className="flex gap-1.5">
            <input
              type="number"
              min="1"
              step="any"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              placeholder="Nominal (IDR)"
              className="flex-1 rounded-lg border border-slate-300 px-3 py-2 text-sm font-bold"
              required
            />
            {zeroMode === "000" && (
              <button
                type="button"
                onClick={() => setAmount((prev) => `${prev || "1"}000`)}
                className="rounded-lg border border-teal-300 bg-teal-50 px-3 py-2 text-xs font-extrabold text-teal-800 hover:bg-teal-100"
              >
                +000
              </button>
            )}
          </div>
        </div>

        {/* Wallets & Category */}
        <div className="grid grid-cols-2 gap-2">
          <div>
            <label className="mb-0.5 block text-[11px] font-semibold text-slate-600">
              {txType === "Transfer" ? "Dari Dompet" : "Dompet"}
            </label>
            <button
              type="button"
              onClick={() => setPickerView("wallet-src")}
              className="flex w-full items-center justify-between gap-1.5 rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-left text-xs transition hover:bg-slate-50"
            >
              <span className="flex min-w-0 items-center gap-1.5">
                <span
                  className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-white"
                  style={{ backgroundColor: srcWalletObj?.color || "#0F766E" }}
                >
                  <WalletIcon icon={srcWalletObj?.icon || "wallet"} className="h-3 w-3" />
                </span>
                <span className="truncate font-semibold text-slate-900">{srcWallet}</span>
              </span>
              <ChevronRight className="h-3.5 w-3.5 shrink-0 text-slate-400" />
            </button>
          </div>
          {txType === "Transfer" ? (
            <div>
              <div className="mb-0.5 flex items-center justify-between">
                <label className="text-[11px] font-semibold text-slate-600">Ke Dompet</label>
                <button
                  type="button"
                  onClick={() => {
                    const tmp = srcWallet;
                    setSrcWallet(dstWallet);
                    setDstWallet(tmp);
                  }}
                  className="inline-flex items-center gap-0.5 text-[10px] font-semibold text-teal-700"
                >
                  <ArrowLeftRight className="h-3 w-3" /> Tukar
                </button>
              </div>
              <button
                type="button"
                onClick={() => setPickerView("wallet-dst")}
                className="flex w-full items-center justify-between gap-1.5 rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-left text-xs transition hover:bg-slate-50"
              >
                <span className="flex min-w-0 items-center gap-1.5">
                  <span
                    className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-white"
                    style={{ backgroundColor: dstWalletObj?.color || "#0F766E" }}
                  >
                    <WalletIcon icon={dstWalletObj?.icon || "wallet"} className="h-3 w-3" />
                  </span>
                  <span className="truncate font-semibold text-slate-900">{dstWallet}</span>
                </span>
                <ChevronRight className="h-3.5 w-3.5 shrink-0 text-slate-400" />
              </button>
            </div>
          ) : (
            <div>
              <div className="mb-0.5 flex items-center justify-between">
                <label className="text-[11px] font-semibold text-slate-600">
                  Kategori
                </label>
                {category && (
                  <button
                    type="button"
                    onClick={() => {
                      setCategory("");
                      setSubcategory("");
                    }}
                    className="text-[10px] font-semibold text-teal-700 hover:underline"
                  >
                    Auto
                  </button>
                )}
              </div>
              <button
                type="button"
                onClick={() => setPickerView("category")}
                className="flex w-full items-center justify-between gap-1.5 rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-left text-xs transition hover:bg-slate-50"
              >
                <span className="flex min-w-0 items-center gap-1.5">
                  {category ? (
                    <>
                      <span
                        className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-white"
                        style={{ backgroundColor: selectedCatObj?.color || "#0F766E" }}
                      >
                        <CategoryIcon icon={selectedCatObj?.icon || "tag"} className="h-3 w-3" />
                      </span>
                      <span className="truncate font-semibold text-slate-900">
                        {subcategory ? `${category} › ${subcategory}` : category}
                      </span>
                    </>
                  ) : (
                    <span className="truncate font-medium text-slate-500">Auto-Rule Memo</span>
                  )}
                </span>
                <ChevronRight className="h-3.5 w-3.5 shrink-0 text-slate-400" />
              </button>
            </div>
          )}
        </div>

        {/* Transfer Fee toggle & input */}
        {txType === "Transfer" && (
          <div className="space-y-1.5 rounded-lg border border-slate-200 bg-slate-50 p-2.5">
            <label className="flex items-center justify-between text-xs font-semibold text-slate-700">
              <span>Biaya Admin / Transfer Fee</span>
              <input
                type="checkbox"
                checked={feeEnabled}
                onChange={(e) => setFeeEnabled(e.target.checked)}
                className="h-4 w-4 rounded border-slate-300 text-teal-700"
              />
            </label>
            {feeEnabled && (
              <input
                type="number"
                min="0"
                step="any"
                value={feeAmount}
                onChange={(e) => setFeeAmount(e.target.value)}
                placeholder="Nominal fee (misal: 2500)"
                className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs font-semibold"
              />
            )}
          </div>
        )}

        <div className="flex gap-1.5">
          <input
            value={memo}
            onChange={(e) => setMemo(e.target.value)}
            placeholder="Memo singkat (opsional)"
            className="flex-1 rounded-lg border border-slate-300 px-3 py-2 text-xs"
          />
          <button
            type="button"
            title="Foto Struk"
            onClick={() => {
              onClose();
              onOpenCamera();
            }}
            className="inline-flex items-center justify-center rounded-lg border border-slate-300 bg-slate-50 px-2.5 text-slate-700 hover:bg-slate-100"
          >
            <Camera className="h-4 w-4" />
          </button>
        </div>

        {err && (
          <div className="rounded-lg border border-red-300 bg-red-50 px-3 py-1.5 text-xs font-semibold text-red-800">
            {err}
          </div>
        )}

        <div className="flex gap-2 pt-1">
          <button
            type="button"
            onClick={() => {
              onClose();
              onOpenCamera();
            }}
            className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-teal-300 bg-teal-50 px-3 py-2.5 text-xs font-semibold text-teal-800"
          >
            <Camera className="h-4 w-4" />
            Struk
          </button>
          <button
            type="submit"
            disabled={busy}
            className="inline-flex flex-1 items-center justify-center gap-2 rounded-lg bg-teal-700 py-2.5 text-sm font-bold text-white hover:bg-teal-800 disabled:opacity-60"
          >
            {busy && <Loader2 className="h-4 w-4 animate-spin" />}
            <span>{busy ? "Menyimpan..." : "Simpan Cepat"}</span>
          </button>
        </div>
      </form>
    </div>
  );
};
