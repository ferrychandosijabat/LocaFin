import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowDownRight,
  ArrowLeft,
  ArrowLeftRight,
  ArrowUpRight,
  CalendarRange,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Palette,
  Plus,
  Scale,
  Search,
  Trash2,
  X,
} from "lucide-react";
import { CategoryIcon } from "../components/CategoryVisuals";
import { formatMonthLabel, stepMonthKey } from "../components/MonthHeaderBar";
import {
  WALLET_ICON_TEMPLATES,
  WalletIcon,
} from "../components/WalletVisuals";
import {
  cardSurfaceStyle,
  ColorPickerPanel,
  hexToRgba,
  parseHexColor,
} from "../components/ColorPalette";
import {
  apiFetch,
  CategoryDetail,
  createWallet,
  currentMonthKey,
  deleteWallet,
  fetchCategoryDetails,
  formatIDR,
  postTransactionIdempotent,
  Preferences,
  TransactionRow,
  updateWallet,
  WalletBalance,
} from "../lib/api";
import { useReviewMode } from "../lib/reviewMode";
import { useTheme } from "../lib/theme";
import { confirmIfDirty } from "../lib/useFormDraft";

const WALLET_CREATE_DRAFT_KEY = "lokafin_draft_wallet_create";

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

function formatDayHeader(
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

function formatNowDisplay(): string {
  const d = new Date();
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  const h = d.getHours() % 12 || 12;
  const min = String(d.getMinutes()).padStart(2, "0");
  const ampm = d.getHours() < 12 ? "AM" : "PM";
  return `${mm}/${dd}/${d.getFullYear()}, ${h}:${min} ${ampm}`;
}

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
  const endIso = `${endObj.getFullYear()}-${String(endObj.getMonth() + 1).padStart(
    2,
    "0"
  )}-${String(endObj.getDate()).padStart(2, "0")}`;
  return {
    startDt: `${y}-${String(m).padStart(2, "0")}-${String(startDay).padStart(
      2,
      "0"
    )} 00:00:00`,
    endDt: `${endIso} 23:59:59`,
  };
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
      const jsDay = dt.getDay();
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
    case "Custom": {
      const start = opts.customRange.start || todayIso;
      const end = opts.customRange.end || start;
      return {
        startDt: `${start} 00:00:00`,
        endDt: `${end} 23:59:59`,
        label: `${formatShortDayMonth(start, opts.locale)} – ${formatShortDate(
          end,
          opts.locale
        )}`,
        canStep: false,
        isCurrent: false,
      };
    }
    case "All":
    default:
      return {
        startDt: null,
        endDt: null,
        label: "Semua Periode",
        canStep: false,
        isCurrent: true,
      };
  }
}

export const CategoriesWallets: React.FC<{
  accountId?: number | null;
  preferences?: Preferences;
  refreshToken?: number;
  onOpenTransaction?: (tx: TransactionRow) => void;
}> = ({ accountId, preferences, refreshToken = 0, onOpenTransaction }) => {
  const { isDark } = useTheme();
  const [reviewMode] = useReviewMode();
  const [wallets, setWallets] = useState<WalletBalance[]>([]);
  const [catDetails, setCatDetails] = useState<CategoryDetail[]>([]);
  const [totalCombined, setTotalCombined] = useState(0);

  // Selected wallet detail / transactions sub-page
  const [selectedWalletName, setSelectedWalletName] = useState<string | null>(null);
  const [walletView, setWalletView] = useState<"detail" | "transactions">("detail");
  const [walletTxs, setWalletTxs] = useState<TransactionRow[]>([]);
  const [txLoading, setTxLoading] = useState(false);

  // Adjust balance state
  const [adjustOpen, setAdjustOpen] = useState(false);
  const [adjustVal, setAdjustVal] = useState("");
  const [adjustMemo, setAdjustMemo] = useState("");
  const [adjustBusy, setAdjustBusy] = useState(false);

  // Wallet "Lihat Semua" period & search state (mirrors Dashboard)
  const [periodMode, setPeriodMode] = useState<PeriodMode>("Monthly");
  const [activeMonth, setActiveMonth] = useState<string>(() => currentMonthKey());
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

  const [txSearch, setTxSearch] = useState("");
  const [txTypeFilter, setTxTypeFilter] = useState("Semua");
  const [periodTxs, setPeriodTxs] = useState<TransactionRow[]>([]);
  const [periodLoading, setPeriodLoading] = useState(false);

  // Add / Customize Wallet Page state
  const [editorMode, setEditorMode] = useState<"closed" | "create" | "edit">("closed");
  const [editingWallet, setEditingWallet] = useState<WalletBalance | null>(null);
  const [wName, setWName] = useState("");
  const [wInitBal, setWInitBal] = useState("0");
  const [wActive, setWActive] = useState(true);
  const [wColor, setWColor] = useState("#0F766E");
  const [wIcon, setWIcon] = useState("wallet");
  const [editorDirty, setEditorDirty] = useState(false);

  const [error, setError] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);

  const dateLocale = preferences?.language === "en" ? "en-US" : "id-ID";
  const incomeColor = preferences?.income_color || "#059669";
  const expenseColor = preferences?.expense_color || "#DC2626";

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
        firstDayOfWeek:
          preferences?.first_day_of_week === "Sunday" ? "Sunday" : "Monday",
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

  // Push history entry for subpages and handle Android Back button
  useEffect(() => {
    if (editorMode !== "closed" || selectedWalletName) {
      try {
        window.history.pushState({ mcWalletSub: true }, "");
      } catch {
        // ignore
      }
    }
  }, [editorMode, selectedWalletName, walletView]);

  useEffect(() => {
    const onBack = (e: Event) => {
      if (editorMode !== "closed") {
        e.preventDefault();
        closeEditorWithConfirm();
        return;
      }
      if (selectedWalletName && walletView === "transactions") {
        e.preventDefault();
        setWalletView("detail");
        return;
      }
      if (selectedWalletName) {
        e.preventDefault();
        setSelectedWalletName(null);
      }
    };
    window.addEventListener("mc-back", onBack);
    return () => window.removeEventListener("mc-back", onBack);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editorMode, selectedWalletName, walletView, editorDirty, wName, wInitBal, wColor, wIcon]);

  useEffect(() => {
    if (!periodMenuOpen) return;
    const onOutside = (e: MouseEvent) => {
      if (
        periodMenuRef.current &&
        !periodMenuRef.current.contains(e.target as Node)
      ) {
        setPeriodMenuOpen(false);
      }
    };
    document.addEventListener("mousedown", onOutside);
    return () => document.removeEventListener("mousedown", onOutside);
  }, [periodMenuOpen]);

  // Persist create-wallet draft in localStorage while editing
  useEffect(() => {
    if (editorMode !== "create") return;
    if (!wName.trim() && wInitBal === "0" && wColor === "#0F766E" && wIcon === "wallet") {
      try {
        localStorage.removeItem(WALLET_CREATE_DRAFT_KEY);
      } catch {
        // ignore
      }
      return;
    }
    try {
      localStorage.setItem(
        WALLET_CREATE_DRAFT_KEY,
        JSON.stringify({ name: wName, initialBalance: wInitBal, color: wColor, icon: wIcon })
      );
    } catch {
      // ignore
    }
  }, [editorMode, wName, wInitBal, wColor, wIcon]);

  const closeEditorWithConfirm = () => {
    const isCreateDirty =
      editorMode === "create" &&
      (Boolean(wName.trim()) || wInitBal !== "0" || wColor !== "#0F766E" || wIcon !== "wallet");
    if (!confirmIfDirty(editorDirty || isCreateDirty)) return;
    if (editorMode === "create") {
      try {
        localStorage.removeItem(WALLET_CREATE_DRAFT_KEY);
      } catch {
        // ignore
      }
    }
    setEditorDirty(false);
    setEditorMode("closed");
  };

  const loadAll = async () => {
    setError(null);
    try {
      const qs =
        accountId !== undefined && accountId !== null
          ? `?account_id=${encodeURIComponent(String(accountId))}`
          : "";
      const [wRes, cRes] = await Promise.all([
        apiFetch<{ items: WalletBalance[]; total_combined_balance: number }>(
          `/api/wallets${qs}`
        ),
        fetchCategoryDetails().catch(() => null),
      ]);
      setWallets(wRes.items);
      setTotalCombined(wRes.total_combined_balance);
      if (cRes) setCatDetails(cRes.details);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Gagal memuat data dompet.");
    }
  };

  const loadWalletTransactions = async (walletName: string) => {
    setTxLoading(true);
    try {
      const params = new URLSearchParams({ wallet: walletName, limit: "2000" });
      if (accountId !== undefined && accountId !== null) {
        params.set("account_id", String(accountId));
      }
      const res = await apiFetch<{ items: TransactionRow[] }>(
        `/api/transactions?${params.toString()}`
      );
      setWalletTxs(res.items);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Gagal memuat transaksi dompet.");
    } finally {
      setTxLoading(false);
    }
  };

  const loadPeriodWalletTransactions = async (walletName: string) => {
    setPeriodLoading(true);
    try {
      const params = new URLSearchParams({ wallet: walletName, limit: "2000" });
      if (periodWindow.startDt && periodWindow.endDt) {
        params.set("start_dt", periodWindow.startDt);
        params.set("end_dt", periodWindow.endDt);
      }
      if (txTypeFilter !== "Semua") params.set("tx_type", txTypeFilter);
      if (txSearch.trim()) params.set("search_memo", txSearch.trim());
      if (accountId !== undefined && accountId !== null) {
        params.set("account_id", String(accountId));
      }
      const res = await apiFetch<{ items: TransactionRow[] }>(
        `/api/transactions?${params.toString()}`
      );
      setPeriodTxs(res.items);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Gagal memuat transaksi dompet.");
    } finally {
      setPeriodLoading(false);
    }
  };

  useEffect(() => {
    setSelectedWalletName(null);
    loadAll();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [accountId]);

  useEffect(() => {
    loadAll();
    if (selectedWalletName) {
      loadWalletTransactions(selectedWalletName);
      if (walletView === "transactions") {
        loadPeriodWalletTransactions(selectedWalletName);
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [refreshToken]);

  useEffect(() => {
    if (reviewMode && editorMode === "closed") {
      openCreateEditor();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reviewMode]);

  useEffect(() => {
    if (selectedWalletName) {
      loadWalletTransactions(selectedWalletName);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedWalletName]);

  useEffect(() => {
    if (selectedWalletName && walletView === "transactions") {
      loadPeriodWalletTransactions(selectedWalletName);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    selectedWalletName,
    walletView,
    periodMode,
    activeMonth,
    anchorDate,
    anchorQuarter.year,
    anchorQuarter.q,
    anchorYear,
    customRange.start,
    customRange.end,
    txTypeFilter,
    preferences?.first_day_of_month,
    preferences?.first_day_of_week,
  ]);

  const handleSelectWallet = (w: WalletBalance) => {
    setSelectedWalletName(w.name);
    setWalletView("detail");
    setAdjustOpen(false);
    setTxSearch("");
    setTxTypeFilter("Semua");
  };

  const openCreateEditor = () => {
    setEditorMode("create");
    setEditingWallet(null);
    setWActive(true);
    setEditorDirty(false);
    try {
      const raw = localStorage.getItem(WALLET_CREATE_DRAFT_KEY);
      if (raw) {
        const d = JSON.parse(raw);
        setWName(d.name || "");
        setWInitBal(d.initialBalance || "0");
        setWColor(d.color || "#0F766E");
        setWIcon(d.icon || "wallet");
        return;
      }
    } catch {
      // ignore
    }
    setWName("");
    setWInitBal("0");
    setWColor("#0F766E");
    setWIcon("wallet");
  };

  const openEditEditor = (w: WalletBalance) => {
    setEditorMode("edit");
    setEditingWallet(w);
    setWName(w.name);
    setWInitBal(String(w.initial_balance));
    setWActive(w.is_active);
    setWColor(w.color || "#0F766E");
    setWIcon(w.icon || "wallet");
    setEditorDirty(false);
  };

  const handleSaveWalletForm = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setMsg(null);
    try {
      const normalizedHex = parseHexColor(wColor);
      if (!normalizedHex) {
        setError("Kode warna Hex tidak valid. Gunakan format 6 digit seperti #FF5733.");
        return;
      }
      if (editorMode === "create") {
        if (!wName.trim()) {
          setError("Nama dompet wajib diisi.");
          return;
        }
        await createWallet(wName.trim(), parseFloat(wInitBal) || 0, normalizedHex, wIcon, {
          account_id: accountId || 1,
        });
        try {
          localStorage.removeItem(WALLET_CREATE_DRAFT_KEY);
        } catch {
          // ignore
        }
        setMsg(`Dompet "${wName.trim()}" berhasil ditambahkan.`);
      } else if (editorMode === "edit" && editingWallet) {
        await updateWallet(editingWallet.id, {
          initial_balance: parseFloat(wInitBal) || 0,
          is_active: wActive,
          color: normalizedHex,
          icon: wIcon,
        });
        setMsg(`Tampilan & saldo awal dompet "${editingWallet.name}" disimpan.`);
      }
      setEditorDirty(false);
      setEditorMode("closed");
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Gagal menyimpan dompet.");
    }
  };

  const handleDeleteWallet = async (w: WalletBalance) => {
    setError(null);
    setMsg(null);
    try {
      await deleteWallet(w.id);
      if (selectedWalletName === w.name) setSelectedWalletName(null);
      if (editingWallet?.id === w.id) setEditorMode("closed");
      setMsg(`Dompet "${w.name}" dihapus.`);
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Gagal menghapus dompet.");
    }
  };

  const activeWalletsCount = wallets.filter((w) => w.is_active).length;
  const totalAllIn = wallets.reduce((acc, w) => acc + (w.total_in || 0), 0);
  const totalAllOut = wallets.reduce((acc, w) => acc + (w.total_out || 0), 0);
  const selectedWalletObj = wallets.find((w) => w.name === selectedWalletName) || null;

  const catStyleMap = useMemo(() => {
    const map = new Map<string, CategoryDetail>();
    for (const c of catDetails) map.set(c.name, c);
    return map;
  }, [catDetails]);

  const walletDetailStats = useMemo(() => {
    let incomeCount = 0;
    let expenseCount = 0;
    let transferCount = 0;
    const byCat = new Map<
      string,
      { category: string; count: number; total: number }
    >();
    for (const t of walletTxs) {
      if (t.type === "Income") incomeCount += 1;
      else if (t.type === "Expense") expenseCount += 1;
      else if (t.type === "Transfer") transferCount += 1;

      const catName = t.category || "Others";
      const eff = t.wallet_effect ?? t.amount;
      const cur = byCat.get(catName) || { category: catName, count: 0, total: 0 };
      cur.count += 1;
      cur.total += eff;
      byCat.set(catName, cur);
    }
    const categoryList = Array.from(byCat.values()).sort(
      (a, b) => Math.abs(b.total) - Math.abs(a.total)
    );
    return { incomeCount, expenseCount, transferCount, categoryList };
  }, [walletTxs]);

  const periodOverview = useMemo(() => {
    let totalIn = 0;
    let totalOut = 0;
    for (const t of periodTxs) {
      const eff = t.wallet_effect ?? t.amount;
      if (eff > 0) totalIn += eff;
      else if (eff < 0) totalOut += Math.abs(eff);
    }
    return { totalIn, totalOut, net: totalIn - totalOut };
  }, [periodTxs]);

  const groupedPeriodByDay = useMemo(() => {
    const groups: { dayKey: string; items: TransactionRow[]; net: number }[] = [];
    const indexByDay = new Map<string, number>();
    for (const t of periodTxs) {
      const dayKey = String(t.timestamp).slice(0, 10);
      let idx = indexByDay.get(dayKey);
      if (idx === undefined) {
        idx = groups.length;
        indexByDay.set(dayKey, idx);
        groups.push({ dayKey, items: [], net: 0 });
      }
      groups[idx].items.push(t);
      groups[idx].net += t.wallet_effect ?? t.amount;
    }
    return groups;
  }, [periodTxs]);

  const stepPeriod = (delta: -1 | 1) => {
    if (periodMode === "Daily") {
      setAnchorDate((d) => addDaysIso(d, delta));
    } else if (periodMode === "Weekly") {
      setAnchorDate((d) => addDaysIso(d, delta * 7));
    } else if (periodMode === "Monthly") {
      setActiveMonth((m) => stepMonthKey(m, delta));
    } else if (periodMode === "Quarterly") {
      setAnchorQuarter((cur) => {
        let q = cur.q + delta;
        let year = cur.year;
        if (q < 1) {
          q = 4;
          year -= 1;
        } else if (q > 4) {
          q = 1;
          year += 1;
        }
        return { year, q };
      });
    } else if (periodMode === "Yearly") {
      setAnchorYear((y) => y + delta);
    }
  };

  const resetPeriodToCurrent = () => {
    const now = new Date();
    setAnchorDate(toIsoDateLocal(now));
    setActiveMonth(currentMonthKey());
    setAnchorQuarter({
      year: now.getFullYear(),
      q: Math.floor(now.getMonth() / 3) + 1,
    });
    setAnchorYear(now.getFullYear());
  };

  const openCustomModal = () => {
    setDraftStart(customRange.start);
    setDraftEnd(customRange.end);
    setCustomErr(null);
    setPeriodMenuOpen(false);
    setCustomModalOpen(true);
  };

  const applyCustomModal = (e: React.FormEvent) => {
    e.preventDefault();
    if (!draftStart || !draftEnd) {
      setCustomErr("Start date dan End date wajib diisi.");
      return;
    }
    if (draftStart > draftEnd) {
      setCustomErr("Start date tidak boleh lebih besar dari End date.");
      return;
    }
    setCustomRange({ start: draftStart, end: draftEnd });
    setPeriodMode("Custom");
    setCustomModalOpen(false);
  };

  const handleAdjustBalanceSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedWalletObj) return;
    const targetBal = parseFloat(adjustVal);
    if (Number.isNaN(targetBal)) {
      setError("Masukkan angka saldo baru yang valid.");
      return;
    }
    const diff = targetBal - selectedWalletObj.balance;
    if (Math.abs(diff) < 0.01) {
      setAdjustOpen(false);
      return;
    }
    setAdjustBusy(true);
    setError(null);
    setMsg(null);
    try {
      await postTransactionIdempotent(
        {
          timestamp: formatNowDisplay(),
          type: diff > 0 ? "Income" : "Expense",
          category: "Adjustment",
          amount: Math.abs(diff),
          currency: "IDR",
          memo: adjustMemo.trim() || "Balance adjustment",
          wallet_raw: selectedWalletObj.name,
        },
        `Adjust ${selectedWalletObj.name}: ${targetBal}`
      );
      setAdjustOpen(false);
      setAdjustMemo("");
      setMsg(
        `Saldo ${selectedWalletObj.name} disesuaikan ke ${formatIDR(targetBal)} (transaksi adjustment ${formatIDR(diff, true)} dicatat).`
      );
      await loadAll();
      await loadWalletTransactions(selectedWalletObj.name);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Gagal menyesuaikan saldo.");
    } finally {
      setAdjustBusy(false);
    }
  };

  /* -------------------- Page: Add / Customize Wallet -------------------- */
  if (editorMode !== "closed") {
    return (
      <div className="mx-auto max-w-4xl space-y-4">
        <button
          type="button"
          onClick={closeEditorWithConfirm}
          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
        >
          <ArrowLeft className="h-4 w-4" />
          Kembali
        </button>

        {error && (
          <div className="rounded-lg border border-red-300 bg-red-50 px-4 py-3 text-sm font-medium text-red-800">
            {error}
          </div>
        )}

        <form
          onSubmit={handleSaveWalletForm}
          className="space-y-4 rounded-xl border border-slate-200 bg-white p-5 shadow-sm"
        >
          <div className="flex items-center justify-between">
            <h3 className="text-base font-bold text-slate-900">
              {editorMode === "create"
                ? "Tambah Dompet Baru"
                : `Kustomisasi Dompet: ${editingWallet?.name}`}
            </h3>
          </div>

          <div className="grid grid-cols-1 gap-5 lg:grid-cols-3">
            <div className="space-y-3">
              <div
                className="rounded-xl border p-4 shadow-sm"
                style={cardSurfaceStyle(wColor, false, isDark)}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-semibold uppercase tracking-wide text-slate-600">
                    Pratinjau Kartu Dompet
                  </span>
                  <span
                    className="rounded-full px-2 py-0.5 font-mono text-[10px] font-bold text-white"
                    style={{ backgroundColor: parseHexColor(wColor) || "#0F766E" }}
                  >
                    {parseHexColor(wColor) || "#0F766E"}
                  </span>
                </div>
                <div className="mt-2.5 flex items-center gap-3">
                  <div
                    className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-white shadow-md"
                    style={{ backgroundColor: parseHexColor(wColor) || "#0F766E" }}
                  >
                    <WalletIcon icon={wIcon} className="h-5 w-5" />
                  </div>
                  <div className="min-w-0">
                    <div className="truncate text-sm font-bold text-slate-900">
                      {wName || "Nama Dompet"}
                    </div>
                    <div className="text-xs font-bold text-slate-700">
                      {formatIDR(
                        editorMode === "edit" && editingWallet
                          ? editingWallet.balance -
                              editingWallet.initial_balance +
                              (parseFloat(wInitBal) || 0)
                          : parseFloat(wInitBal) || 0
                      )}
                    </div>
                  </div>
                </div>
              </div>

              {editorMode === "create" && (
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-700">
                    Nama Dompet
                  </label>
                  <input
                    value={wName}
                    onChange={(e) => setWName(e.target.value)}
                    placeholder="Mis. OVO, Mandiri, Dana, Tabungan"
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                    required
                  />
                </div>
              )}

              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700">
                  Saldo Awal (IDR)
                </label>
                <input
                  type="number"
                  step="any"
                  value={wInitBal}
                  onChange={(e) => {
                    setWInitBal(e.target.value);
                    setEditorDirty(true);
                  }}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>

              {editorMode === "edit" && (
                <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-semibold text-slate-700">
                  <input
                    type="checkbox"
                    checked={wActive}
                    onChange={(e) => {
                      setWActive(e.target.checked);
                      setEditorDirty(true);
                    }}
                    className="h-4 w-4 rounded border-slate-300 text-teal-700"
                  />
                  Dompet Aktif (hitung ke Total Saldo Gabungan)
                </label>
              )}
            </div>

            <div>
              <ColorPickerPanel
                label="Pilih Warna Dompet"
                value={wColor}
                onChange={(hex) => {
                  setWColor(hex);
                  setEditorDirty(true);
                }}
              />
            </div>

            <div className="space-y-2">
              <label className="block text-xs font-semibold text-slate-700">
                Pilih Template Icon ({WALLET_ICON_TEMPLATES.length} pilihan)
              </label>
              <div className="grid grid-cols-3 gap-2">
                {WALLET_ICON_TEMPLATES.map(({ id, label, Icon }) => {
                  const selected = wIcon === id;
                  const safeAccent = parseHexColor(wColor) || "#0F766E";
                  return (
                    <button
                      key={id}
                      type="button"
                      onClick={() => {
                        setWIcon(id);
                        setEditorDirty(true);
                      }}
                      className={`flex flex-col items-center gap-1 rounded-lg border p-2 text-[11px] font-semibold transition ${
                        selected
                          ? "bg-slate-50 text-slate-900 shadow-sm"
                          : "border-slate-200 bg-white text-slate-700 hover:border-slate-300"
                      }`}
                      style={
                        selected
                          ? {
                              borderColor: safeAccent,
                              backgroundColor: hexToRgba(safeAccent, 0.08),
                              boxShadow: `0 0 0 1px ${safeAccent}`,
                            }
                          : undefined
                      }
                    >
                      <span
                        className="flex h-7 w-7 items-center justify-center rounded-md transition"
                        style={
                          selected
                            ? { backgroundColor: safeAccent, color: "#FFFFFF" }
                            : {
                                backgroundColor: hexToRgba(safeAccent, 0.14),
                                color: safeAccent,
                              }
                        }
                      >
                        <Icon className="h-4 w-4" />
                      </span>
                      <span className="truncate">{label}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 pt-3">
            <div>
              {editorMode === "edit" && editingWallet && (
                <button
                  type="button"
                  onClick={() => handleDeleteWallet(editingWallet)}
                  className="inline-flex items-center gap-1 rounded-lg border border-red-300 bg-red-50 px-3 py-2 text-xs font-semibold text-red-700 hover:bg-red-100"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  Hapus Dompet
                </button>
              )}
            </div>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={closeEditorWithConfirm}
                className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
              >
                Batal
              </button>
              <button
                type="submit"
                className="rounded-lg bg-teal-700 px-5 py-2 text-xs font-semibold text-white hover:bg-teal-800"
              >
                Simpan Dompet
              </button>
            </div>
          </div>
        </form>
      </div>
    );
  }

  /* -------------------- Page: Wallet "Lihat Semua" (Dashboard-like) -------------------- */
  if (selectedWalletObj && walletView === "transactions") {
    const accent = selectedWalletObj.color || "#0F766E";
    return (
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => setWalletView("detail")}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
          >
            <ArrowLeft className="h-4 w-4" />
            Kembali ke Detail {selectedWalletObj.name}
          </button>

          <div className="flex items-center gap-2">
            <span
              className="flex h-7 w-7 items-center justify-center rounded-lg text-white"
              style={{ backgroundColor: accent }}
            >
              <WalletIcon icon={selectedWalletObj.icon} className="h-4 w-4" />
            </span>
            <select
              value={selectedWalletObj.name}
              onChange={(e) => {
                setSelectedWalletName(e.target.value);
                setTxSearch("");
              }}
              aria-label="Ganti dompet"
              className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-bold text-slate-800"
            >
              {wallets.map((w) => (
                <option key={w.id} value={w.name}>
                  {w.name}
                </option>
              ))}
            </select>
          </div>
        </div>

        {/* Period Stepper & Mode Filter (identical pattern to Dashboard) */}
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
        </div>

        {/* Overview Card for this Wallet */}
        <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-base font-bold text-slate-900">
                Overview · {selectedWalletObj.name}
              </h2>
              <p className="text-[11px] text-slate-500">{periodWindow.label}</p>
            </div>
            <div className="text-right">
              <div className="text-[10px] font-semibold uppercase tracking-wide text-slate-500">
                Saldo Saat Ini
              </div>
              <div className="text-sm font-extrabold text-slate-900">
                {formatIDR(selectedWalletObj.balance)}
              </div>
            </div>
          </div>
          <div className="space-y-1.5 text-sm">
            <div className="flex items-center justify-between">
              <span className="text-slate-600">Masuk</span>
              <span className="font-bold" style={{ color: incomeColor }}>
                {formatIDR(periodOverview.totalIn)}
              </span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-slate-600">Keluar</span>
              <span className="font-bold" style={{ color: expenseColor }}>
                {formatIDR(-periodOverview.totalOut)}
              </span>
            </div>
            <div className="flex items-center justify-between border-t border-slate-100 pt-2">
              <span className="font-semibold text-slate-700">Total</span>
              <span className="font-extrabold text-slate-900">
                {formatIDR(periodOverview.net)}
              </span>
            </div>
          </div>
        </div>

        {/* Search & Type Filter */}
        <div className="flex flex-wrap items-center gap-2 rounded-xl border border-slate-200 bg-white p-3 shadow-sm">
          <div className="relative min-w-[12rem] flex-1">
            <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-slate-400" />
            <input
              value={txSearch}
              onChange={(e) => setTxSearch(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  loadPeriodWalletTransactions(selectedWalletObj.name);
                }
              }}
              placeholder="Cari memo atau catatan..."
              className="w-full rounded-lg border border-slate-300 py-1.5 pl-8 pr-3 text-sm"
            />
          </div>
          <select
            value={txTypeFilter}
            onChange={(e) => setTxTypeFilter(e.target.value)}
            className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-sm"
          >
            <option value="Semua">Semua Tipe</option>
            <option value="Expense">Expense</option>
            <option value="Income">Income</option>
            <option value="Transfer">Transfer</option>
          </select>
          <button
            type="button"
            onClick={() => loadPeriodWalletTransactions(selectedWalletObj.name)}
            className="rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-800"
          >
            Terapkan
          </button>
        </div>

        {/* Daily Grouped Cards */}
        {periodLoading ? (
          <div className="rounded-xl border border-slate-200 bg-white py-10 text-center text-xs text-slate-500">
            Memuat transaksi...
          </div>
        ) : groupedPeriodByDay.length === 0 ? (
          <div className="rounded-xl border border-slate-200 bg-white py-10 text-center text-xs text-slate-500 shadow-sm">
            Belum ada transaksi pada dompet {selectedWalletObj.name} untuk periode{" "}
            {periodWindow.label}.
          </div>
        ) : (
          <div className="space-y-4">
            {groupedPeriodByDay.map((group) => {
              const { dayNum, weekday, monthYear } = formatDayHeader(
                group.dayKey,
                dateLocale
              );
              return (
                <section
                  key={group.dayKey}
                  className="overflow-hidden rounded-2xl border border-slate-300 bg-white shadow-sm"
                >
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

                  <div className="divide-y divide-slate-100">
                    {group.items.map((t) => {
                      const displayAmt = t.wallet_effect ?? t.amount;
                      const catObj = catStyleMap.get(t.category);
                      const iconBg =
                        t.type === "Transfer"
                          ? "#0284C7"
                          : catObj?.color || "#0F766E";
                      const primaryBase = t.memo?.trim()
                        ? t.memo.trim()
                        : t.category;
                      const primaryTitle = t.subcategory
                        ? `${primaryBase} · ${t.subcategory}`
                        : primaryBase;
                      const timePart = t.date_display.includes(",")
                        ? t.date_display.split(",").slice(1).join(",").trim()
                        : t.date_display;
                      const amtColor =
                        displayAmt < 0 ? expenseColor : incomeColor;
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
                                  icon={catObj?.icon || "tag"}
                                  className="h-4 w-4"
                                />
                              )}
                            </span>
                            <div className="min-w-0 flex-1">
                              <div className="truncate text-sm font-bold text-slate-900">
                                {primaryTitle}
                              </div>
                              <div className="truncate text-xs text-slate-500">
                                {t.wallet_direction || t.type} · {t.wallet_raw}
                              </div>
                            </div>
                          </div>
                          <div className="shrink-0 text-right">
                            <div
                              className="text-sm font-bold"
                              style={{ color: amtColor }}
                            >
                              {formatIDR(displayAmt)}
                            </div>
                            <div className="text-[11px] text-slate-500">
                              {timePart}
                            </div>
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

        {/* Custom Date Range Modal */}
        {customModalOpen && (
          <div
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4"
            onClick={() => setCustomModalOpen(false)}
          >
            <form
              onSubmit={applyCustomModal}
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-sm space-y-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-2xl"
            >
              <div className="flex items-center justify-between">
                <h3 className="text-base font-bold text-slate-900">
                  Pilih Rentang Waktu
                </h3>
                <button
                  type="button"
                  onClick={() => setCustomModalOpen(false)}
                  aria-label="Tutup"
                  className="rounded-lg p-1 text-slate-500 hover:bg-slate-100"
                >
                  <X className="h-4 w-4" />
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
                  Terapkan
                </button>
              </div>
            </form>
          </div>
        )}
      </div>
    );
  }

  /* -------------------- Page: Wallet Detail -------------------- */
  if (selectedWalletObj) {
    const accent = selectedWalletObj.color || "#0F766E";
    return (
      <div className="mx-auto max-w-3xl space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => setSelectedWalletName(null)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
          >
            <ArrowLeft className="h-4 w-4" />
            Kembali
          </button>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => {
                setAdjustVal(String(selectedWalletObj.balance));
                setAdjustMemo("");
                setAdjustOpen((v) => !v);
              }}
              className="inline-flex items-center gap-1.5 rounded-lg bg-teal-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-teal-800"
            >
              <Scale className="h-3.5 w-3.5" />
              Adjust Balance
            </button>
            <button
              type="button"
              onClick={() => openEditEditor(selectedWalletObj)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100"
            >
              <Palette className="h-3.5 w-3.5" />
              Kustomisasi
            </button>
          </div>
        </div>

        {error && (
          <div className="rounded-lg border border-red-300 bg-red-50 px-4 py-3 text-sm font-medium text-red-800">
            {error}
          </div>
        )}
        {msg && (
          <div className="rounded-lg border border-emerald-300 bg-emerald-50 px-4 py-3 text-sm font-medium text-emerald-800">
            {msg}
          </div>
        )}

        {/* Wallet Header Card with Switcher */}
        <div
          className="rounded-2xl border p-5 shadow-sm"
          style={cardSurfaceStyle(accent, false, isDark)}
        >
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="flex items-center gap-3">
              <div
                className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl text-white shadow-sm"
                style={{ backgroundColor: accent }}
              >
                <WalletIcon icon={selectedWalletObj.icon} className="h-6 w-6" />
              </div>
              <div>
                <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                  Dompet Aktif
                </div>
                <select
                  value={selectedWalletObj.name}
                  onChange={(e) => {
                    setSelectedWalletName(e.target.value);
                    setAdjustOpen(false);
                  }}
                  aria-label="Ganti dompet"
                  className="mt-0.5 rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-base font-extrabold text-slate-900"
                >
                  {wallets.map((w) => (
                    <option key={w.id} value={w.name}>
                      {w.name}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="text-right">
              <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                Total Balance
              </div>
              <div
                className={`text-2xl font-black ${
                  selectedWalletObj.balance >= 0 ? "text-slate-900" : "text-red-700"
                }`}
              >
                {formatIDR(selectedWalletObj.balance)}
              </div>
            </div>
          </div>

          <div className="mt-4 grid grid-cols-3 gap-2 border-t border-slate-200/70 pt-3 text-center">
            <div className="rounded-lg bg-white/80 p-2">
              <div className="text-[11px] font-semibold text-slate-500">Masuk</div>
              <div className="text-base font-extrabold text-emerald-700">
                {walletDetailStats.incomeCount}
              </div>
            </div>
            <div className="rounded-lg bg-white/80 p-2">
              <div className="text-[11px] font-semibold text-slate-500">Keluar</div>
              <div className="text-base font-extrabold text-red-700">
                {walletDetailStats.expenseCount}
              </div>
            </div>
            <div className="rounded-lg bg-white/80 p-2">
              <div className="text-[11px] font-semibold text-slate-500">Transfer</div>
              <div className="text-base font-extrabold text-sky-700">
                {walletDetailStats.transferCount}
              </div>
            </div>
          </div>
        </div>

        {/* Adjust Balance Form */}
        {adjustOpen && (
          <form
            onSubmit={handleAdjustBalanceSubmit}
            className="space-y-3 rounded-xl border border-teal-300 bg-white p-4 shadow-sm"
          >
            <div>
              <h3 className="text-sm font-bold text-slate-900">
                Adjust Balance · {selectedWalletObj.name}
              </h3>
              <p className="text-xs text-slate-500">
                Saldo saat ini {formatIDR(selectedWalletObj.balance)}. Selisih akan
                otomatis dicatat sebagai transaksi Adjustment.
              </p>
            </div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700">
                  Saldo Baru (IDR)
                </label>
                <input
                  type="number"
                  step="any"
                  value={adjustVal}
                  onChange={(e) => setAdjustVal(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-bold"
                  required
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700">
                  Catatan (Opsional)
                </label>
                <input
                  value={adjustMemo}
                  onChange={(e) => setAdjustMemo(e.target.value)}
                  placeholder="Balance adjustment"
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setAdjustOpen(false)}
                className="rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700"
              >
                Batal
              </button>
              <button
                type="submit"
                disabled={adjustBusy}
                className="rounded-lg bg-teal-700 px-4 py-2 text-xs font-semibold text-white hover:bg-teal-800 disabled:opacity-60"
              >
                {adjustBusy ? "Menyimpan..." : "Simpan Adjustment"}
              </button>
            </div>
          </form>
        )}

        {/* Category Summary List + "Lihat Semua" */}
        <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
          <div className="flex items-center justify-between border-b border-slate-100 px-4 py-3">
            <div>
              <h3 className="text-sm font-bold text-slate-900">
                Ringkasan Kategori ({walletDetailStats.categoryList.length})
              </h3>
              <p className="text-[11px] text-slate-500">
                Total saldo dompet: {formatIDR(selectedWalletObj.balance)}
              </p>
            </div>
            <button
              type="button"
              onClick={() => setWalletView("transactions")}
              className="inline-flex items-center gap-1 rounded-lg bg-slate-900 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-slate-800"
            >
              <span>Lihat Semua</span>
              <ChevronRight className="h-3.5 w-3.5" />
            </button>
          </div>

          {txLoading ? (
            <div className="py-8 text-center text-xs text-slate-500">
              Memuat ringkasan transaksi...
            </div>
          ) : walletDetailStats.categoryList.length === 0 ? (
            <div className="py-8 text-center text-xs text-slate-500">
              Belum ada transaksi pada dompet ini.
            </div>
          ) : (
            <div className="divide-y divide-slate-100">
              {walletDetailStats.categoryList.map((row) => {
                const catObj = catStyleMap.get(row.category);
                const cColor =
                  row.category === "Transfer"
                    ? "#0284C7"
                    : catObj?.color || "#0F766E";
                return (
                  <div
                    key={row.category}
                    className="flex items-center justify-between gap-3 px-4 py-3"
                  >
                    <div className="flex min-w-0 items-center gap-3">
                      <span
                        className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-white"
                        style={{ backgroundColor: cColor }}
                      >
                        {row.category === "Transfer" ? (
                          <ArrowLeftRight className="h-4 w-4" />
                        ) : (
                          <CategoryIcon
                            icon={catObj?.icon || "tag"}
                            className="h-4 w-4"
                          />
                        )}
                      </span>
                      <div className="min-w-0">
                        <div className="truncate text-sm font-bold text-slate-900">
                          {row.category}
                        </div>
                        <div className="text-xs text-slate-500">
                          {row.count} transaksi
                        </div>
                      </div>
                    </div>
                    <div
                      className="text-sm font-extrabold"
                      style={{
                        color:
                          row.total > 0
                            ? incomeColor
                            : row.total < 0
                            ? expenseColor
                            : undefined,
                      }}
                    >
                      {formatIDR(row.total)}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Header & Summary KPIs */}
      <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h2 className="text-lg font-bold text-slate-900">
              Dashboard Dompet & Kustomisasi
            </h2>
            <p className="text-xs text-slate-600">
              Klik salah satu kartu dompet untuk melihat semua transaksi di dalamnya, atau klik <strong>Kustomisasi</strong> untuk memilih warna &amp; template icon unik.
            </p>
          </div>
          <button
            onClick={openCreateEditor}
            className="inline-flex items-center gap-1.5 rounded-lg bg-teal-700 px-4 py-2 text-xs font-semibold text-white hover:bg-teal-800"
          >
            <Plus className="h-4 w-4" />
            Tambah Dompet Baru
          </button>
        </div>

        <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-4">
          <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
            <div className="text-xs font-semibold text-slate-600">Total Saldo Gabungan</div>
            <div className="mt-1 text-xl font-bold text-slate-900">
              {formatIDR(totalCombined)}
            </div>
          </div>
          <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
            <div className="text-xs font-semibold text-slate-600">Dompet Terdaftar</div>
            <div className="mt-1 text-xl font-bold text-teal-800">
              {activeWalletsCount} Aktif / {wallets.length} Total
            </div>
          </div>
          <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
            <div className="flex items-center gap-1 text-xs font-semibold text-slate-600">
              <ArrowUpRight className="h-3.5 w-3.5 text-emerald-700" />
              Total Dana Masuk
            </div>
            <div className="mt-1 text-xl font-bold text-emerald-700">
              {formatIDR(totalAllIn)}
            </div>
          </div>
          <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
            <div className="flex items-center gap-1 text-xs font-semibold text-slate-600">
              <ArrowDownRight className="h-3.5 w-3.5 text-red-700" />
              Total Dana Keluar
            </div>
            <div className="mt-1 text-xl font-bold text-red-700">
              {formatIDR(totalAllOut)}
            </div>
          </div>
        </div>
      </div>

      {error && (
        <div className="rounded-lg border border-red-300 bg-red-50 px-4 py-3 text-sm font-medium text-red-800">
          {error}
        </div>
      )}
      {msg && (
        <div className="rounded-lg border border-emerald-300 bg-emerald-50 px-4 py-3 text-sm font-medium text-emerald-800">
          {msg}
        </div>
      )}

      {/* Create / Customize Wallet Panel */}
      {editorMode !== "closed" && (
        <form
          onSubmit={handleSaveWalletForm}
          className="space-y-4 rounded-xl border-2 border-teal-600 bg-white p-5 shadow-md"
        >
          <div className="flex items-center justify-between">
            <h3 className="text-base font-bold text-slate-900">
              {editorMode === "create"
                ? "Tambah Dompet Baru"
                : `Kustomisasi Dompet: ${editingWallet?.name}`}
            </h3>
            <button
              type="button"
              onClick={closeEditorWithConfirm}
              className="rounded p-1 text-slate-500 hover:bg-slate-100"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          <div className="grid grid-cols-1 gap-5 lg:grid-cols-3">
            {/* Left: Fields & Live Preview */}
            <div className="space-y-3">
              {/* Live Preview Card */}
              <div
                className="rounded-xl border p-4 shadow-sm"
                style={cardSurfaceStyle(wColor, false, isDark)}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-semibold uppercase tracking-wide text-slate-600">
                    Pratinjau Kartu Dompet
                  </span>
                  <span
                    className="rounded-full px-2 py-0.5 font-mono text-[10px] font-bold text-white"
                    style={{ backgroundColor: parseHexColor(wColor) || "#0F766E" }}
                  >
                    {parseHexColor(wColor) || "#0F766E"}
                  </span>
                </div>
                <div className="mt-2.5 flex items-center gap-3">
                  <div
                    className="flex h-11 w-11 items-center justify-center rounded-xl text-white shadow-md"
                    style={{ backgroundColor: parseHexColor(wColor) || "#0F766E" }}
                  >
                    <WalletIcon icon={wIcon} className="h-5 w-5" />
                  </div>
                  <div>
                    <div className="text-sm font-bold text-slate-900">
                      {wName || "Nama Dompet"}
                    </div>
                    <div className="text-xs font-bold text-slate-700">
                      {formatIDR(
                        editorMode === "edit" && editingWallet
                          ? editingWallet.balance -
                              editingWallet.initial_balance +
                              (parseFloat(wInitBal) || 0)
                          : parseFloat(wInitBal) || 0
                      )}
                    </div>
                  </div>
                </div>
              </div>

              {editorMode === "create" && (
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-700">
                    Nama Dompet
                  </label>
                  <input
                    value={wName}
                    onChange={(e) => setWName(e.target.value)}
                    placeholder="Mis. OVO, Mandiri, Dana, Tabungan"
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                    required
                  />
                </div>
              )}

              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700">
                  Saldo Awal (IDR)
                </label>
                <input
                  type="number"
                  step="any"
                  value={wInitBal}
                  onChange={(e) => {
                    setWInitBal(e.target.value);
                    setEditorDirty(true);
                  }}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>

              {editorMode === "edit" && (
                <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-semibold text-slate-700">
                  <input
                    type="checkbox"
                    checked={wActive}
                    onChange={(e) => {
                      setWActive(e.target.checked);
                      setEditorDirty(true);
                    }}
                    className="h-4 w-4 rounded border-slate-300 text-teal-700"
                  />
                  Dompet Aktif (hitung ke Total Saldo Gabungan)
                </label>
              )}
            </div>

            {/* Middle: 28 Color Swatches + Editable Hex Input */}
            <div>
              <ColorPickerPanel
                label="Pilih Warna Dompet"
                value={wColor}
                onChange={(hex) => {
                  setWColor(hex);
                  setEditorDirty(true);
                }}
              />
            </div>

            {/* Right: 12 Icon Templates */}
            <div className="space-y-2">
              <label className="block text-xs font-semibold text-slate-700">
                Pilih Template Icon ({WALLET_ICON_TEMPLATES.length} pilihan)
              </label>
              <div className="grid grid-cols-3 gap-2">
                {WALLET_ICON_TEMPLATES.map(({ id, label, Icon }) => {
                  const selected = wIcon === id;
                  const safeAccent = parseHexColor(wColor) || "#0F766E";
                  return (
                    <button
                      key={id}
                      type="button"
                      onClick={() => {
                        setWIcon(id);
                        setEditorDirty(true);
                      }}
                      className={`flex flex-col items-center gap-1 rounded-lg border p-2 text-[11px] font-semibold transition ${
                        selected
                          ? "bg-slate-50 text-slate-900 shadow-sm"
                          : "border-slate-200 bg-white text-slate-700 hover:border-slate-300"
                      }`}
                      style={
                        selected
                          ? {
                              borderColor: safeAccent,
                              backgroundColor: hexToRgba(safeAccent, 0.08),
                              boxShadow: `0 0 0 1px ${safeAccent}`,
                            }
                          : undefined
                      }
                    >
                      <span
                        className="flex h-7 w-7 items-center justify-center rounded-md transition"
                        style={
                          selected
                            ? { backgroundColor: safeAccent, color: "#FFFFFF" }
                            : {
                                backgroundColor: hexToRgba(safeAccent, 0.14),
                                color: safeAccent,
                              }
                        }
                      >
                        <Icon className="h-4 w-4" />
                      </span>
                      <span className="truncate">{label}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 pt-3">
            <div>
              {editorMode === "edit" && editingWallet && (
                <button
                  type="button"
                  onClick={() => handleDeleteWallet(editingWallet)}
                  className="inline-flex items-center gap-1 rounded-lg border border-red-300 bg-red-50 px-3 py-2 text-xs font-semibold text-red-700 hover:bg-red-100"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  Hapus Dompet
                </button>
              )}
            </div>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={closeEditorWithConfirm}
                className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
              >
                Batal
              </button>
              <button
                type="submit"
                className="rounded-lg bg-teal-700 px-5 py-2 text-xs font-semibold text-white hover:bg-teal-800"
              >
                Simpan Dompet
              </button>
            </div>
          </div>
        </form>
      )}

      {/* Interactive Wallet Cards Dashboard Grid */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {wallets.map((w) => {
          const isSelected = selectedWalletName === w.name;
          const accent = w.color || "#0F766E";
          return (
            <div
              key={w.id}
              onClick={() => handleSelectWallet(w)}
              role="button"
              tabIndex={0}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault();
                  handleSelectWallet(w);
                }
              }}
              className={`cursor-pointer rounded-xl border p-4 shadow-sm transition hover:-translate-y-0.5 hover:shadow-md ${
                !w.is_active ? "opacity-70" : ""
              }`}
              style={cardSurfaceStyle(accent, isSelected, isDark)}
            >
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-center gap-3">
                  <div
                    className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-white shadow-sm"
                    style={{ backgroundColor: accent }}
                  >
                    <WalletIcon icon={w.icon} className="h-5 w-5" />
                  </div>
                  <div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <h3 className="text-base font-bold text-slate-900">{w.name}</h3>
                      {!w.is_active && (
                        <span className="rounded-full bg-slate-200 px-2 py-0.5 text-[10px] font-bold text-slate-700">
                          NONAKTIF
                        </span>
                      )}
                    </div>
                    <div className="text-xs text-slate-500">
                      {w.tx_count ?? 0} transaksi · Klik untuk detail
                    </div>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    openEditEditor(w);
                  }}
                  title="Kustomisasi warna, icon & saldo awal"
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-100"
                >
                  <Palette className="h-3.5 w-3.5" />
                  Kustomisasi
                </button>
              </div>

              <div className="mt-4">
                <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                  Saldo Saat Ini
                </div>
                <div
                  className={`text-2xl font-extrabold ${
                    w.balance >= 0 ? "text-slate-900" : "text-red-700"
                  }`}
                >
                  {formatIDR(w.balance)}
                </div>
              </div>

              <div
                className="mt-3 grid grid-cols-3 gap-2 border-t pt-2.5 text-[11px]"
                style={{ borderColor: hexToRgba(accent, 0.25) }}
              >
                <div>
                  <span className="text-slate-500">Awal</span>
                  <div className="font-semibold text-slate-700">
                    {formatIDR(w.initial_balance)}
                  </div>
                </div>
                <div>
                  <span className="text-slate-500">Masuk</span>
                  <div className="font-semibold text-emerald-700">
                    {formatIDR(w.total_in || 0)}
                  </div>
                </div>
                <div>
                  <span className="text-slate-500">Keluar</span>
                  <div className="font-semibold text-red-700">
                    {formatIDR(w.total_out || 0)}
                  </div>
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
};
