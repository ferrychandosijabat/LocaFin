import React, { useEffect, useMemo, useState } from "react";
import { CalendarClock, Plus } from "lucide-react";
import { MonthHeaderBar } from "../components/MonthHeaderBar";
import {
  apiFetch,
  CalendarDaySummary,
  fetchMonthlyOverview,
  formatIDR,
  MonthlyOverview,
  Preferences,
  TransactionRow,
} from "../lib/api";

interface CalendarViewProps {
  monthKey: string;
  onChangeMonth: (next: string) => void;
  accountId: number | null;
  preferences: Preferences;
  pendingCount: number;
  onOpenPending: () => void;
  onQuickAddAtDate: (dateDisplay: string) => void;
  onOpenTransaction?: (tx: TransactionRow) => void;
  refreshToken?: number;
}

function formatCompact(val: number): string {
  const abs = Math.abs(val);
  if (abs === 0) return "";
  if (abs >= 1_000_000) return `${(val / 1_000_000).toFixed(1)}jt`;
  if (abs >= 1_000) return `${Math.round(val / 1_000)}rb`;
  return String(Math.round(val));
}

function toDisplayDate(isoDate: string): string {
  const [y, m, d] = isoDate.split("-");
  return `${m}/${d}/${y}, 12:00 PM`;
}

export const CalendarView: React.FC<CalendarViewProps> = ({
  monthKey,
  onChangeMonth,
  accountId,
  preferences,
  pendingCount,
  onOpenPending,
  onQuickAddAtDate,
  onOpenTransaction,
  refreshToken = 0,
}) => {
  const [overview, setOverview] = useState<MonthlyOverview | null>(null);
  const [txs, setTxs] = useState<TransactionRow[]>([]);
  const [selectedDate, setSelectedDate] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const loadData = async () => {
    setLoading(true);
    try {
      const ov = await fetchMonthlyOverview(monthKey, accountId);
      setOverview(ov);
      const tRes = await apiFetch<{ items: TransactionRow[] }>(
        `/api/transactions?start_dt=${encodeURIComponent(`${ov.period_start} 00:00:00`)}&end_dt=${encodeURIComponent(`${ov.period_end} 23:59:59`)}`
      );
      setTxs(tRes.items || []);
      if (!selectedDate && ov.calendar_days.length > 0) {
        const todayIso = new Date().toISOString().slice(0, 10);
        const match = ov.calendar_days.find((d) => d.date === todayIso);
        setSelectedDate(match ? match.date : ov.calendar_days[0].date);
      }
    } catch {
      // handled gracefully
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    setSelectedDate(null);
    loadData();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [monthKey, accountId, preferences.first_day_of_month, preferences.carry_over, preferences.ignore_future_balance]);

  useEffect(() => {
    if (refreshToken > 0) loadData();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [refreshToken]);

  const startsMonday = preferences.first_day_of_week !== "Sunday";
  const dayHeaders = startsMonday
    ? ["Sen", "Sel", "Rab", "Kam", "Jum", "Sab", "Min"]
    : ["Min", "Sen", "Sel", "Rab", "Kam", "Jum", "Sab"];

  const leadingBlanks = useMemo(() => {
    if (!overview || overview.calendar_days.length === 0) return 0;
    const first = new Date(`${overview.calendar_days[0].date}T00:00:00`);
    const jsDay = first.getDay(); // 0=Sun..6=Sat
    return startsMonday ? (jsDay + 6) % 7 : jsDay;
  }, [overview, startsMonday]);

  const selectedDayInfo: CalendarDaySummary | undefined = overview?.calendar_days.find(
    (d) => d.date === selectedDate
  );
  const selectedDayTxs = useMemo(
    () => (selectedDate ? txs.filter((t) => String(t.timestamp).slice(0, 10) === selectedDate) : []),
    [txs, selectedDate]
  );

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

      <div className="rounded-xl border border-slate-200 bg-white p-3 shadow-sm">
        <div className="mb-1.5 grid grid-cols-7 text-center text-[10px] font-bold uppercase tracking-wide text-slate-500">
          {dayHeaders.map((h) => (
            <div key={h} className="py-1">
              {h}
            </div>
          ))}
        </div>

        {loading && !overview ? (
          <div className="py-10 text-center text-xs text-slate-500">Memuat kalender...</div>
        ) : (
          <div className="grid grid-cols-7 gap-1">
            {Array.from({ length: leadingBlanks }).map((_, i) => (
              <div key={`blank-${i}`} className="min-h-[58px] rounded-lg bg-slate-50/50" />
            ))}
            {(overview?.calendar_days || []).map((d) => {
              const isSelected = d.date === selectedDate;
              const hasFuture = d.future_recurring && d.future_recurring.length > 0;
              return (
                <button
                  key={d.date}
                  type="button"
                  onClick={() => setSelectedDate(d.date)}
                  className={`flex min-h-[58px] flex-col items-stretch justify-between rounded-lg border p-1 text-left transition ${
                    isSelected
                      ? "border-teal-600 bg-teal-50"
                      : "border-slate-100 bg-white hover:border-slate-300"
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-bold text-slate-800">{d.day}</span>
                    {hasFuture && (
                      <span
                        title="Future recurring preview"
                        className="h-1.5 w-1.5 rounded-full bg-amber-500"
                      />
                    )}
                  </div>
                  <div className="space-y-0.5 text-[8.5px] font-semibold leading-tight">
                    {d.income > 0 && (
                      <div className="truncate" style={{ color: preferences.income_color }}>
                        +{formatCompact(d.income)}
                      </div>
                    )}
                    {d.expense > 0 && (
                      <div className="truncate" style={{ color: preferences.expense_color }}>
                        -{formatCompact(d.expense)}
                      </div>
                    )}
                    {(d.income > 0 || d.expense > 0) && (
                      <div className="truncate text-slate-700">
                        {formatCompact(d.net)}
                      </div>
                    )}
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </div>

      {selectedDate && (
        <div className="space-y-2.5 rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-bold text-slate-900">{selectedDate}</h3>
              <p className="text-[11px] text-slate-500">
                {selectedDayTxs.length} transaksi tercatat
              </p>
            </div>
            <button
              type="button"
              onClick={() => onQuickAddAtDate(toDisplayDate(selectedDate))}
              className="inline-flex items-center gap-1 rounded-lg bg-teal-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-teal-800"
            >
              <Plus className="h-3.5 w-3.5" />
              Catat
            </button>
          </div>

          {selectedDayInfo?.future_recurring && selectedDayInfo.future_recurring.length > 0 && (
            <div className="space-y-1.5 rounded-lg border border-amber-200 bg-amber-50 p-2.5">
              <div className="flex items-center gap-1.5 text-[11px] font-bold text-amber-900">
                <CalendarClock className="h-3.5 w-3.5" />
                Pratinjau Tagihan Rutin (Future Recurring)
              </div>
              {selectedDayInfo.future_recurring.map((fr) => (
                <div
                  key={`${fr.bill_id}-${fr.due_date}`}
                  className="flex items-center justify-between text-xs text-amber-900"
                >
                  <span>
                    {fr.title} <span className="opacity-70">({fr.wallet})</span>
                  </span>
                  <span className="font-bold">-{formatIDR(fr.amount)}</span>
                </div>
              ))}
            </div>
          )}

          {selectedDayTxs.length === 0 ? (
            <div className="py-4 text-center text-xs text-slate-500">
              Belum ada transaksi pada tanggal ini.
            </div>
          ) : (
            <div className="divide-y divide-slate-100">
              {selectedDayTxs.map((tx) => (
                <div
                  key={tx.id}
                  role="button"
                  tabIndex={0}
                  onClick={() => onOpenTransaction?.(tx)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      onOpenTransaction?.(tx);
                    }
                  }}
                  className="flex cursor-pointer items-center justify-between py-2 text-xs hover:bg-slate-50"
                >
                  <div className="min-w-0 pr-2">
                    <div className="truncate font-bold text-slate-900">
                      {tx.category}
                      {tx.subcategory ? ` · ${tx.subcategory}` : ""}
                    </div>
                    <div className="truncate text-[11px] text-slate-500">
                      {tx.memo || tx.wallet_raw} · {tx.wallet_raw}
                    </div>
                  </div>
                  <div
                    className="shrink-0 font-extrabold"
                    style={{
                      color:
                        tx.type === "Income"
                          ? preferences.income_color
                          : tx.type === "Expense"
                          ? preferences.expense_color
                          : "#0369A1",
                    }}
                  >
                    {tx.type === "Transfer"
                      ? formatIDR(Math.abs(tx.amount))
                      : formatIDR(tx.amount, true)}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
