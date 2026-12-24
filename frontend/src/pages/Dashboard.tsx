import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowLeftRight,
  BellRing,
  CalendarRange,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Plus,
  Search,
  Trash2,
  X,
} from "lucide-react";
import { CategoryIcon } from "../components/CategoryVisuals";
import { formatMonthLabel, stepMonthKey } from "../components/MonthHeaderBar";
import {
  apiFetch,
  createCategory,
  createWallet,
  currentMonthKey,
  DashboardPayload,
  fetchMonthlyOverview,
  formatIDR,
  MonthlyOverview,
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

function computeMonthBounds(
  mk: string,
  firstDayOfMonth = 1
): { startDt: string; endDt: string } {
  const [y, m] = mk.split("-").map(Number);
  const fdm = Math.min(28, Math.max(1, firstDayOfMonth || 1));
  if (fdm === 1) {
    const lastDay = new Date(y, m, 0).getDate();
    return {
      startDt: `${mk}-01 00:00:00`,
      endDt: `${mk}-${String(lastDay).padStart(2, "0")} 23:59:59`,
    };
  }
  const startDay = Math.min(fdm, new Date(y, m, 0).getDate());
  const nextY = m === 12 ? y + 1 : y;
  const nextM = m === 12 ? 1 : m + 1;
  const nextStartDay = Math.min(fdm, new Date(nextY, nextM, 0).getDate());
  const endObj = new Date(nextY, nextM - 1, nextStartDay - 1);
  const endIso = `${endObj.getFullYear()}-${String(endObj.getMonth() + 1).padStart(2, "0")}-${String(endObj.getDate()).padStart(2, "0")}`;
  return {
    startDt: `${y}-${String(m).padStart(2, "0")}-${String(startDay).padStart(2, "0")} 00:00:00`,
    endDt: `${endIso} 23:59:59`,
  };
}

type PeriodMode =
  | "Daily"
  | "Weekly"
  | "Monthly"
  | "Quarterly"
  | "Yearly"
  | "All"
  | "Custom";

const PERIOD_MODE_OPTIONS: { value: PeriodMode; label: string; desc: string }[] = [
  { value: "Daily", label: "Daily", desc: "Per hari" },
  { value: "Weekly", label: "Weekly", desc: "Per minggu" },
  { value: "Monthly", label: "Monthly", desc: "Per bulan" },
  { value: "Quarterly", label: "Quarterly", desc: "Per kuartal (3 bulan)" },
  { value: "Yearly", label: "Yearly", desc: "Per tahun" },
  { value: "All", label: "All", desc: "Semua transaksi" },
  { value: "Custom", label: "Custom", desc: "Pilih Start & End date" },
];

const QUARTER_MONTH_LABELS: Record<number, string> = {
  1: "Jan – Mar",
  2: "Apr – Jun",
  3: "Jul – Sep",
  4: "Okt – Des",
};

function toIsoDateLocal(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(
    d.getDate()
  ).padStart(2, "0")}`;
}

function addDaysIso(isoDate: string, delta: number): string {
  const [y, m, d] = isoDate.split("-").map(Number);
  return toIsoDateLocal(new Date(y, m - 1, d + delta));
}

function formatShortDate(isoDate: string, locale: string): string {
  const [y, m, d] = isoDate.split("-").map(Number);
  return new Date(y, m - 1, d).toLocaleDateString(locale, {
    day: "2-digit",
    month: "short",
    year: "numeric",
  });
}

function formatShortDayMonth(isoDate: string, locale: string): string {
  const [y, m, d] = isoDate.split("-").map(Number);
  return new Date(y, m - 1, d).toLocaleDateString(locale, {
    day: "2-digit",
    month: "short",
  });
}

function resolvePeriodWindow(opts: {
  mode: PeriodMode;
  activeMonth: string;
  anchorDate: string;
  anchorQuarter: { year: number; q: number };
  anchorYear: number;
  customRange: { start: string; end: string };
  firstDayOfMonth: number;
  firstDayOfWeek: "Monday" | "Sunday";
  locale: string;
}): {
  startDt: string | null;
  endDt: string | null;
  label: string;
  canStep: boolean;
  isCurrent: boolean;
} {
  const today = new Date();
  const todayIso = toIsoDateLocal(today);
  const currentMk = currentMonthKey();
  const currentYear = today.getFullYear();
  const currentQ = Math.floor(today.getMonth() / 3) + 1;

  switch (opts.mode) {
    case "Daily":
      return {
        startDt: `${opts.anchorDate} 00:00:00`,
        endDt: `${opts.anchorDate} 23:59:59`,
        label: formatShortDate(opts.anchorDate, opts.locale),
        canStep: true,
        isCurrent: opts.anchorDate === todayIso,
      };
    case "Weekly": {
      const [y, m, d] = opts.anchorDate.split("-").map(Number);
      const dt = new Date(y, m - 1, d);
      const jsDay = dt.getDay(); // 0=Sun..6=Sat
      const diffToStart =
        opts.firstDayOfWeek === "Sunday" ? -jsDay : jsDay === 0 ? -6 : 1 - jsDay;
      const startObj = new Date(y, m - 1, d + diffToStart);
      const endObj = new Date(
        startObj.getFullYear(),
        startObj.getMonth(),
        startObj.getDate() + 6
      );
      const startIso = toIsoDateLocal(startObj);
      const endIso = toIsoDateLocal(endObj);
      return {
        startDt: `${startIso} 00:00:00`,
        endDt: `${endIso} 23:59:59`,
        label: `${formatShortDayMonth(startIso, opts.locale)} – ${formatShortDate(
          endIso,
          opts.locale
        )}`,
        canStep: true,
        isCurrent: todayIso >= startIso && todayIso <= endIso,
      };
    }
    case "Monthly": {
      const { startDt, endDt } = computeMonthBounds(
        opts.activeMonth,
        opts.firstDayOfMonth
      );
      return {
        startDt,
        endDt,
        label: formatMonthLabel(opts.activeMonth),
        canStep: true,
        isCurrent: opts.activeMonth === currentMk,
      };
    }
    case "Quarterly": {
      const { year, q } = opts.anchorQuarter;
      const startM = (q - 1) * 3 + 1;
      const endM = startM + 2;
      const lastDay = new Date(year, endM, 0).getDate();
      return {
        startDt: `${year}-${String(startM).padStart(2, "0")}-01 00:00:00`,
        endDt: `${year}-${String(endM).padStart(2, "0")}-${String(lastDay).padStart(
          2,
          "0"
        )} 23:59:59`,
        label: `Q${q} ${year} (${QUARTER_MONTH_LABELS[q]})`,
        canStep: true,
        isCurrent: year === currentYear && q === currentQ,
      };
    }
    case "Yearly":
      return {
        startDt: `${opts.anchorYear}-01-01 00:00:00`,
        endDt: `${opts.anchorYear}-12-31 23:59:59`,
        label: String(opts.anchorYear),
        canStep: true,
        isCurrent: opts.anchorYear === currentYear,
      };
    case "Custom":
      return {
        startDt: `${opts.customRange.start} 00:00:00`,
        endDt: `${opts.customRange.end} 23:59:59`,
        label: `${opts.customRange.start} s/d ${opts.customRange.end}`,
        canStep: false,
        isCurrent: true,
      };
    case "All":
    default:
      return {
        startDt: null,
        endDt: null,
        label: "Semua Waktu (All)",
        canStep: false,
        isCurrent: true,
      };
  }
}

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
  monthKey,
  onChangeMonth,
}) => {
  const [reviewMode] = useReviewMode();
  const [localMonth, setLocalMonth] = useState<string>(() => currentMonthKey());
  const activeMonth = monthKey || localMonth;
  const setMonth = onChangeMonth || setLocalMonth;

  const [periodMode, setPeriodMode] = useState<PeriodMode>("Monthly");
  const [anchorDate, setAnchorDate] = useState<string>(() => toIsoDateLocal(new Date()));
  const [anchorQuarter, setAnchorQuarter] = useState<{ year: number; q: number }>(() => {
    const now = new Date();
    return { year: now.getFullYear(), q: Math.floor(now.getMonth() / 3) + 1 };
  });
  const [anchorYear, setAnchorYear] = useState<number>(() => new Date().getFullYear());
  const [customRange, setCustomRange] = useState<{ start: string; end: string }>(() => ({
    start: `${currentMonthKey()}-01`,
    end: toIsoDateLocal(new Date()),
  }));
  const [periodMenuOpen, setPeriodMenuOpen] = useState(false);
  const periodMenuRef = useRef<HTMLDivElement | null>(null);
  const [customModalOpen, setCustomModalOpen] = useState(false);
  const [draftStart, setDraftStart] = useState("");
  const [draftEnd, setDraftEnd] = useState("");
  const [customErr, setCustomErr] = useState<string | null>(null);

  const [wallet, setWallet] = useState<string>("Semua");
  const [data, setData] = useState<DashboardPayload | null>(null);
  const [monthOverview, setMonthOverview] = useState<MonthlyOverview | null>(null);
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

  const dateLocale = preferences?.language === "en" ? "en-US" : "id-ID";
  const periodWindow = useMemo(
    () =>
      resolvePeriodWindow({
        mode: periodMode,
        activeMonth,
        anchorDate,
        anchorQuarter,
        anchorYear,
        customRange,
        firstDayOfMonth: preferences?.first_day_of_month ?? 1,
        firstDayOfWeek: preferences?.first_day_of_week ?? "Monday",
        locale: dateLocale,
      }),
    [
      periodMode,
      activeMonth,
      anchorDate,
      anchorQuarter,
      anchorYear,
      customRange,
      preferences?.first_day_of_month,
      preferences?.first_day_of_week,
      dateLocale,
    ]
  );

  const stepPeriod = (delta: number) => {
    if (periodMode === "Daily") {
      setAnchorDate((prev) => addDaysIso(prev, delta));
    } else if (periodMode === "Weekly") {
      setAnchorDate((prev) => addDaysIso(prev, delta * 7));
    } else if (periodMode === "Monthly") {
      setMonth(stepMonthKey(activeMonth, delta));
    } else if (periodMode === "Quarterly") {
      setAnchorQuarter((prev) => {
        const idx = prev.year * 4 + (prev.q - 1) + delta;
        return { year: Math.floor(idx / 4), q: (idx % 4 + 4) % 4 + 1 };
      });
    } else if (periodMode === "Yearly") {
      setAnchorYear((prev) => prev + delta);
    }
  };

  const resetPeriodToCurrent = () => {
    const now = new Date();
    if (periodMode === "Daily" || periodMode === "Weekly") {
      setAnchorDate(toIsoDateLocal(now));
    } else if (periodMode === "Monthly") {
      setMonth(currentMonthKey());
    } else if (periodMode === "Quarterly") {
      setAnchorQuarter({
        year: now.getFullYear(),
        q: Math.floor(now.getMonth() / 3) + 1,
      });
    } else if (periodMode === "Yearly") {
      setAnchorYear(now.getFullYear());
    }
  };

  const openCustomModal = () => {
    setPeriodMenuOpen(false);
    setDraftStart(customRange.start);
    setDraftEnd(customRange.end);
    setCustomErr(null);
    setCustomModalOpen(true);
  };

  const handleApplyCustomRange = (e: React.FormEvent) => {
    e.preventDefault();
    if (!draftStart || !draftEnd) {
      setCustomErr("Start date dan End date wajib diisi.");
      return;
    }
    if (draftStart > draftEnd) {
      setCustomErr("Start date tidak boleh melebihi End date.");
      return;
    }
    setCustomRange({ start: draftStart, end: draftEnd });
    setPeriodMode("Custom");
    setCustomErr(null);
    setCustomModalOpen(false);
  };

  useEffect(() => {
    if (!periodMenuOpen) return;
    const onOutside = (e: MouseEvent) => {
      if (periodMenuRef.current && !periodMenuRef.current.contains(e.target as Node)) {
        setPeriodMenuOpen(false);
      }
    };
    document.addEventListener("mousedown", onOutside);
    return () => document.removeEventListener("mousedown", onOutside);
  }, [periodMenuOpen]);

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
    setWallet("Semua");
  }, [accountId]);

  useEffect(() => {
    loadAll();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    periodMode,
    activeMonth,
    anchorDate,
    anchorQuarter.year,
    anchorQuarter.q,
    anchorYear,
    customRange.start,
    customRange.end,
    wallet,
    filterType,
    accountId,
    preferences?.first_day_of_month,
    preferences?.first_day_of_week,
    preferences?.carry_over,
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

  const displayedTransactions = transactions;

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

      {/* Top Period Stepper, Single Period Mode Button & Wallet Filter Card */}
      <div className="space-y-3 rounded-xl border border-slate-200 bg-white p-3.5 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex min-w-0 flex-1 items-center gap-2">
            {periodWindow.canStep && (
              <button
                type="button"
                onClick={() => stepPeriod(-1)}
                aria-label="Periode sebelumnya"
                className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100"
              >
                <ChevronLeft className="h-4 w-4" />
              </button>
            )}

            <div className="flex min-w-0 flex-1 flex-col items-center text-center">
              <span className="truncate text-sm font-bold text-slate-900">
                {periodWindow.label}
              </span>
              {periodWindow.canStep && !periodWindow.isCurrent && (
                <button
                  type="button"
                  onClick={resetPeriodToCurrent}
                  className="mt-0.5 rounded-full bg-teal-50 px-2 py-0.5 text-[10px] font-semibold text-teal-700 hover:bg-teal-100"
                >
                  Sekarang
                </button>
              )}
              {periodMode === "Custom" && (
                <button
                  type="button"
                  onClick={openCustomModal}
                  className="mt-0.5 rounded-full bg-teal-50 px-2 py-0.5 text-[10px] font-semibold text-teal-700 hover:bg-teal-100"
                >
                  Ubah Tanggal
                </button>
              )}
            </div>

            {periodWindow.canStep && (
              <button
                type="button"
                onClick={() => stepPeriod(1)}
                aria-label="Periode berikutnya"
                className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100"
              >
                <ChevronRight className="h-4 w-4" />
              </button>
            )}
          </div>

          {/* Single Period Filter Button (Radio Menu) */}
          <div ref={periodMenuRef} className="relative shrink-0">
            <button
              type="button"
              aria-label="Pilih periode"
              aria-expanded={periodMenuOpen}
              onClick={() => setPeriodMenuOpen((v) => !v)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-slate-50 px-3 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-100"
            >
              <CalendarRange className="h-3.5 w-3.5 shrink-0 text-teal-700" />
              <span>{periodMode}</span>
              <ChevronDown className="h-3.5 w-3.5 shrink-0 text-slate-500" />
            </button>

            {periodMenuOpen && (
              <div
                role="radiogroup"
                aria-label="Mode periode"
                className="absolute right-0 top-full z-40 mt-1.5 w-56 rounded-xl border border-slate-200 bg-white p-1.5 shadow-xl"
              >
                {PERIOD_MODE_OPTIONS.map((opt) => {
                  const selected = periodMode === opt.value;
                  return (
                    <button
                      key={opt.value}
                      type="button"
                      role="radio"
                      aria-checked={selected}
                      onClick={() => {
                        if (opt.value === "Custom") {
                          openCustomModal();
                        } else {
                          setPeriodMode(opt.value);
                          setPeriodMenuOpen(false);
                        }
                      }}
                      className={`flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left transition ${
                        selected
                          ? "bg-teal-50 text-teal-900"
                          : "text-slate-700 hover:bg-slate-100"
                      }`}
                    >
                      <span
                        className={`flex h-4 w-4 shrink-0 items-center justify-center rounded-full border-2 ${
                          selected ? "border-teal-700" : "border-slate-300"
                        }`}
                      >
                        {selected && (
                          <span className="h-2 w-2 rounded-full bg-teal-700" />
                        )}
                      </span>
                      <span className="min-w-0 flex-1 leading-tight">
                        <span className="block text-xs font-bold">{opt.label}</span>
                        <span className="block text-[10px] text-slate-500">
                          {opt.desc}
                        </span>
                      </span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        </div>

        <div className="space-y-2 border-t border-slate-100 pt-2.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
              Dompet
            </span>
            <button
              onClick={() => {
                if (showAdd) {
                  confirmDiscardTx(() => setShowAdd(false));
                } else {
                  setShowAdd(true);
                }
              }}
              className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg bg-slate-900 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-slate-800"
            >
              <Plus className="h-4 w-4" />
              {txHasDraft && !showAdd ? "Lanjutkan Draf" : "Catat Manual"}
            </button>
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

        {groupedByDay.length === 0 ? (
          <div className="rounded-xl border border-slate-200 bg-white py-10 text-center text-xs text-slate-500 shadow-sm">
            Belum ada transaksi pada periode {periodWindow.label}.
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

      {/* Custom Date Range Popup Modal */}
      {customModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4"
          onClick={() => setCustomModalOpen(false)}
        >
          <form
            onSubmit={handleApplyCustomRange}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-sm space-y-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-2xl"
          >
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2 text-slate-900">
                <CalendarRange className="h-5 w-5 text-teal-700" />
                <h3 className="text-base font-bold">Rentang Waktu Custom</h3>
              </div>
              <button
                type="button"
                onClick={() => setCustomModalOpen(false)}
                aria-label="Tutup"
                className="rounded-lg p-1 text-slate-500 hover:bg-slate-100"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            {customErr && (
              <div className="rounded-lg border border-red-300 bg-red-50 px-3 py-2 text-xs font-semibold text-red-800">
                {customErr}
              </div>
            )}

            <div className="space-y-3">
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700">
                  Start Date
                </label>
                <input
                  type="date"
                  value={draftStart}
                  onChange={(e) => setDraftStart(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  required
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700">
                  End Date
                </label>
                <input
                  type="date"
                  value={draftEnd}
                  onChange={(e) => setDraftEnd(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  required
                />
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setCustomModalOpen(false)}
                className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
              >
                Batal
              </button>
              <button
                type="submit"
                className="rounded-lg bg-teal-700 px-4 py-2 text-xs font-semibold text-white hover:bg-teal-800"
              >
                Terapkan Rentang
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
