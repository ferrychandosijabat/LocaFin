import React, { useMemo } from "react";
import { ArrowLeftRight, Trash2 } from "lucide-react";
import { CategoryIcon } from "./CategoryVisuals";
import { CategoryStyle, formatIDR, TransactionRow } from "../lib/api";

export function formatDayHeader(
  dayKey: string,
  locale: string
): { dayNum: string; weekday: string; monthYear: string } {
  const [y, m, d] = dayKey.split("-").map(Number);
  if (!y || !m || !d) return { dayNum: dayKey, weekday: "", monthYear: "" };
  const dt = new Date(y, m - 1, d);
  return {
    dayNum: String(d).padStart(2, "0"),
    weekday: dt.toLocaleDateString(locale, { weekday: "long" }),
    monthYear: dt.toLocaleDateString(locale, { month: "short", year: "numeric" }),
  };
}

interface DailyTransactionListProps {
  transactions: TransactionRow[];
  categoryStyles?: Record<string, CategoryStyle>;
  /** When set to a specific wallet (not "Semua"), uses wallet_effect for net & row amounts. */
  walletScope?: string;
  dateLocale?: string;
  incomeColor?: string;
  expenseColor?: string;
  emptyMessage?: string;
  onOpenTransaction?: (tx: TransactionRow) => void;
  onDeleteTransaction?: (id: number) => void;
}

export const DailyTransactionList: React.FC<DailyTransactionListProps> = ({
  transactions,
  categoryStyles,
  walletScope = "Semua",
  dateLocale = "id-ID",
  incomeColor = "#059669",
  expenseColor = "#DC2626",
  emptyMessage = "Belum ada transaksi.",
  onOpenTransaction,
  onDeleteTransaction,
}) => {
  const isSingleWallet = walletScope !== "Semua";

  const groupedByDay = useMemo(() => {
    const groups: { dayKey: string; items: TransactionRow[]; net: number }[] = [];
    const indexByDay = new Map<string, number>();

    for (const t of transactions) {
      const dayKey = String(t.timestamp).slice(0, 10);
      let idx = indexByDay.get(dayKey);
      if (idx === undefined) {
        idx = groups.length;
        indexByDay.set(dayKey, idx);
        groups.push({ dayKey, items: [], net: 0 });
      }
      groups[idx].items.push(t);
      if (isSingleWallet && t.wallet_effect !== undefined) {
        groups[idx].net += t.wallet_effect;
      } else if (t.type === "Income") {
        groups[idx].net += Math.abs(t.amount);
      } else if (t.type === "Expense") {
        groups[idx].net -= Math.abs(t.amount);
      }
    }
    return groups;
  }, [transactions, isSingleWallet]);

  if (groupedByDay.length === 0) {
    return (
      <div className="rounded-xl border border-slate-200 bg-white py-10 text-center text-xs text-slate-500 shadow-sm">
        {emptyMessage}
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {groupedByDay.map((group) => {
        const { dayNum, weekday, monthYear } = formatDayHeader(
          group.dayKey,
          dateLocale
        );
        return (
          <section
            key={group.dayKey}
            className="overflow-hidden rounded-2xl border border-slate-300 bg-white shadow-sm"
          >
            {/* Day Header */}
            <div className="flex items-center justify-between border-b border-slate-200 bg-slate-100 px-4 py-3">
              <div className="flex items-center gap-3">
                <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-teal-700 text-2xl font-black leading-none tracking-tight text-white shadow-sm">
                  {dayNum}
                </span>
                <div className="leading-tight">
                  <div className="text-sm font-extrabold text-slate-900">
                    {weekday}
                  </div>
                  <div className="text-xs font-semibold text-slate-600">
                    {monthYear}
                  </div>
                </div>
              </div>
              <div
                className="text-sm font-extrabold"
                style={{
                  color:
                    group.net > 0
                      ? incomeColor
                      : group.net < 0
                      ? expenseColor
                      : undefined,
                }}
              >
                {formatIDR(group.net)}
              </div>
            </div>

            {/* Transactions inside this Day Card */}
            <div className="divide-y divide-slate-100">
              {group.items.map((t) => {
                const displayAmt =
                  isSingleWallet && t.wallet_effect !== undefined
                    ? t.wallet_effect
                    : t.amount;
                const isTransferAll = t.type === "Transfer" && !isSingleWallet;
                const catStyle = categoryStyles?.[t.category];
                const iconBg =
                  t.type === "Transfer"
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
                  t.memo.trim().toLowerCase() !== t.category.toLowerCase() &&
                  t.type !== "Transfer";
                const subtitle = isSingleWallet
                  ? `${t.wallet_direction || t.type} · ${t.wallet_raw}`
                  : showCatInSub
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
                    role="button"
                    tabIndex={0}
                    onClick={() => onOpenTransaction?.(t)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault();
                        onOpenTransaction?.(t);
                      }
                    }}
                    className="flex cursor-pointer items-center justify-between gap-3 px-4 py-3 transition hover:bg-slate-50"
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
                        <div className="truncate text-sm font-bold text-slate-900">
                          {primaryTitle}
                        </div>
                        <div className="truncate text-xs text-slate-500">
                          {subtitle}
                        </div>
                      </div>
                    </div>

                    <div className="flex shrink-0 items-center gap-2">
                      <div className="text-right">
                        <div
                          className="text-sm font-bold"
                          style={{ color: amtColor }}
                        >
                          {amtText}
                        </div>
                        <div className="text-[11px] text-slate-500">
                          {timePart}
                        </div>
                      </div>
                      {onDeleteTransaction && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            if (window.confirm("Hapus transaksi ini?")) {
                              onDeleteTransaction(t.id);
                            }
                          }}
                          title="Hapus transaksi"
                          aria-label="Hapus transaksi"
                          className="rounded p-1.5 text-slate-400 hover:bg-red-50 hover:text-red-700"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </section>
        );
      })}
    </div>
  );
};
