import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowLeftRight,
  BellRing,
  ChevronRight,
  Plus,
  Search,
  Trash2,
} from "lucide-react";
import { CategoryIcon } from "../components/CategoryVisuals";
import {
  apiFetch,
  createCategory,
  createWallet,
  DashboardPayload,
  formatIDR,
  postTransactionIdempotent,
  Preferences,
  TransactionRow,
} from "../lib/api";
import { useReviewMode } from "../lib/reviewMode";
import {
  getLastTransferTarget,
  getLastWallet,
  setLastTransferTarget,
  setLastWallet,
  useFormDraft,
} from "../lib/useFormDraft";

const PERIOD_CHIPS = ["Bulan Ini", "Bulan Lalu", "30 Hari Terakhir", "Semua"];

const STATUS_BADGE: Record<string, string> = {
  OVERDUE: "bg-red-100 text-red-800 border-red-300",
  "DUE TODAY": "bg-amber-100 text-amber-900 border-amber-300",
  UPCOMING: "bg-teal-100 text-teal-900 border-teal-300",
  SCHEDULED: "bg-slate-100 text-slate-700 border-slate-300",
};

interface Props {
  onNavigate: (tab: string) => void;
  accountId?: number | null;
  preferences?: Preferences;
  pendingCount?: number;
}

function formatDayHeader(dayKey: string, locale: string): {
  dayNum: string;
  weekday: string;
  monthYear: string;
} {
  const dt = new Date(`${dayKey}T00:00:00`);
  if (Number.isNaN(dt.getTime())) {
    return { dayNum: dayKey, weekday: "", monthYear: "" };
  }
  return {
    dayNum: String(dt.getDate()).padStart(2, "0"),
    weekday: dt.toLocaleDateString(locale, { weekday: "long" }),
    monthYear: dt.toLocaleDateString(locale, { month: "short", year: "numeric" }),
  };
}

function formatNowDisplay(): string {
  const d = new Date();
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  const h = d.getHours() % 12 || 12;
  const min = String(d.getMinutes()).padStart(2, "0");
  const ampm = d.getHours() < 12 ? "AM" : "PM";
  return `${mm}/${dd}/${d.getFullYear()}, ${h}:${min} ${ampm}`;
}

export const Dashboard: React.FC<Props> = ({
  onNavigate,
  accountId,
  preferences,
  pendingCount = 0,
}) => {
  const [reviewMode] = useReviewMode();
  const [period, setPeriod] = useState<string>("Semua");
  const [wallet, setWallet] = useState<string>("Semua");
  const [data, setData] = useState<DashboardPayload | null>(null);
  const [transactions, setTransactions] = useState<TransactionRow[]>([]);
  const [searchMemo, setSearchMemo] = useState("");
  const [filterType, setFilterType] = useState("Semua");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busyMsg, setBusyMsg] = useState<string | null>(null);
  const txSectionRef = useRef<HTMLDivElement | null>(null);

  // Manual quick entry with scoped localStorage draft persistence & last-used wallet memory
  const [showAdd, setShowAdd] = useState(false);

  useEffect(() => {
    if (reviewMode) setShowAdd(true);
  }, [reviewMode]);
  const {
    draft: txDraft,
    setField: setTxField,
    patchDraft: patchTxDraft,
    isDirty: txIsDirty,
    hasSavedDraft: txHasDraft,
    clearDraft: clearTxDraft,
    confirmAndDiscard: confirmDiscardTx,
  } = useFormDraft(
    "lokafin_draft_dashboard_manual",
    {
      date: formatNowDisplay(),
      type: "Expense" as "Expense" | "Income" | "Transfer",
      amount: "25000",
      srcWallet: getLastWallet("BCA"),
      dstWallet: getLastTransferTarget("SeaBank"),
      category: "",
      memo: "",
    },
    ["type", "amount", "category", "memo"]
  );
  const newDate = txDraft.date;
  const newType = txDraft.type;
  const newAmount = txDraft.amount;
  const newSrcWallet = txDraft.srcWallet;
  const newDstWallet = txDraft.dstWallet;
  const newCategory = txDraft.category;
  const newMemo = txDraft.memo;

  const [showQuickCat, setShowQuickCat] = useState(false);
  const [quickCatName, setQuickCatName] = useState("");
  const [showQuickWallet, setShowQuickWallet] = useState(false);
  const [quickWalletName, setQuickWalletName] = useState("");

  const loadAll = async () => {
    setLoading(true);
    setError(null);
    try {
      const dashParams = new URLSearchParams({ period, wallet });
      if (accountId !== undefined && accountId !== null) {
        dashParams.set("account_id", String(accountId));
      }
      const dash = await apiFetch<DashboardPayload>(
        `/api/dashboard?${dashParams.toString()}`
      );
      setData(dash);

      const params = new URLSearchParams();
      if (wallet !== "Semua") params.set("wallet", wallet);
      if (filterType !== "Semua") params.set("tx_type", filterType);
      if (searchMemo.trim()) params.set("search_memo", searchMemo.trim());
      if (accountId !== undefined && accountId !== null) {
        params.set("account_id", String(accountId));
      }
      const txRes = await apiFetch<{ items: TransactionRow[] }>(
        `/api/transactions?${params.toString()}`
      );
      setTransactions(txRes.items);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Gagal memuat dashboard.");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    setWallet("Semua");
  }, [accountId]);

  useEffect(() => {
    loadAll();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [period, wallet, filterType, accountId]);

  const handlePayBillNow = async (billId: number) => {
    setBusyMsg("Mencatat pembayaran tagihan...");
    try {
      await apiFetch(`/api/bills/${billId}/pay`, { method: "POST", body: "{}" });
      await loadAll();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Gagal mencatat tagihan.");
    } finally {
      setBusyMsg(null);
    }
  };

  const handleCreateTx = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    const amt = parseFloat(newAmount);
    if (!amt || amt <= 0) {
      setError("Nominal harus lebih dari 0.");
      return;
    }
    if (newType === "Transfer" && newSrcWallet === newDstWallet) {
      setError("Dompet sumber dan dompet tujuan tidak boleh sama untuk Transfer.");
      return;
    }
    const walletRaw =
      newType === "Transfer" ? `${newSrcWallet} -> ${newDstWallet}` : newSrcWallet;
    const resolvedCategory =
      newType === "Transfer"
        ? "Transfer"
        : newCategory === "__UNLISTED__"
        ? "Others"
        : newCategory;
    try {
      const res = await postTransactionIdempotent(
        {
          timestamp: newDate,
          type: newType,
          category: resolvedCategory,
          amount: amt,
          currency: "IDR",
          memo: newMemo,
          wallet_raw: walletRaw,
        },
        `${newType}: ${newMemo || resolvedCategory || walletRaw}`
      );
      setLastWallet(newSrcWallet);
      if (newType === "Transfer") {
        setLastTransferTarget(newDstWallet);
      }
      clearTxDraft({
        date: formatNowDisplay(),
        type: "Expense",
        amount: "25000",
        srcWallet: newSrcWallet,
        dstWallet: newDstWallet,
        category: "",
        memo: "",
      });
      setShowAdd(false);
      if (res.queued) {
        setBusyMsg("Sedang offline: transaksi masuk ke Offline Queue & akan dikirim otomatis saat terhubung.");
        setTimeout(() => setBusyMsg(null), 4000);
      } else {
        await loadAll();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Gagal menambah transaksi.");
    }
  };

  const handleQuickAddCategory = async () => {
    if (!quickCatName.trim()) return;
    try {
      const res = await createCategory(quickCatName.trim());
      setQuickCatName("");
      setShowQuickCat(false);
      await loadAll();
      setTxField("category", res.category);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Gagal menambah kategori.");
    }
  };

  const handleQuickAddWallet = async () => {
    const clean = quickWalletName.trim();
    if (!clean) return;
    try {
      await createWallet(clean, 0, undefined, undefined, { account_id: accountId || 1 });
      setQuickWalletName("");
      setShowQuickWallet(false);
      await loadAll();
      setTxField("srcWallet", clean);
      setLastWallet(clean);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Gagal menambah dompet.");
    }
  };

  const handleDeleteTx = async (id: number) => {
    try {
      await apiFetch(`/api/transactions/${id}`, { method: "DELETE" });
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Gagal menghapus transaksi.");
    }
  };

  const displayedTransactions = useMemo(
    () => (wallet === "Semua" ? transactions.slice(0, 150) : transactions),
    [transactions, wallet]
  );

  const groupedByDay = useMemo(() => {
    const groups: { dayKey: string; items: TransactionRow[]; net: number }[] = [];
    const indexByDay = new Map<string, number>();

    for (const t of displayedTransactions) {
      const dayKey = String(t.timestamp).slice(0, 10);
      let idx = indexByDay.get(dayKey);
      if (idx === undefined) {
        idx = groups.length;
        indexByDay.set(dayKey, idx);
        groups.push({ dayKey, items: [], net: 0 });
      }
      groups[idx].items.push(t);
      if (wallet !== "Semua" && t.wallet_effect !== undefined) {
        groups[idx].net += t.wallet_effect;
      } else if (t.type === "Income") {
        groups[idx].net += Math.abs(t.amount);
      } else if (t.type === "Expense") {
        groups[idx].net -= Math.abs(t.amount);
      }
    }
    return groups;
  }, [displayedTransactions, wallet]);

  const incomeColor = preferences?.income_color || "#059669";
  const expenseColor = preferences?.expense_color || "#DC2626";
  const dateLocale = preferences?.language === "en" ? "en-US" : "id-ID";

  if (loading && !data) {
    return (
      <div className="rounded-xl border border-slate-200 bg-white p-8 text-center text-slate-600">
        Memuat...
      </div>
    );
  }

  const walletNames = ["Semua", ...(data?.wallet_balances.map((w) => w.name) || [])];
  const selectedWalletBal =
    wallet === "Semua"
      ? data?.total_combined_balance ?? 0
      : data?.wallet_balances.find((w) => w.name === wallet)?.balance ?? 0;

  return (
    <div className="space-y-6">
      {error && (
        <div className="rounded-lg border border-red-300 bg-red-50 px-4 py-3 text-sm font-medium text-red-800">
          {error}
        </div>
      )}
      {busyMsg && (
        <div className="rounded-lg border border-teal-300 bg-teal-50 px-4 py-2 text-sm font-medium text-teal-800">
          {busyMsg}
        </div>
      )}

      {/* Onboarding banner if empty */}
      {data && data.total_transactions_db === 0 && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-teal-200 bg-teal-50/70 p-4">
          <div>
            <h2 className="text-sm font-bold text-slate-900">
              Belum ada transaksi
            </h2>
            <p className="text-xs text-slate-600">
              Impor CSV, PDF mutasi, atau foto struk untuk mulai.
            </p>
          </div>
          <button
            onClick={() => onNavigate("import")}
            className="rounded-lg bg-teal-700 px-3.5 py-2 text-xs font-semibold text-white hover:bg-teal-800"
          >
            Impor Data
          </button>
        </div>
      )}

      {/* One-Tap Quick-Action Filter Chips */}
      <div className="space-y-3 rounded-xl border border-slate-200 bg-white p-3.5 shadow-sm">
        <div className="space-y-2">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
              Periode
            </span>
            <button
              onClick={() => {
                if (showAdd) {
                  confirmDiscardTx(() => setShowAdd(false));
                } else {
                  setShowAdd(true);
                }
              }}
              className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg bg-slate-900 px-3.5 py-2 text-xs font-semibold text-white hover:bg-slate-800"
            >
              <Plus className="h-4 w-4" />
              {txHasDraft && !showAdd ? "Lanjutkan Draf" : "Catat Manual"}
            </button>
          </div>
          <div className="grid grid-cols-2 gap-1.5 sm:flex sm:flex-wrap">
            {PERIOD_CHIPS.map((p) => (
              <button
                key={p}
                onClick={() => setPeriod(p)}
                className={`inline-flex items-center justify-center rounded-lg border px-3 py-1.5 text-center text-xs font-semibold transition sm:rounded-full ${
                  period === p
                    ? "border-teal-700 bg-teal-700 text-white"
                    : "border-slate-300 bg-white text-slate-700 hover:bg-slate-100"
                }`}
              >
                {p}
              </button>
            ))}
          </div>
        </div>

        <div className="space-y-1.5 border-t border-slate-100 pt-2.5">
          <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
            Dompet
          </div>
          <div className="flex flex-wrap gap-1.5">
            {walletNames.map((w) => (
              <button
                key={w}
                onClick={() => setWallet(w)}
                className={`whitespace-nowrap rounded-full border px-3 py-1 text-xs font-semibold transition ${
                  wallet === w
                    ? "border-slate-900 bg-slate-900 text-white"
                    : "border-slate-300 bg-slate-50 text-slate-700 hover:bg-slate-100"
                }`}
              >
                {w}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Manual Transaction Modal/Inline Card */}
      {showAdd && (
        <form
          onSubmit={handleCreateTx}
          className="grid grid-cols-1 gap-3 rounded-xl border border-slate-300 bg-white p-4 shadow-sm sm:grid-cols-3"
        >
          <div className="flex flex-wrap items-center justify-between gap-2 sm:col-span-3">
            <div className="flex flex-wrap items-center gap-1.5">
              {(["Expense", "Income", "Transfer"] as const).map((t) => (
                <button
                  key={t}
                  type="button"
                  onClick={() => setTxField("type", t)}
                  className={`rounded-full border px-3 py-1 text-xs font-semibold transition ${
                    newType === t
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
            {txIsDirty && (
              <span className="rounded-full bg-amber-100 px-2.5 py-0.5 text-[11px] font-semibold text-amber-900">
                Draf tersimpan otomatis
              </span>
            )}
          </div>
          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-700">
              Tanggal (MM/DD/YYYY, H:MM AM/PM)
            </label>
            <input
              value={newDate}
              onChange={(e) => setTxField("date", e.target.value)}
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              required
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-700">Tipe</label>
            <select
              value={newType}
              onChange={(e) =>
                setTxField("type", e.target.value as "Expense" | "Income" | "Transfer")
              }
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            >
              <option value="Expense">Expense</option>
              <option value="Income">Income</option>
              <option value="Transfer">Transfer</option>
            </select>
          </div>
          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-700">
              Nominal (IDR)
            </label>
            <input
              type="number"
              min="1"
              step="any"
              value={newAmount}
              onChange={(e) => setTxField("amount", e.target.value)}
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              required
            />
          </div>
          <div>
            <div className="mb-1 flex items-center justify-between">
              <label className="text-xs font-semibold text-slate-700">
                {newType === "Transfer" ? "Dompet Sumber" : "Dompet"}
              </label>
              <button
                type="button"
                onClick={() => setShowQuickWallet((v) => !v)}
                className="text-[11px] font-semibold text-teal-700 hover:underline"
              >
                {showQuickWallet ? "Tutup" : "+ Dompet Baru"}
              </button>
            </div>
            {showQuickWallet && (
              <div className="mb-2 flex gap-1">
                <input
                  value={quickWalletName}
                  onChange={(e) => setQuickWalletName(e.target.value)}
                  placeholder="Nama dompet baru..."
                  className="w-full rounded-lg border border-slate-300 px-2 py-1 text-xs"
                />
                <button
                  type="button"
                  onClick={handleQuickAddWallet}
                  className="whitespace-nowrap rounded-lg bg-slate-900 px-2.5 py-1 text-xs font-semibold text-white"
                >
                  Simpan
                </button>
              </div>
            )}
            <select
              value={newSrcWallet}
              onChange={(e) => {
                setTxField("srcWallet", e.target.value);
                setLastWallet(e.target.value);
              }}
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            >
              {(data?.wallet_balances.length
                ? data.wallet_balances.map((w) => w.name)
                : ["BCA", "SeaBank", "GoPay", "Cash"]
              ).map((name) => (
                <option key={name} value={name}>
                  {name}
                </option>
              ))}
            </select>
          </div>
          {newType === "Transfer" ? (
            <div>
              <div className="mb-1 flex items-center justify-between">
                <label className="text-xs font-semibold text-slate-700">
                  Dompet Tujuan
                </label>
                <button
                  type="button"
                  onClick={() =>
                    patchTxDraft({ srcWallet: newDstWallet, dstWallet: newSrcWallet })
                  }
                  className="inline-flex items-center gap-1 text-[11px] font-semibold text-teal-700 hover:underline"
                >
                  <ArrowLeftRight className="h-3 w-3" />
                  Tukar
                </button>
              </div>
              <select
                value={newDstWallet}
                onChange={(e) => {
                  setTxField("dstWallet", e.target.value);
                  setLastTransferTarget(e.target.value);
                }}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              >
                {(data?.wallet_balances.length
                  ? data.wallet_balances.map((w) => w.name)
                  : ["BCA", "SeaBank", "GoPay", "Cash"]
                ).map((name) => (
                  <option key={name} value={name}>
                    {name}
                  </option>
                ))}
              </select>
            </div>
          ) : (
            <div>
              <div className="mb-1 flex items-center justify-between">
                <label className="text-xs font-semibold text-slate-700">
                  Kategori
                </label>
                <button
                  type="button"
                  onClick={() => setShowQuickCat((v) => !v)}
                  className="text-[11px] font-semibold text-teal-700 hover:underline"
                >
                  {showQuickCat ? "Tutup" : "+ Kategori Baru"}
                </button>
              </div>
              {showQuickCat && (
                <div className="mb-2 flex gap-1">
                  <input
                    value={quickCatName}
                    onChange={(e) => setQuickCatName(e.target.value)}
                    placeholder="Nama kategori baru..."
                    className="w-full rounded-lg border border-slate-300 px-2 py-1 text-xs"
                  />
                  <button
                    type="button"
                    onClick={handleQuickAddCategory}
                    className="whitespace-nowrap rounded-lg bg-slate-900 px-2.5 py-1 text-xs font-semibold text-white"
                  >
                    Simpan
                  </button>
                </div>
              )}
              <select
                value={newCategory}
                onChange={(e) => setTxField("category", e.target.value)}
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
              >
                <option value="">
                  Otomatis dari Memo (Jika belum ada &rarr; Others)
                </option>
                {(data?.categories && data.categories.length > 0
                  ? data.categories
                  : ["Makan", "Transportasi", "Belanja", "Others"]
                ).map((cat) => (
                  <option key={cat} value={cat}>
                    {cat}
                  </option>
                ))}
                <option value="__UNLISTED__">
                  Belum ada di daftar (Otomatis &rarr; Others)
                </option>
              </select>
            </div>
          )}
          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-700">Memo</label>
            <input
              value={newMemo}
              onChange={(e) => setTxField("memo", e.target.value)}
              placeholder={
                newType === "Transfer"
                  ? "Contoh: Pindah saldo mingguan"
                  : "Contoh: Nasi goreng"
              }
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            />
          </div>
          <div className="flex flex-wrap items-center gap-2 sm:col-span-3">
            <button
              type="submit"
              className="rounded-lg bg-teal-700 px-4 py-2 text-sm font-semibold text-white hover:bg-teal-800"
            >
              Simpan Transaksi
            </button>
            <button
              type="button"
              onClick={() => confirmDiscardTx(() => setShowAdd(false))}
              className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50"
            >
              Batal
            </button>
            {newType === "Transfer" && (
              <span className="text-xs font-semibold text-sky-800">
                Format tersimpan: <code className="font-mono">{newSrcWallet} &rarr; {newDstWallet}</code>
              </span>
            )}
          </div>
        </form>
      )}

      {/* Streamlined Overview Card (Reference Layout) */}
      {data && (
        <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-base font-bold text-slate-900">Overview</h2>
              <p className="text-[11px] text-slate-500">
                {period} · {wallet === "Semua" ? "Semua Dompet" : wallet}
              </p>
            </div>
            <div className="text-right">
              <div className="text-[10px] font-semibold uppercase tracking-wide text-slate-500">
                {wallet === "Semua" ? "Total Saldo" : `Saldo ${wallet}`}
              </div>
              <div className="text-sm font-extrabold text-slate-900">
                {formatIDR(selectedWalletBal)}
              </div>
            </div>
          </div>

          <div className="space-y-2 text-sm">
            <div className="flex items-center justify-between">
              <span className="text-slate-600">Income</span>
              <span className="font-bold" style={{ color: incomeColor }}>
                {formatIDR(data.summary.total_income)}
              </span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-slate-600">Expense</span>
              <span className="font-bold" style={{ color: expenseColor }}>
                {data.summary.total_expense_abs > 0
                  ? formatIDR(-data.summary.total_expense_abs)
                  : "Rp 0"}
              </span>
            </div>
            <div className="flex items-center justify-between border-t border-slate-100 pt-2">
              <span className="font-semibold text-slate-900">Total</span>
              <span className="font-extrabold text-slate-900">
                {formatIDR(data.summary.net_cashflow)}
              </span>
            </div>
          </div>

          {pendingCount > 0 && (
            <button
              type="button"
              onClick={() => onNavigate("import")}
              className="mt-3 flex w-full items-center justify-between border-t border-slate-100 pt-2.5 text-xs font-semibold text-amber-800 hover:opacity-80"
            >
              <span>{pendingCount} pending transactions</span>
              <ChevronRight className="h-4 w-4 shrink-0" />
            </button>
          )}
        </div>
      )}

      {/* Actionable Upcoming & Due Bills (only shown when bills are due/upcoming) */}
      {data && data.upcoming_bills.length > 0 && (
        <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
          <div className="mb-3 flex items-center justify-between">
            <div className="flex items-center gap-2">
              <BellRing className="h-4 w-4 text-teal-700" />
              <h3 className="text-sm font-bold text-slate-900">
                Upcoming &amp; Due Bills
              </h3>
            </div>
            <button
              onClick={() => onNavigate("bills")}
              className="text-xs font-semibold text-teal-700 hover:underline"
            >
              Kelola Tagihan
            </button>
          </div>
          <div className="space-y-2">
            {data.upcoming_bills.map((bill) => (
              <div
                key={bill.id}
                className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 bg-slate-50 p-3"
              >
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-semibold text-slate-900">{bill.title}</span>
                    <span
                      className={`whitespace-nowrap rounded-full border px-2 py-0.5 text-[11px] font-bold ${
                        STATUS_BADGE[bill.due_status] || STATUS_BADGE.SCHEDULED
                      }`}
                    >
                      {bill.due_status}
                    </span>
                  </div>
                  <div className="text-xs text-slate-600">
                    {formatIDR(bill.amount)} · {bill.wallet} · Jatuh tempo {bill.next_due_date}
                  </div>
                </div>
                <button
                  onClick={() => handlePayBillNow(bill.id)}
                  className="whitespace-nowrap rounded-lg bg-teal-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-teal-800"
                >
                  Catat &amp; Bayar
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Transaction History — Grouped Per Day as Cards (Reference Layout) */}
      <div ref={txSectionRef} className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2.5 rounded-xl border border-slate-200 bg-white p-3.5 shadow-sm">
          <h3 className="text-sm font-bold text-slate-900">
            {wallet === "Semua"
              ? `Riwayat Transaksi (${transactions.length})`
              : `Transaksi ${wallet} (${transactions.length})`}
          </h3>
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search className="absolute left-2.5 top-2 h-4 w-4 text-slate-400" />
              <input
                value={searchMemo}
                onChange={(e) => setSearchMemo(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") loadAll();
                }}
                placeholder="Cari memo..."
                className="w-40 rounded-lg border border-slate-300 py-1.5 pl-8 pr-2.5 text-xs sm:w-48"
              />
            </div>
            <select
              value={filterType}
              onChange={(e) => setFilterType(e.target.value)}
              className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
            >
              <option value="Semua">Semua Tipe</option>
              <option value="Expense">Expense</option>
              <option value="Income">Income</option>
              <option value="Transfer">Transfer</option>
            </select>
            <button
              onClick={loadAll}
              className="rounded-lg border border-slate-300 bg-slate-50 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100"
            >
              Terapkan
            </button>
          </div>
        </div>

        {groupedByDay.length === 0 ? (
          <div className="rounded-xl border border-slate-200 bg-white py-10 text-center text-xs text-slate-500 shadow-sm">
            Tidak ada transaksi yang cocok.
          </div>
        ) : (
          <div className="space-y-3">
            {groupedByDay.map((group) => {
              const { dayNum, weekday, monthYear } = formatDayHeader(
                group.dayKey,
                dateLocale
              );
              return (
                <section
                  key={group.dayKey}
                  className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm"
                >
                  {/* Day Header */}
                  <div className="flex items-center justify-between border-b border-slate-100 px-4 py-3">
                    <div className="flex items-center gap-3">
                      <span className="text-2xl font-extrabold leading-none text-slate-900">
                        {dayNum}
                      </span>
                      <div className="leading-tight">
                        <div className="text-xs font-semibold text-slate-800">
                          {weekday}
                        </div>
                        <div className="text-[11px] text-slate-500">
                          {monthYear}
                        </div>
                      </div>
                    </div>
                    <div className="text-sm font-bold text-slate-900">
                      {formatIDR(group.net)}
                    </div>
                  </div>

                  {/* Transactions inside this Day Card */}
                  <div className="divide-y divide-slate-100">
                    {group.items.map((t) => {
                      const displayAmt =
                        wallet !== "Semua" && t.wallet_effect !== undefined
                          ? t.wallet_effect
                          : t.amount;
                      const isTransferAll =
                        t.type === "Transfer" && wallet === "Semua";
                      const catStyle = data?.category_styles?.[t.category];
                      const iconBg = isTransferAll
                        ? "#0284C7"
                        : catStyle?.color || "#0F766E";
                      const primaryBase = t.memo?.trim()
                        ? t.memo.trim()
                        : t.category;
                      const primaryTitle = t.subcategory
                        ? `${primaryBase} · ${t.subcategory}`
                        : primaryBase;
                      const showCatInSub =
                        Boolean(t.memo?.trim()) &&
                        t.memo.trim().toLowerCase() !==
                          t.category.toLowerCase() &&
                        t.type !== "Transfer";
                      const subtitle = showCatInSub
                        ? `${t.wallet_raw} · ${t.category}`
                        : t.wallet_raw;
                      const timePart = t.date_display.includes(",")
                        ? t.date_display.split(",").slice(1).join(",").trim()
                        : t.date_display;
                      const amtColor = isTransferAll
                        ? "#0284C7"
                        : displayAmt < 0
                        ? expenseColor
                        : incomeColor;
                      const amtText = isTransferAll
                        ? formatIDR(Math.abs(t.amount))
                        : formatIDR(displayAmt);

                      return (
                        <div
                          key={t.id}
                          className="flex items-center justify-between gap-3 px-4 py-3 transition hover:bg-slate-50"
                        >
                          <div className="flex min-w-0 flex-1 items-center gap-3">
                            <span
                              className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-white"
                              style={{ backgroundColor: iconBg }}
                            >
                              {t.type === "Transfer" ? (
                                <ArrowLeftRight className="h-4 w-4" />
                              ) : (
                                <CategoryIcon
                                  icon={catStyle?.icon || "tag"}
                                  className="h-4 w-4"
                                />
                              )}
                            </span>
                            <div className="min-w-0 flex-1">
                              <div className="truncate text-sm font-semibold text-slate-900">
                                {primaryTitle}
                              </div>
                              <div className="truncate text-xs text-slate-500">
                                {subtitle}
                              </div>
                            </div>
                          </div>

                          <div className="flex shrink-0 items-center gap-2">
                            <div className="text-right leading-tight">
                              <div
                                className="text-sm font-bold"
                                style={{ color: amtColor }}
                              >
                                {amtText}
                              </div>
                              <div className="mt-0.5 text-[11px] text-slate-400">
                                {timePart}
                              </div>
                            </div>
                            <button
                              type="button"
                              onClick={() => handleDeleteTx(t.id)}
                              title="Hapus transaksi"
                              className="rounded-lg p-1.5 text-slate-400 hover:bg-red-50 hover:text-red-700"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </section>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};
