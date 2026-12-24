import React, { useEffect, useRef, useState } from "react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import {
  ArrowDownRight,
  ArrowLeftRight,
  ArrowUpRight,
  BellRing,
  Palette,
  Plus,
  Search,
  Trash2,
  Wallet,
} from "lucide-react";
import { cardSurfaceStyle } from "../components/ColorPalette";
import { WalletIcon } from "../components/WalletVisuals";
import {
  apiFetch,
  createCategory,
  createWallet,
  DashboardPayload,
  formatIDR,
  postTransactionIdempotent,
  TransactionRow,
} from "../lib/api";
import { useReviewMode } from "../lib/reviewMode";
import { useTheme } from "../lib/theme";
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

export const Dashboard: React.FC<Props> = ({ onNavigate, accountId }) => {
  const { isDark } = useTheme();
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

      {/* 4 High-Contrast Non-Truncated KPI Cards */}
      {data && (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
            <div className="flex items-center justify-between text-xs font-semibold text-slate-600">
              <span>Total Pemasukan ({period})</span>
              <ArrowUpRight className="h-4 w-4 text-emerald-700" />
            </div>
            <div className="mt-2 text-2xl font-bold text-emerald-700">
              {formatIDR(data.summary.total_income)}
            </div>
            <div className="mt-1 text-xs text-slate-500">
              {data.summary.income_count} transaksi masuk
            </div>
          </div>

          <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
            <div className="flex items-center justify-between text-xs font-semibold text-slate-600">
              <span>Total Pengeluaran ({period})</span>
              <ArrowDownRight className="h-4 w-4 text-red-700" />
            </div>
            <div className="mt-2 text-2xl font-bold text-red-700">
              {formatIDR(data.summary.total_expense_abs)}
            </div>
            <div className="mt-1 text-xs text-slate-500">
              {data.summary.expense_count} transaksi keluar
            </div>
          </div>

          <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
            <div className="flex items-center justify-between text-xs font-semibold text-slate-600">
              <span>Net Cashflow (Non-Transfer)</span>
            </div>
            <div
              className={`mt-2 text-2xl font-bold ${
                data.summary.net_cashflow >= 0 ? "text-emerald-700" : "text-red-700"
              }`}
            >
              {formatIDR(data.summary.net_cashflow, true)}
            </div>
            <div className="mt-1 text-xs text-slate-500">
              Transfer: {formatIDR(data.summary.transfer_volume)} ({data.summary.transfer_count}x)
            </div>
          </div>

          <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
            <div className="flex items-center justify-between text-xs font-semibold text-slate-600">
              <span>
                {wallet === "Semua" ? "Total Saldo Gabungan" : `Saldo Dompet ${wallet}`}
              </span>
              <Wallet className="h-4 w-4 text-teal-700" />
            </div>
            <div className="mt-2 text-2xl font-bold text-slate-900">
              {formatIDR(selectedWalletBal)}
            </div>
            <div className="mt-1 text-xs text-slate-500">
              {data.wallet_balances.length} dompet aktif
            </div>
          </div>
        </div>
      )}

      {/* Charts Row */}
      {data && (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-5">
          <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm lg:col-span-3">
            <h3 className="mb-3 text-sm font-bold text-slate-900">
              Arus Kas Pemasukan vs Pengeluaran (Tanpa Distorsi Transfer)
            </h3>
            {data.time_series.length === 0 ? (
              <div className="py-16 text-center text-sm text-slate-500">
                Belum ada data pada filter ini.
              </div>
            ) : (
              <div className="h-72 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={data.time_series}>
                    <CartesianGrid
                      strokeDasharray="3 3"
                      stroke={isDark ? "#334155" : "#E2E8F0"}
                    />
                    <XAxis
                      dataKey="Periode"
                      tick={{ fontSize: 11, fill: isDark ? "#E2E8F0" : "#0F172A" }}
                    />
                    <YAxis
                      width={96}
                      tick={{ fontSize: 11, fill: isDark ? "#E2E8F0" : "#0F172A" }}
                      tickFormatter={(v) => formatIDR(Number(v))}
                    />
                    <Tooltip
                      formatter={(val: number) => formatIDR(val)}
                      contentStyle={{
                        backgroundColor: isDark ? "#111827" : "#FFFFFF",
                        borderColor: isDark ? "#334155" : "#CBD5E1",
                        color: isDark ? "#F8FAFC" : "#0F172A",
                      }}
                    />
                    <Legend />
                    <Bar dataKey="Pemasukan" fill="#059669" radius={[4, 4, 0, 0]} />
                    <Bar dataKey="Pengeluaran" fill="#DC2626" radius={[4, 4, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            )}
          </div>

          <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm lg:col-span-2">
            <h3 className="mb-3 text-sm font-bold text-slate-900">
              Pengeluaran Terbesar per Kategori
            </h3>
            {data.expense_by_category.length === 0 ? (
              <div className="py-16 text-center text-sm text-slate-500">
                Belum ada pengeluaran.
              </div>
            ) : (
              <div className="h-72 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart
                    data={data.expense_by_category.slice(0, 8)}
                    layout="vertical"
                    margin={{ left: 16, right: 24 }}
                  >
                    <CartesianGrid
                      strokeDasharray="3 3"
                      stroke={isDark ? "#334155" : "#E2E8F0"}
                    />
                    <XAxis
                      type="number"
                      tick={{ fontSize: 11, fill: isDark ? "#E2E8F0" : "#0F172A" }}
                      tickFormatter={(v) => formatIDR(Number(v))}
                    />
                    <YAxis
                      type="category"
                      dataKey="Kategori"
                      width={120}
                      tick={{ fontSize: 11, fill: isDark ? "#E2E8F0" : "#0F172A" }}
                    />
                    <Tooltip
                      formatter={(val: number) => formatIDR(val)}
                      contentStyle={{
                        backgroundColor: isDark ? "#111827" : "#FFFFFF",
                        borderColor: isDark ? "#334155" : "#CBD5E1",
                        color: isDark ? "#F8FAFC" : "#0F172A",
                      }}
                    />
                    <Bar dataKey="Total" radius={[0, 4, 4, 0]}>
                      {data.expense_by_category.slice(0, 8).map((entry, idx) => (
                        <Cell
                          key={entry.Kategori}
                          fill={idx === 0 ? "#0F766E" : "#0369A1"}
                        />
                      ))}
                    </Bar>
                  </BarChart>
                </ResponsiveContainer>
              </div>
            )}
          </div>
        </div>
      )}

      {/* v2 Panels: Upcoming Bills & Budgets + Debts Snapshot */}
      {data && (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
            <div className="mb-3 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <BellRing className="h-4 w-4 text-teal-700" />
                <h3 className="text-sm font-bold text-slate-900">
                  Upcoming & Due Bills
                </h3>
              </div>
              <button
                onClick={() => onNavigate("bills")}
                className="text-xs font-semibold text-teal-700 hover:underline"
              >
                Kelola Tagihan
              </button>
            </div>
            {data.upcoming_bills.length === 0 ? (
              <p className="text-sm text-slate-500">
                Tidak ada tagihan jatuh tempo dalam 3 hari ke depan.
              </p>
            ) : (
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
                      Catat & Bayar
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
            <div className="mb-3 flex items-center justify-between">
              <h3 className="text-sm font-bold text-slate-900">
                Ringkasan Anggaran ({data.month_key}) & Hutang/Piutang
              </h3>
              <button
                onClick={() => onNavigate("budgets")}
                className="text-xs font-semibold text-teal-700 hover:underline"
              >
                Detail Anggaran
              </button>
            </div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
                <div className="text-xs font-semibold text-slate-600">
                  Realisasi Anggaran Bulan Ini
                </div>
                <div className="mt-1 flex items-center gap-2">
                  <span className="text-lg font-bold text-slate-900">
                    {data.budget_status.overall_pct}%
                  </span>
                  <span
                    className={`whitespace-nowrap rounded-full border px-2 py-0.5 text-[11px] font-bold ${
                      data.budget_status.overall_status === "OVER BUDGET"
                        ? "border-red-300 bg-red-100 text-red-800"
                        : data.budget_status.overall_status === "NEAR LIMIT"
                        ? "border-amber-300 bg-amber-100 text-amber-900"
                        : "border-emerald-300 bg-emerald-100 text-emerald-800"
                    }`}
                  >
                    {data.budget_status.overall_status}
                  </span>
                </div>
                <div className="mt-1 text-xs text-slate-600">
                  {formatIDR(data.budget_status.total_spent)} /{" "}
                  {formatIDR(data.budget_status.total_effective_limit)}
                </div>
              </div>

              <div
                onClick={() => onNavigate("debts")}
                className="cursor-pointer rounded-lg border border-slate-200 bg-slate-50 p-3 hover:border-teal-400"
              >
                <div className="text-xs font-semibold text-slate-600">
                  Posisi Hutang vs Piutang
                </div>
                <div className="mt-1 text-xs text-red-700">
                  Sisa Hutang: <strong>{formatIDR(data.debts_summary.total_debt_owed_remaining)}</strong>
                </div>
                <div className="mt-0.5 text-xs text-emerald-700">
                  Sisa Piutang: <strong>{formatIDR(data.debts_summary.total_receivable_remaining)}</strong>
                </div>
                <div className="mt-1 text-[11px] text-slate-500">
                  {data.debts_summary.active_count} catatan aktif
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Wallet Balance Cards (Clickable + Custom Color & Icon) */}
      {data && (
        <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-bold text-slate-900">
                Saldo per Dompet (Klik untuk melihat semua transaksi)
              </h3>
            </div>
            <button
              onClick={() => onNavigate("manage")}
              className="inline-flex items-center gap-1 text-xs font-semibold text-teal-700 hover:underline"
            >
              <Palette className="h-3.5 w-3.5" />
              Kustomisasi Warna &amp; Icon Dompet
            </button>
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6">
            {data.wallet_balances.map((w) => {
              const selected = wallet === w.name;
              const accent = w.color || "#0F766E";
              return (
                <button
                  key={w.id}
                  type="button"
                  onClick={() => {
                    const next = selected ? "Semua" : w.name;
                    setWallet(next);
                    if (next !== "Semua") {
                      setTimeout(() => {
                        txSectionRef.current?.scrollIntoView({
                          behavior: "smooth",
                          block: "start",
                        });
                      }, 80);
                    }
                  }}
                  className="rounded-xl border p-3 text-left transition hover:shadow-md"
                  style={cardSurfaceStyle(accent, selected, isDark)}
                >
                  <div className="flex items-center gap-2">
                    <span
                      className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-white"
                      style={{ backgroundColor: accent }}
                    >
                      <WalletIcon icon={w.icon} className="h-4 w-4" />
                    </span>
                    <span className="truncate text-xs font-bold text-slate-800">
                      {w.name}
                    </span>
                  </div>
                  <div
                    className={`mt-2 text-base font-bold ${
                      w.balance >= 0 ? "text-slate-900" : "text-red-700"
                    }`}
                  >
                    {formatIDR(w.balance)}
                  </div>
                  <div className="mt-0.5 text-[11px] text-slate-500">
                    {w.tx_count ?? 0} transaksi
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* Transaction History Search & Delete */}
      <div
        ref={txSectionRef}
        className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm"
      >
        <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
          <h3 className="text-sm font-bold text-slate-900">
            {wallet === "Semua"
              ? `Riwayat Transaksi (${transactions.length})`
              : `Semua Transaksi Dompet ${wallet} (${transactions.length})`}
          </h3>
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-slate-400" />
              <input
                value={searchMemo}
                onChange={(e) => setSearchMemo(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") loadAll();
                }}
                placeholder="Cari memo..."
                className="rounded-lg border border-slate-300 py-1.5 pl-8 pr-3 text-sm"
              />
            </div>
            <select
              value={filterType}
              onChange={(e) => setFilterType(e.target.value)}
              className="rounded-lg border border-slate-300 px-3 py-1.5 text-sm"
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

        <div className="max-h-96 overflow-auto rounded-lg border border-slate-200">
          <table className="min-w-full divide-y divide-slate-200 text-left text-xs">
            <thead className="sticky top-0 z-20 bg-slate-900 text-white">
              <tr>
                <th className="px-3 py-2.5 font-semibold">Tanggal</th>
                <th className="px-3 py-2.5 font-semibold">Tipe</th>
                <th className="px-3 py-2.5 font-semibold">Kategori</th>
                <th className="px-3 py-2.5 font-semibold text-right">Nominal</th>
                <th className="px-3 py-2.5 font-semibold">Memo</th>
                <th className="px-3 py-2.5 font-semibold">Dompet</th>
                <th className="px-3 py-2.5 font-semibold text-center">Aksi</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 bg-white">
              {(wallet === "Semua" ? transactions.slice(0, 100) : transactions).map((t) => {
                const displayAmt =
                  wallet !== "Semua" && t.wallet_effect !== undefined
                    ? t.wallet_effect
                    : t.amount;
                const typeBadge =
                  wallet !== "Semua" && t.wallet_direction ? t.wallet_direction : t.type;
                return (
                <tr key={t.id} className="hover:bg-slate-50">
                  <td className="whitespace-nowrap px-3 py-2 text-slate-700">
                    {t.date_display}
                  </td>
                  <td className="whitespace-nowrap px-3 py-2">
                    <span
                      className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 font-semibold ${
                        displayAmt > 0
                          ? "bg-emerald-100 text-emerald-800"
                          : t.type === "Transfer" && wallet === "Semua"
                          ? "bg-sky-100 text-sky-800"
                          : "bg-red-100 text-red-800"
                      }`}
                    >
                      {typeBadge}
                    </span>
                  </td>
                  <td className="whitespace-nowrap px-3 py-2 font-medium text-slate-900">
                    {t.category}
                  </td>
                  <td
                    className={`whitespace-nowrap px-3 py-2 text-right font-bold ${
                      displayAmt > 0
                        ? "text-emerald-700"
                        : t.type === "Transfer" && wallet === "Semua"
                        ? "text-sky-700"
                        : "text-red-700"
                    }`}
                  >
                    {formatIDR(displayAmt, wallet !== "Semua")}
                  </td>
                  <td className="max-w-xs truncate px-3 py-2 text-slate-600">
                    {t.memo || "-"}
                  </td>
                  <td className="whitespace-nowrap px-3 py-2 font-medium text-slate-700">
                    {t.wallet_raw}
                  </td>
                  <td className="whitespace-nowrap px-3 py-2 text-center">
                    <button
                      onClick={() => handleDeleteTx(t.id)}
                      title="Hapus transaksi"
                      className="rounded p-1 text-slate-400 hover:bg-red-50 hover:text-red-700"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </td>
                </tr>
                );
              })}
              {transactions.length === 0 && (
                <tr>
                  <td colSpan={7} className="py-8 text-center text-slate-500">
                    Tidak ada transaksi yang cocok.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
