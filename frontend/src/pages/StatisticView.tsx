import React, { useEffect, useState } from "react";
import { Cell, Pie, PieChart, ResponsiveContainer, Tooltip } from "recharts";
import { AlertCircle, Sparkles } from "lucide-react";
import { MonthHeaderBar } from "../components/MonthHeaderBar";
import {
  apiFetch,
  BudgetStatusResponse,
  fetchMonthlyOverview,
  formatIDR,
  MonthlyOverview,
  Preferences,
} from "../lib/api";

interface StatisticViewProps {
  monthKey: string;
  onChangeMonth: (next: string) => void;
  accountId: number | null;
  preferences: Preferences;
  pendingCount: number;
  onOpenPending: () => void;
  onNavigate: (tab: string) => void;
}

export const StatisticView: React.FC<StatisticViewProps> = ({
  monthKey,
  onChangeMonth,
  accountId,
  preferences,
  pendingCount,
  onOpenPending,
  onNavigate,
}) => {
  const [overview, setOverview] = useState<MonthlyOverview | null>(null);
  const [budget, setBudget] = useState<BudgetStatusResponse | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    setLoading(true);
    Promise.all([
      fetchMonthlyOverview(monthKey, accountId),
      apiFetch<BudgetStatusResponse>(`/api/budgets?month=${encodeURIComponent(monthKey)}`),
    ])
      .then(([ov, b]) => {
        setOverview(ov);
        setBudget(b);
      })
      .catch(() => {})
      .finally(() => setLoading(false));
  }, [monthKey, accountId, preferences.first_day_of_month, preferences.carry_over, preferences.ignore_future_balance]);

  const varItems = budget?.variable_items || budget?.items || [];
  const fixItems = budget?.fix_spending_items || [];

  return (
    <div className="space-y-4">
      <MonthHeaderBar
        monthKey={monthKey}
        onChangeMonth={onChangeMonth}
        income={overview?.income ?? 0}
        expense={overview?.expense ?? 0}
        net={overview?.net ?? 0}
        carryOverEnabled={overview?.carry_over_enabled}
        carryOverAmount={overview?.carry_over_amount}
        incomeColor={preferences.income_color}
        expenseColor={preferences.expense_color}
        pendingCount={pendingCount}
        onOpenPending={onOpenPending}
      />

      {/* Opening / Ending Balance */}
      <div className="grid grid-cols-2 gap-3">
        <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
          <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
            Opening balance
          </div>
          <div className="mt-1 text-lg font-extrabold text-slate-900">
            {formatIDR(overview?.opening_balance ?? 0)}
          </div>
          <div className="mt-0.5 text-[10px] text-slate-500">
            Awal periode {overview?.period_start || ""}
          </div>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
          <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
            Ending balance
          </div>
          <div className="mt-1 text-lg font-extrabold text-teal-700">
            {formatIDR(overview?.ending_balance ?? 0)}
          </div>
          <div className="mt-0.5 text-[10px] text-slate-500">
            {overview?.ignore_future_balance
              ? "Ignore future balance aktif"
              : `Akhir periode ${overview?.period_end || ""}`}
          </div>
        </div>
      </div>

      {overview && overview.excluded_wallets.length > 0 && (
        <div className="flex items-start gap-2 rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs text-slate-700">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
          <div>
            <span className="font-semibold">Dompet dikecualikan (⊖ / Archived):</span>{" "}
            {overview.excluded_wallets.map((w) => `${w.name} (${formatIDR(w.balance)})`).join(", ")}.
          </div>
        </div>
      )}

      {/* Expense Structure Donut */}
      <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
        <div className="mb-3 flex items-center justify-between">
          <h3 className="text-sm font-bold text-slate-900">Expense Structure</h3>
          <button
            type="button"
            onClick={() => onNavigate("insights")}
            className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 text-[11px] font-semibold text-teal-700 hover:bg-slate-100"
          >
            <Sparkles className="h-3.5 w-3.5" />
            Insights
          </button>
        </div>

        {loading && !overview ? (
          <div className="py-8 text-center text-xs text-slate-500">Memuat grafik...</div>
        ) : !overview || overview.expense_structure.length === 0 ? (
          <div className="py-8 text-center text-xs text-slate-500">
            Belum ada pengeluaran pada periode ini.
          </div>
        ) : (
          <div className="grid grid-cols-1 items-center gap-4 sm:grid-cols-2">
            <div className="h-52 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <PieChart>
                  <Pie
                    data={overview.expense_structure}
                    dataKey="amount"
                    nameKey="category"
                    innerRadius={52}
                    outerRadius={82}
                    paddingAngle={2}
                  >
                    {overview.expense_structure.map((entry) => (
                      <Cell key={entry.category} fill={entry.color || "#0F766E"} />
                    ))}
                  </Pie>
                  <Tooltip formatter={(v: number) => formatIDR(v)} />
                </PieChart>
              </ResponsiveContainer>
            </div>
            <div className="space-y-1.5">
              {overview.expense_structure.map((item) => (
                <div key={item.category} className="flex items-center justify-between text-xs">
                  <div className="flex min-w-0 items-center gap-2">
                    <span
                      className="h-2.5 w-2.5 shrink-0 rounded-full"
                      style={{ backgroundColor: item.color }}
                    />
                    <span className="truncate font-semibold text-slate-800">{item.category}</span>
                  </div>
                  <div className="shrink-0 pl-2 text-right">
                    <span className="font-bold text-slate-900">{formatIDR(item.amount)}</span>
                    <span className="ml-1.5 text-[10px] text-slate-500">{item.pct}%</span>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* Explicit Terpakai / Anggaran (Variable vs Fix Spending) */}
      <div className="space-y-3 rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-bold text-slate-900">Terpakai / Anggaran</h3>
          <button
            type="button"
            onClick={() => onNavigate("budgets")}
            className="text-xs font-semibold text-teal-700 hover:underline"
          >
            Kelola →
          </button>
        </div>

        <div className="grid grid-cols-2 gap-2.5 text-xs">
          <div className="rounded-lg border border-slate-200 bg-slate-50 p-2.5">
            <div className="text-[10px] font-semibold uppercase text-slate-500">
              Budget Variabel
            </div>
            <div className="mt-0.5 font-extrabold text-slate-900">
              {formatIDR(budget?.variable_spent ?? 0)} / {formatIDR(budget?.variable_limit ?? 0)}
            </div>
          </div>
          <div className="rounded-lg border border-slate-200 bg-slate-50 p-2.5">
            <div className="text-[10px] font-semibold uppercase text-slate-500">
              Fix Spending
            </div>
            <div className="mt-0.5 font-extrabold text-slate-900">
              {formatIDR(budget?.fix_spending_spent ?? 0)} / {formatIDR(budget?.fix_spending_limit ?? 0)}
            </div>
          </div>
        </div>

        {[...varItems, ...fixItems].length === 0 ? (
          <div className="py-3 text-center text-xs text-slate-500">
            Belum ada anggaran untuk bulan ini.
          </div>
        ) : (
          <div className="space-y-2.5">
            {[...varItems, ...fixItems].map((it) => (
              <div key={it.id} className="space-y-1">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-semibold text-slate-800">
                    {it.name || it.category}
                    {it.is_fix_spending && (
                      <span className="ml-1.5 rounded bg-slate-200 px-1.5 py-0.5 text-[9px] font-bold text-slate-700">
                        FIX
                      </span>
                    )}
                  </span>
                  <span className="font-bold text-slate-700">
                    {formatIDR(it.spent_amount)} / {formatIDR(it.effective_limit)}
                  </span>
                </div>
                <div className="h-2 w-full overflow-hidden rounded-full bg-slate-100">
                  <div
                    className="h-full rounded-full transition-all"
                    style={{
                      width: `${Math.min(100, it.utilization_pct)}%`,
                      backgroundColor:
                        it.status === "OVER BUDGET"
                          ? "#DC2626"
                          : it.status === "NEAR LIMIT"
                          ? "#D97706"
                          : it.color || "#059669",
                    }}
                  />
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
