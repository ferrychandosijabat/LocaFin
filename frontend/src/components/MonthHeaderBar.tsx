import React from "react";
import { ChevronLeft, ChevronRight, Clock } from "lucide-react";
import { formatIDR } from "../lib/api";

const MONTH_NAMES = [
  "Jan", "Feb", "Mar", "Apr", "Mei", "Jun",
  "Jul", "Agu", "Sep", "Okt", "Nov", "Des",
];

export function formatMonthLabel(monthKey: string): string {
  const [y, m] = monthKey.split("-");
  const idx = Math.max(0, Math.min(11, Number(m) - 1));
  return `${MONTH_NAMES[idx]} ${y}`;
}

export function stepMonthKey(monthKey: string, delta: number): string {
  const [y, m] = monthKey.split("-").map(Number);
  const d = new Date(y, m - 1 + delta, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
}

interface MonthHeaderBarProps {
  monthKey: string;
  onChangeMonth: (next: string) => void;
  income: number;
  expense: number;
  net: number;
  carryOverEnabled?: boolean;
  carryOverAmount?: number;
  incomeColor?: string;
  expenseColor?: string;
  pendingCount?: number;
  onOpenPending?: () => void;
}

export const MonthHeaderBar: React.FC<MonthHeaderBarProps> = ({
  monthKey,
  onChangeMonth,
  income,
  expense,
  net,
  carryOverEnabled = false,
  carryOverAmount = 0,
  incomeColor = "#059669",
  expenseColor = "#DC2626",
  pendingCount = 0,
  onOpenPending,
}) => {
  const totalDisplay = carryOverEnabled ? net + carryOverAmount : net;

  return (
    <div className="space-y-2.5 rounded-xl border border-slate-200 bg-white p-3.5 shadow-sm">
      <div className="flex items-center justify-between">
        <button
          type="button"
          onClick={() => onChangeMonth(stepMonthKey(monthKey, -1))}
          aria-label="Bulan sebelumnya"
          className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100"
        >
          <ChevronLeft className="h-4 w-4" />
        </button>
        <div className="text-center">
          <div className="text-sm font-bold text-slate-900">{formatMonthLabel(monthKey)}</div>
          {carryOverEnabled && (
            <div className="text-[10px] font-medium text-teal-700">
              Carry over: {formatIDR(carryOverAmount, true)}
            </div>
          )}
        </div>
        <button
          type="button"
          onClick={() => onChangeMonth(stepMonthKey(monthKey, 1))}
          aria-label="Bulan berikutnya"
          className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100"
        >
          <ChevronRight className="h-4 w-4" />
        </button>
      </div>

      <div className="grid grid-cols-3 divide-x divide-slate-200 rounded-lg bg-slate-50 py-2 text-center">
        <div className="px-1">
          <div className="text-[10px] font-semibold uppercase tracking-wide text-slate-500">
            Income
          </div>
          <div
            className="truncate text-xs font-extrabold sm:text-sm"
            style={{ color: incomeColor }}
          >
            {formatIDR(income)}
          </div>
        </div>
        <div className="px-1">
          <div className="text-[10px] font-semibold uppercase tracking-wide text-slate-500">
            Expense
          </div>
          <div
            className="truncate text-xs font-extrabold sm:text-sm"
            style={{ color: expenseColor }}
          >
            {formatIDR(expense)}
          </div>
        </div>
        <div className="px-1">
          <div className="text-[10px] font-semibold uppercase tracking-wide text-slate-500">
            Total
          </div>
          <div className="truncate text-xs font-extrabold text-slate-900 sm:text-sm">
            {formatIDR(totalDisplay, true)}
          </div>
        </div>
      </div>

      {pendingCount > 0 && onOpenPending && (
        <button
          type="button"
          onClick={onOpenPending}
          className="flex w-full items-center justify-between rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-xs font-semibold text-amber-900 hover:bg-amber-100"
        >
          <span className="inline-flex items-center gap-1.5">
            <Clock className="h-3.5 w-3.5" />
            Pending transactions ({pendingCount})
          </span>
          <span className="text-[11px] font-bold">Tinjau →</span>
        </button>
      )}
    </div>
  );
};
