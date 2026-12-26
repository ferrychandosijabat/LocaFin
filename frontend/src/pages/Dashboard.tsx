import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  BellRing,
  ChevronRight,
  Search,
} from "lucide-react";
import { DailyTransactionList } from "../components/DailyTransactionList";
import {
  PeriodCustomModal,
  PeriodFilterBar,
  usePeriodFilter,
} from "../components/PeriodFilterBar";
import {
  apiFetch,
  DashboardPayload,
  fetchMonthlyOverview,
  formatIDR,
  MonthlyOverview,
  Preferences,
  TransactionRow,
} from "../lib/api";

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
  monthKey?: string;
  onChangeMonth?: (next: string) => void;
  onOpenTransaction?: (tx: TransactionRow) => void;
  refreshToken?: number;
}

export const Dashboard: React.FC<Props> = ({
  onNavigate,
  accountId,
  preferences,
  pendingCount = 0,
  monthKey,
  onChangeMonth,
  onOpenTransaction,
  refreshToken = 0,
}) => {
  const period = usePeriodFilter({
    preferences,
    controlledMonth: monthKey,
    onControlledMonthChange: onChangeMonth,
  });
  const { periodMode, activeMonth, periodWindow } = period;

  const wallet = "Semua";
  const [data, setData] = useState<DashboardPayload | null>(null);
  const [monthOverview, setMonthOverview] = useState<MonthlyOverview | null>(null);
  const [transactions, setTransactions] = useState<TransactionRow[]>([]);
  const [searchMemo, setSearchMemo] = useState("");
  const [filterType, setFilterType] = useState("Semua");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busyMsg, setBusyMsg] = useState<string | null>(null);
  const txSectionRef = useRef<HTMLDivElement | null>(null);

  const dateLocale = preferences?.language === "en" ? "en-US" : "id-ID";

  const loadAll = async () => {
    setLoading(true);
    setError(null);
    try {
      const dashParams = new URLSearchParams({
        period: periodMode === "All" ? "Semua" : "Bulan Ini",
        month_key: activeMonth,
        wallet,
      });
      if (periodWindow.startDt && periodWindow.endDt) {
        dashParams.set("start_dt", periodWindow.startDt);
        dashParams.set("end_dt", periodWindow.endDt);
      }
      if (accountId !== undefined && accountId !== null) {
        dashParams.set("account_id", String(accountId));
      }

      const params = new URLSearchParams();
      if (periodWindow.startDt && periodWindow.endDt) {
        params.set("start_dt", periodWindow.startDt);
        params.set("end_dt", periodWindow.endDt);
      }
      if (wallet !== "Semua") params.set("wallet", wallet);
      if (filterType !== "Semua") params.set("tx_type", filterType);
      if (searchMemo.trim()) params.set("search_memo", searchMemo.trim());
      if (accountId !== undefined && accountId !== null) {
        params.set("account_id", String(accountId));
      }

      const [dash, txRes, overview] = await Promise.all([
        apiFetch<DashboardPayload>(`/api/dashboard?${dashParams.toString()}`),
        apiFetch<{ items: TransactionRow[] }>(`/api/transactions?${params.toString()}`),
        periodMode === "Monthly"
          ? fetchMonthlyOverview(activeMonth, accountId, wallet).catch(() => null)
          : Promise.resolve(null),
      ]);
      setData(dash);
      setTransactions(txRes.items);
      setMonthOverview(overview);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Gagal memuat dashboard.");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadAll();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    periodMode,
    activeMonth,
    periodWindow.startDt,
    periodWindow.endDt,
    wallet,
    filterType,
    accountId,
    preferences?.first_day_of_month,
    preferences?.first_day_of_week,
    preferences?.carry_over,
    refreshToken,
  ]);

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

  const handleDeleteTx = async (id: number) => {
    try {
      await apiFetch(`/api/transactions/${id}`, { method: "DELETE" });
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Gagal menghapus transaksi.");
    }
  };

  const displayedTransactions = transactions;

  const incomeColor = preferences?.income_color || "#059669";
  const expenseColor = preferences?.expense_color || "#DC2626";

  if (loading && !data) {
    return (
      <div className="rounded-xl border border-slate-200 bg-white p-8 text-center text-slate-600">
        Memuat...
      </div>
    );
  }

  const selectedWalletBal = data?.total_combined_balance ?? 0;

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

      {/* Top Period Stepper & Single Period Mode Button */}
      <PeriodFilterBar period={period} />

      {/* Streamlined Overview Card (Reference Layout) */}
      {data && (
        <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-base font-bold text-slate-900">Overview</h2>
              <p className="text-[11px] text-slate-500">
                {periodWindow.label} · {wallet === "Semua" ? "Semua Dompet" : wallet}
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
            {monthOverview?.carry_over_enabled && (
              <div className="flex items-center justify-between text-xs">
                <span className="text-teal-700">Carry over</span>
                <span className="font-semibold text-teal-700">
                  {formatIDR(monthOverview.carry_over_amount, true)}
                </span>
              </div>
            )}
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
                {formatIDR(
                  monthOverview?.carry_over_enabled
                    ? monthOverview.total_with_carry_over
                    : data.summary.net_cashflow
                )}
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

        <DailyTransactionList
          transactions={displayedTransactions}
          categoryStyles={data?.category_styles}
          walletScope={wallet}
          dateLocale={dateLocale}
          incomeColor={incomeColor}
          expenseColor={expenseColor}
          emptyMessage={`Belum ada transaksi pada periode ${periodWindow.label}.`}
          onOpenTransaction={onOpenTransaction}
          onDeleteTransaction={handleDeleteTx}
        />
      </div>

      <PeriodCustomModal period={period} />
    </div>
  );
};
