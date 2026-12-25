import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowDownRight,
  ArrowLeft,
  ArrowUpRight,
  CalendarRange,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Palette,
  Plus,
  Search,
  Sparkles,
  Tag,
  Trash2,
  X,
} from "lucide-react";
import { CategoryPickerPage } from "../components/CategoryPickerPage";
import { notifyFeedback } from "../lib/feedback";
import {
  CATEGORY_ICON_GROUPS,
  CATEGORY_ICON_TEMPLATES,
  CategoryIcon,
  CategoryIconGroup,
} from "../components/CategoryVisuals";
import { DailyTransactionList } from "../components/DailyTransactionList";
import { stepMonthKey } from "../components/MonthHeaderBar";
import { WalletIcon } from "../components/WalletVisuals";
import {
  cardSurfaceStyle,
  ColorPickerPanel,
  hexToRgba,
  parseHexColor,
} from "../components/ColorPalette";
import {
  apiFetch,
  CategoryDetail,
  createCategory,
  createSubcategoryApi,
  currentMonthKey,
  deleteCategory,
  deleteSubcategoryApi,
  fetchCategoryDetails,
  fetchWallets,
  formatIDR,
  Preferences,
  TransactionRow,
  updateCategoryStyle,
  WalletBalance,
} from "../lib/api";
import {
  addDaysIso,
  PERIOD_MODE_OPTIONS,
  PeriodMode,
  resolvePeriodWindow,
  toIsoDateLocal,
} from "../lib/period";
import { useReviewMode } from "../lib/reviewMode";
import { useTheme } from "../lib/theme";
import { confirmIfDirty } from "../lib/useFormDraft";

const CAT_CREATE_DRAFT_KEY = "lokafin_draft_category_create";

interface CategoryRule {
  id: number;
  keyword: string;
  match_type: string;
  target_category: string;
  target_type: string | null;
  priority: number;
}

const PERIOD_CHIPS = ["Semua", "Bulan Ini", "Bulan Lalu", "30 Hari Terakhir"] as const;

export const CategoriesDashboard: React.FC<{
  accountId?: number | null;
  preferences?: Preferences;
  refreshToken?: number;
  onOpenTransaction?: (tx: TransactionRow) => void;
}> = ({ accountId, preferences, refreshToken = 0, onOpenTransaction }) => {
  const { isDark } = useTheme();
  const [reviewMode] = useReviewMode();
  const [period, setPeriod] = useState<string>("Semua");
  const [categories, setCategories] = useState<CategoryDetail[]>([]);
  const [wallets, setWallets] = useState<WalletBalance[]>([]);
  const [catSearch, setCatSearch] = useState("");
  const [sortBy, setSortBy] = useState<"expense" | "count" | "name">("expense");

  // Selected category detail / transactions sub-page
  const [selectedCatName, setSelectedCatName] = useState<string | null>(null);
  const [catView, setCatView] = useState<"detail" | "transactions">("detail");
  const [catPickerOpen, setCatPickerOpen] = useState(false);
  const [selectedWalletFilter, setSelectedWalletFilter] = useState<string | null>(null);
  const [catTxs, setCatTxs] = useState<TransactionRow[]>([]);
  const [txLoading, setTxLoading] = useState(false);
  const [txSearch, setTxSearch] = useState("");
  const [txTypeFilter, setTxTypeFilter] = useState("Semua");

  // Category "Lihat Semua" period state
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
  const [periodTxs, setPeriodTxs] = useState<TransactionRow[]>([]);
  const [periodLoading, setPeriodLoading] = useState(false);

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

  // Create / Customize Category Editor state
  const [editorMode, setEditorMode] = useState<"closed" | "create" | "edit">("closed");
  const [editingCat, setEditingCat] = useState<CategoryDetail | null>(null);
  const [cName, setCName] = useState("");
  const [cType, setCType] = useState<"EXPENSE" | "INCOME">("EXPENSE");
  const [cKeywords, setCKeywords] = useState("");
  const [cColor, setCColor] = useState("#0F766E");
  const [cIcon, setCIcon] = useState("tag");
  const [newSubName, setNewSubName] = useState("");
  const [subBusy, setSubBusy] = useState(false);
  const [iconGroup, setIconGroup] = useState<CategoryIconGroup>("Semua");
  const [iconQuery, setIconQuery] = useState("");
  const [editorDirty, setEditorDirty] = useState(false);

  useEffect(() => {
    if (editorMode !== "closed" || selectedCatName || catPickerOpen) {
      try {
        window.history.pushState({ mcCatSub: true }, "");
      } catch {
        // ignore
      }
    }
  }, [editorMode, selectedCatName, catView, catPickerOpen]);

  useEffect(() => {
    const onBack = (e: Event) => {
      if (catPickerOpen) {
        e.preventDefault();
        setCatPickerOpen(false);
        return;
      }
      if (editorMode !== "closed") {
        e.preventDefault();
        closeEditorWithConfirm();
        return;
      }
      if (selectedCatName && catView === "transactions") {
        e.preventDefault();
        setCatView("detail");
        return;
      }
      if (selectedCatName) {
        e.preventDefault();
        setSelectedCatName(null);
      }
    };
    window.addEventListener("mc-back", onBack);
    return () => window.removeEventListener("mc-back", onBack);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editorMode, selectedCatName, catView, catPickerOpen, editorDirty, cName, cKeywords, cColor, cIcon]);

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

  // Persist create-category draft in localStorage while editing
  useEffect(() => {
    if (editorMode !== "create") return;
    if (!cName.trim() && !cKeywords.trim() && cColor === "#0F766E" && cIcon === "tag") {
      try {
        localStorage.removeItem(CAT_CREATE_DRAFT_KEY);
      } catch {
        // ignore
      }
      return;
    }
    try {
      localStorage.setItem(
        CAT_CREATE_DRAFT_KEY,
        JSON.stringify({ name: cName, keywords: cKeywords, color: cColor, icon: cIcon })
      );
    } catch {
      // ignore
    }
  }, [editorMode, cName, cKeywords, cColor, cIcon]);

  const closeEditorWithConfirm = () => {
    const isCreateDirty =
      editorMode === "create" &&
      (Boolean(cName.trim()) ||
        Boolean(cKeywords.trim()) ||
        cColor !== "#0F766E" ||
        cIcon !== "tag");
    if (!confirmIfDirty(editorDirty || isCreateDirty)) return;
    if (editorMode === "create") {
      try {
        localStorage.removeItem(CAT_CREATE_DRAFT_KEY);
      } catch {
        // ignore
      }
    }
    setEditorDirty(false);
    setEditorMode("closed");
  };

  // Rules manager state
  const [rules, setRules] = useState<CategoryRule[]>([]);
  const [showRules, setShowRules] = useState(false);
  const [newRuleKw, setNewRuleKw] = useState("");
  const [newRuleCat, setNewRuleCat] = useState("Makan");

  const [error, setError] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);

  const loadAll = async (activePeriod = period) => {
    setError(null);
    try {
      const [cRes, rRes, wRes] = await Promise.all([
        fetchCategoryDetails(activePeriod),
        apiFetch<{ items: CategoryRule[] }>("/api/rules"),
        fetchWallets(false),
      ]);
      setCategories(cRes.details || []);
      setRules(rRes.items || []);
      setWallets(wRes || []);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Gagal memuat dashboard kategori.");
    }
  };

  const loadCategoryTransactions = async (catName: string) => {
    setTxLoading(true);
    try {
      const params = new URLSearchParams({ category: catName, limit: "2000" });
      if (accountId !== undefined && accountId !== null) {
        params.set("account_id", String(accountId));
      }
      const res = await apiFetch<{ items: TransactionRow[] }>(
        `/api/transactions?${params.toString()}`
      );
      setCatTxs(res.items || []);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Gagal memuat transaksi kategori.");
    } finally {
      setTxLoading(false);
    }
  };

  const loadPeriodCategoryTransactions = async (catName: string) => {
    setPeriodLoading(true);
    try {
      const params = new URLSearchParams({ category: catName, limit: "2000" });
      if (periodWindow.startDt && periodWindow.endDt) {
        params.set("start_dt", periodWindow.startDt);
        params.set("end_dt", periodWindow.endDt);
      }
      if (txTypeFilter !== "Semua") params.set("tx_type", txTypeFilter);
      if (selectedWalletFilter) params.set("wallet", selectedWalletFilter);
      if (txSearch.trim()) params.set("search_memo", txSearch.trim());
      if (accountId !== undefined && accountId !== null) {
        params.set("account_id", String(accountId));
      }
      const res = await apiFetch<{ items: TransactionRow[] }>(
        `/api/transactions?${params.toString()}`
      );
      setPeriodTxs(res.items || []);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Gagal memuat transaksi kategori.");
    } finally {
      setPeriodLoading(false);
    }
  };

  useEffect(() => {
    loadAll(period);
    if (selectedCatName) {
      loadCategoryTransactions(selectedCatName);
      if (catView === "transactions") {
        loadPeriodCategoryTransactions(selectedCatName);
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [period, refreshToken, accountId]);

  useEffect(() => {
    if (reviewMode && editorMode === "closed") {
      openCreateEditor();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reviewMode]);

  useEffect(() => {
    if (selectedCatName) {
      loadCategoryTransactions(selectedCatName);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedCatName]);

  useEffect(() => {
    if (selectedCatName && catView === "transactions") {
      loadPeriodCategoryTransactions(selectedCatName);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    selectedCatName,
    catView,
    periodMode,
    activeMonth,
    anchorDate,
    anchorQuarter.year,
    anchorQuarter.q,
    anchorYear,
    customRange.start,
    customRange.end,
    txTypeFilter,
    selectedWalletFilter,
    preferences?.first_day_of_month,
    preferences?.first_day_of_week,
  ]);

  const filteredIcons = useMemo(() => {
    const q = iconQuery.trim().toLowerCase();
    return CATEGORY_ICON_TEMPLATES.filter((t) => {
      const groupOk = iconGroup === "Semua" || t.group === iconGroup;
      if (!groupOk) return false;
      if (!q) return true;
      return (
        t.label.toLowerCase().includes(q) ||
        t.id.toLowerCase().includes(q) ||
        t.keywords.toLowerCase().includes(q) ||
        t.group.toLowerCase().includes(q)
      );
    });
  }, [iconGroup, iconQuery]);

  const visibleCategories = useMemo(() => {
    const q = catSearch.trim().toLowerCase();
    const list = categories.filter((c) => !q || c.name.toLowerCase().includes(q));
    return [...list].sort((a, b) => {
      if (sortBy === "expense") {
        if (b.total_expense !== a.total_expense) return b.total_expense - a.total_expense;
        if (b.total_income !== a.total_income) return b.total_income - a.total_income;
        return a.name.localeCompare(b.name);
      }
      if (sortBy === "count") {
        if (b.tx_count !== a.tx_count) return b.tx_count - a.tx_count;
        return b.total_expense - a.total_expense;
      }
      if (a.name === "Others") return 1;
      if (b.name === "Others") return -1;
      return a.name.localeCompare(b.name);
    });
  }, [categories, catSearch, sortBy]);

  const handleSelectCategory = (c: CategoryDetail) => {
    setSelectedCatName(c.name);
    setCatView("detail");
    setSelectedWalletFilter(null);
    setTxSearch("");
    setTxTypeFilter("Semua");
  };

  const openCreateEditor = () => {
    setEditorMode("create");
    setEditingCat(null);
    setIconGroup("Semua");
    setIconQuery("");
    setNewSubName("");
    setEditorDirty(false);
    try {
      const raw = localStorage.getItem(CAT_CREATE_DRAFT_KEY);
      if (raw) {
        const d = JSON.parse(raw);
        setCName(d.name || "");
        setCType(d.type === "INCOME" ? "INCOME" : "EXPENSE");
        setCKeywords(d.keywords || "");
        setCColor(d.color || "#0F766E");
        setCIcon(d.icon || "tag");
        return;
      }
    } catch {
      // ignore
    }
    setCName("");
    setCType("EXPENSE");
    setCKeywords("");
    setCColor("#0F766E");
    setCIcon("tag");
  };

  const openEditEditor = (c: CategoryDetail) => {
    setEditorMode("edit");
    setEditingCat(c);
    setCName(c.name);
    setCType(c.type === "INCOME" ? "INCOME" : "EXPENSE");
    setCKeywords("");
    setCColor(c.color || "#0F766E");
    setCIcon(c.icon || "tag");
    setNewSubName("");
    setIconGroup("Semua");
    setIconQuery("");
    setEditorDirty(false);
  };

  const handleAddSubcategory = async () => {
    if (!editingCat || !newSubName.trim()) return;
    setSubBusy(true);
    setError(null);
    try {
      const item = await createSubcategoryApi(editingCat.name, newSubName.trim());
      setNewSubName("");
      setEditingCat((prev) =>
        prev
          ? { ...prev, subcategories: [...(prev.subcategories || []), item] }
          : prev
      );
      await loadAll(period);
      notifyFeedback("success", `Subkategori "${item.name}" ditambahkan.`);
    } catch (err) {
      const eMsg = err instanceof Error ? err.message : "Gagal menambah subkategori.";
      setError(eMsg);
      notifyFeedback("error", eMsg);
    } finally {
      setSubBusy(false);
    }
  };

  const handleDeleteSubcategory = async (subId: number) => {
    if (!editingCat) return;
    setSubBusy(true);
    setError(null);
    try {
      await deleteSubcategoryApi(subId);
      setEditingCat((prev) =>
        prev
          ? {
              ...prev,
              subcategories: (prev.subcategories || []).filter((s) => s.id !== subId),
            }
          : prev
      );
      await loadAll(period);
      notifyFeedback("success", "Subkategori berhasil dihapus.");
    } catch (err) {
      const eMsg = err instanceof Error ? err.message : "Gagal menghapus subkategori.";
      setError(eMsg);
      notifyFeedback("error", eMsg);
    } finally {
      setSubBusy(false);
    }
  };

  const handleSaveCategoryForm = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setMsg(null);
    try {
      const normalizedHex = parseHexColor(cColor);
      if (!normalizedHex) {
        setError("Kode warna Hex tidak valid. Gunakan format 6 digit seperti #FF5733.");
        return;
      }
      if (editorMode === "create") {
        if (!cName.trim()) {
          setError("Nama kategori wajib diisi.");
          return;
        }
        const res = await createCategory(cName.trim(), cKeywords.trim(), normalizedHex, cIcon);
        await updateCategoryStyle(res.category, { type: cType });
        if (newSubName.trim()) {
          await createSubcategoryApi(res.category, newSubName.trim());
        }
        try {
          localStorage.removeItem(CAT_CREATE_DRAFT_KEY);
        } catch {
          // ignore
        }
        const okMsg = `Kategori "${res.category}" ditambahkan dengan warna & icon pilihan.`;
        setMsg(okMsg);
        notifyFeedback("success", okMsg);
      } else if (editorMode === "edit" && editingCat) {
        await updateCategoryStyle(editingCat.name, {
          color: normalizedHex,
          icon: cIcon,
          type: cType,
        });
        const okMsg = `Tampilan kategori "${editingCat.name}" disimpan.`;
        setMsg(okMsg);
        notifyFeedback("success", okMsg);
      }
      setEditorDirty(false);
      setEditorMode("closed");
      await loadAll(period);
    } catch (err) {
      const eMsg = err instanceof Error ? err.message : "Gagal menyimpan kategori.";
      setError(eMsg);
      notifyFeedback("error", eMsg);
    }
  };

  const handleDeleteCategory = async (c: CategoryDetail) => {
    setError(null);
    setMsg(null);
    try {
      const res = await deleteCategory(c.name);
      if (selectedCatName === c.name) setSelectedCatName(null);
      if (editingCat?.name === c.name) setEditorMode("closed");
      const okMsg =
        res.in_use_transactions > 0
          ? `Aturan "${c.name}" dihapus (${res.in_use_transactions} transaksi historis tetap menggunakan label tersebut).`
          : `Kategori "${c.name}" dihapus.`;
      setMsg(okMsg);
      notifyFeedback("success", okMsg);
      await loadAll(period);
    } catch (err) {
      const eMsg = err instanceof Error ? err.message : "Gagal menghapus kategori.";
      setError(eMsg);
      notifyFeedback("error", eMsg);
    }
  };

  const handleDeleteTx = async (txId: number) => {
    try {
      await apiFetch(`/api/transactions/${txId}`, { method: "DELETE" });
      await loadAll(period);
      if (selectedCatName) {
        await loadCategoryTransactions(selectedCatName);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Gagal menghapus transaksi.");
    }
  };

  const handleAddRule = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newRuleKw.trim()) return;
    setError(null);
    setMsg(null);
    try {
      await apiFetch("/api/rules", {
        method: "POST",
        body: JSON.stringify({
          keyword: newRuleKw.trim(),
          match_type: "contains",
          target_category: newRuleCat,
          priority: 15,
        }),
      });
      const okMsg = `Aturan kata kunci "${newRuleKw.trim()}" -> ${newRuleCat} ditambahkan.`;
      setMsg(okMsg);
      notifyFeedback("success", okMsg);
      setNewRuleKw("");
      await loadAll(period);
    } catch (err) {
      const eMsg = err instanceof Error ? err.message : "Gagal menambah aturan.";
      setError(eMsg);
      notifyFeedback("error", eMsg);
    }
  };

  const handleDeleteRule = async (ruleId: number) => {
    try {
      await apiFetch(`/api/rules/${ruleId}`, { method: "DELETE" });
      await loadAll(period);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Gagal menghapus aturan.");
    }
  };

  const totalExpenseAll = categories.reduce((acc, c) => acc + c.total_expense, 0);
  const totalIncomeAll = categories.reduce((acc, c) => acc + c.total_income, 0);
  const topExpenseCat = useMemo(() => {
    return categories.reduce<CategoryDetail | null>((best, cur) => {
      if (cur.total_expense <= 0) return best;
      if (!best || cur.total_expense > best.total_expense) return cur;
      return best;
    }, null);
  }, [categories]);
  const selectedCatObj = categories.find((c) => c.name === selectedCatName) || null;

  const categoryStylesMap = useMemo(() => {
    const obj: Record<string, { color: string; icon: string }> = {};
    for (const c of categories) {
      obj[c.name] = { color: c.color, icon: c.icon };
    }
    return obj;
  }, [categories]);

  const walletObjMap = useMemo(() => {
    const map = new Map<string, WalletBalance>();
    for (const w of wallets) map.set(w.name, w);
    return map;
  }, [wallets]);

  const catDetailStats = useMemo(() => {
    let incomeCount = 0;
    let expenseCount = 0;
    let totalIncome = 0;
    let totalExpense = 0;
    const byWallet = new Map<
      string,
      { wallet: string; count: number; total: number }
    >();
    for (const t of catTxs) {
      if (t.type === "Income") {
        incomeCount += 1;
        totalIncome += Math.abs(t.amount);
      } else if (t.type === "Expense") {
        expenseCount += 1;
        totalExpense += Math.abs(t.amount);
      }
      const wName = t.wallet_raw || "-";
      const cur = byWallet.get(wName) || { wallet: wName, count: 0, total: 0 };
      cur.count += 1;
      cur.total += t.type === "Income" ? Math.abs(t.amount) : -Math.abs(t.amount);
      byWallet.set(wName, cur);
    }
    const walletList = Array.from(byWallet.values()).sort(
      (a, b) => Math.abs(b.total) - Math.abs(a.total)
    );
    return {
      incomeCount,
      expenseCount,
      totalCount: catTxs.length,
      totalIncome,
      totalExpense,
      net: totalIncome - totalExpense,
      walletList,
    };
  }, [catTxs]);

  const periodOverview = useMemo(() => {
    let totalIn = 0;
    let totalOut = 0;
    for (const t of periodTxs) {
      if (t.type === "Income") totalIn += Math.abs(t.amount);
      else if (t.type === "Expense") totalOut += Math.abs(t.amount);
    }
    return { totalIn, totalOut, net: totalIn - totalOut };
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
          onSubmit={handleSaveCategoryForm}
          className="space-y-4 rounded-xl border border-slate-200 bg-white p-5 shadow-sm"
        >
          <div className="flex items-center justify-between">
            <h3 className="text-base font-bold text-slate-900">
              {editorMode === "create"
                ? "Tambah Kategori Baru"
                : `Kustomisasi Kategori: ${editingCat?.name}`}
            </h3>
          </div>

          <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
            {/* Left (5 cols): Live Preview + Form Inputs + 28 Colors + Hex Input */}
            <div className="space-y-4 lg:col-span-5">
              {/* Live Preview Card */}
              <div
                className="rounded-xl border p-4 shadow-sm"
                style={cardSurfaceStyle(cColor, false, isDark)}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-semibold uppercase tracking-wide text-slate-600">
                    Pratinjau Kartu Kategori
                  </span>
                  <span
                    className="rounded-full px-2 py-0.5 font-mono text-[10px] font-bold text-white"
                    style={{ backgroundColor: parseHexColor(cColor) || "#0F766E" }}
                  >
                    {parseHexColor(cColor) || "#0F766E"}
                  </span>
                </div>
                <div className="mt-2.5 flex items-center gap-3">
                  <div
                    className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-white shadow-md"
                    style={{ backgroundColor: parseHexColor(cColor) || "#0F766E" }}
                  >
                    <CategoryIcon icon={cIcon} className="h-5 w-5" />
                  </div>
                  <div className="min-w-0">
                    <div className="truncate text-sm font-bold text-slate-900">
                      {cName || "Nama Kategori"}
                    </div>
                    <div className="text-xs font-bold text-slate-700">
                      {editingCat
                        ? formatIDR(
                            editingCat.total_expense > 0
                              ? editingCat.total_expense
                              : editingCat.total_income
                          )
                        : "Rp 0"}
                    </div>
                  </div>
                </div>
              </div>

              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700">
                  Tipe Kategori
                </label>
                <div className="grid grid-cols-2 gap-2">
                  {(["EXPENSE", "INCOME"] as const).map((t) => (
                    <button
                      key={t}
                      type="button"
                      onClick={() => {
                        setCType(t);
                        setEditorDirty(true);
                      }}
                      className={`rounded-lg border py-1.5 text-xs font-bold transition ${
                        cType === t
                          ? t === "INCOME"
                            ? "border-emerald-700 bg-emerald-700 text-white"
                            : "border-red-700 bg-red-700 text-white"
                          : "border-slate-300 bg-slate-50 text-slate-700"
                      }`}
                    >
                      {t}
                    </button>
                  ))}
                </div>
              </div>

              {editorMode === "create" && (
                <>
                  <div>
                    <label className="mb-1 block text-xs font-semibold text-slate-700">
                      Nama Kategori
                    </label>
                    <input
                      value={cName}
                      onChange={(e) => setCName(e.target.value)}
                      placeholder="Mis. Kopi, Gym, Game, Hewan Peliharaan"
                      className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                      required
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-semibold text-slate-700">
                      Subkategori Awal (opsional)
                    </label>
                    <input
                      value={newSubName}
                      onChange={(e) => setNewSubName(e.target.value)}
                      placeholder="Mis. Jajan, Online Food"
                      className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-semibold text-slate-700">
                      Kata Kunci Auto-Rule (opsional)
                    </label>
                    <input
                      value={cKeywords}
                      onChange={(e) => setCKeywords(e.target.value)}
                      placeholder="Mis. kenangan, fore, starbucks"
                      className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                    />
                  </div>
                </>
              )}

              {editorMode === "edit" && editingCat && (
                <div className="space-y-2 rounded-lg border border-slate-200 bg-slate-50 p-3">
                  <div className="text-xs font-bold text-slate-800">
                    Subkategori ({(editingCat.subcategories || []).length})
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {(editingCat.subcategories || []).map((s) => (
                      <span
                        key={s.id}
                        className="inline-flex items-center gap-1 rounded-full border border-slate-300 bg-white px-2.5 py-0.5 text-xs font-semibold text-slate-800"
                      >
                        {s.name}
                        <button
                          type="button"
                          disabled={subBusy}
                          onClick={() => handleDeleteSubcategory(s.id)}
                          className="text-slate-400 hover:text-red-600"
                          aria-label={`Hapus subkategori ${s.name}`}
                        >
                          <X className="h-3 w-3" />
                        </button>
                      </span>
                    ))}
                    {(editingCat.subcategories || []).length === 0 && (
                      <span className="text-[11px] text-slate-500">
                        Belum ada subkategori.
                      </span>
                    )}
                  </div>
                  <div className="flex gap-1.5">
                    <input
                      value={newSubName}
                      onChange={(e) => setNewSubName(e.target.value)}
                      placeholder="Tambah subkategori (mis. Jajan)..."
                      className="min-w-0 flex-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                    />
                    <button
                      type="button"
                      disabled={subBusy || !newSubName.trim()}
                      onClick={handleAddSubcategory}
                      className="rounded-lg bg-teal-700 px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-60"
                    >
                      Tambah
                    </button>
                  </div>
                </div>
              )}

              <ColorPickerPanel
                label="Pilih Warna Kategori"
                value={cColor}
                onChange={(hex) => {
                  setCColor(hex);
                  setEditorDirty(true);
                }}
              />
            </div>

            {/* Right (7 cols): 58 Icon Templates Browser */}
            <div className="space-y-3 lg:col-span-7">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label className="text-xs font-semibold text-slate-700">
                  Pilih Template Icon ({CATEGORY_ICON_TEMPLATES.length} pilihan tersedia)
                </label>
                <div className="relative">
                  <Search className="absolute left-2.5 top-2 h-3.5 w-3.5 text-slate-400" />
                  <input
                    value={iconQuery}
                    onChange={(e) => setIconQuery(e.target.value)}
                    placeholder="Cari icon (mis. kopi, mobil, game, obat)..."
                    className="w-60 rounded-lg border border-slate-300 py-1.5 pl-8 pr-3 text-xs"
                  />
                </div>
              </div>

              {/* Icon Group Filter Chips */}
              <div className="flex flex-wrap gap-1.5">
                {CATEGORY_ICON_GROUPS.map((grp) => (
                  <button
                    key={grp}
                    type="button"
                    onClick={() => setIconGroup(grp)}
                    className={`rounded-full px-2.5 py-1 text-[11px] font-semibold transition ${
                      iconGroup === grp
                        ? "bg-slate-900 text-white"
                        : "bg-slate-100 text-slate-700 hover:bg-slate-200"
                    }`}
                  >
                    {grp}
                  </button>
                ))}
              </div>

              {/* Scrollable 58-Icon Grid */}
              <div className="grid max-h-80 grid-cols-3 gap-2 overflow-y-auto rounded-xl border border-slate-200 bg-slate-50 p-3 sm:grid-cols-4 md:grid-cols-5">
                {filteredIcons.map(({ id, label, Icon }) => {
                  const selected = cIcon === id;
                  const safeAccent = parseHexColor(cColor) || "#0F766E";
                  return (
                    <button
                      key={id}
                      type="button"
                      onClick={() => {
                        setCIcon(id);
                        setEditorDirty(true);
                      }}
                      className={`flex flex-col items-center gap-1.5 rounded-lg border p-2 text-[11px] font-semibold transition ${
                        selected
                          ? "bg-white text-slate-900 shadow-sm"
                          : "border-slate-200 bg-white text-slate-700 hover:border-slate-300"
                      }`}
                      style={
                        selected
                          ? {
                              borderColor: safeAccent,
                              backgroundColor: hexToRgba(safeAccent, 0.08),
                              boxShadow: `0 0 0 1.5px ${safeAccent}`,
                            }
                          : undefined
                      }
                    >
                      <span
                        className="flex h-8 w-8 items-center justify-center rounded-lg transition"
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
                      <span className="w-full truncate text-center">{label}</span>
                    </button>
                  );
                })}
                {filteredIcons.length === 0 && (
                  <div className="col-span-full py-6 text-center text-xs text-slate-500">
                    Tidak ada icon yang cocok dengan pencarian &ldquo;{iconQuery}&rdquo;.
                  </div>
                )}
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 pt-3">
            <div>
              {editorMode === "edit" && editingCat && editingCat.is_deletable && (
                <button
                  type="button"
                  onClick={() => handleDeleteCategory(editingCat)}
                  className="inline-flex items-center gap-1 rounded-lg border border-red-300 bg-red-50 px-3 py-2 text-xs font-semibold text-red-700 hover:bg-red-100"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  Hapus Kategori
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
                Simpan Kategori
              </button>
            </div>
          </div>
        </form>
      </div>
    );
  }

  if (catPickerOpen && selectedCatObj) {
    return (
      <CategoryPickerPage
        title="Pilih Kategori"
        categories={categories}
        selectedCategory={selectedCatObj.name}
        initialTab={selectedCatObj.type === "INCOME" ? "INCOME" : "EXPENSE"}
        allowSubcategories={false}
        onSelect={(catName) => {
          setSelectedCatName(catName);
          setTxSearch("");
          setCatPickerOpen(false);
        }}
        onBack={() => setCatPickerOpen(false)}
      />
    );
  }

  /* -------------------- Page: Category "Lihat Semua" (Dashboard-like) -------------------- */
  if (selectedCatObj && catView === "transactions") {
    const accent = selectedCatObj.color || "#0F766E";
    return (
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => setCatView("detail")}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
          >
            <ArrowLeft className="h-4 w-4" />
            Kembali ke Detail {selectedCatObj.name}
          </button>

          <button
            type="button"
            onClick={() => setCatPickerOpen(true)}
            aria-label="Ganti kategori"
            className="inline-flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-bold text-slate-800 hover:bg-slate-50"
          >
            <span
              className="flex h-6 w-6 items-center justify-center rounded-md text-white"
              style={{ backgroundColor: accent }}
            >
              <CategoryIcon icon={selectedCatObj.icon} className="h-3.5 w-3.5" />
            </span>
            <span>{selectedCatObj.name}</span>
            <ChevronDown className="h-3.5 w-3.5 text-slate-400" />
          </button>
        </div>

        {/* Period Stepper & Mode Filter */}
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

        {/* Overview Card for this Category */}
        <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-base font-bold text-slate-900">
                Overview · {selectedCatObj.name}
              </h2>
              <p className="text-[11px] text-slate-500">
                {periodWindow.label}
                {selectedWalletFilter ? ` · ${selectedWalletFilter}` : ""}
              </p>
            </div>
            <div className="text-right">
              <div className="text-[10px] font-semibold uppercase tracking-wide text-slate-500">
                Transaksi
              </div>
              <div className="text-sm font-extrabold text-slate-900">
                {periodTxs.length} item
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

        {/* Search, Type & Active Wallet Filter */}
        <div className="space-y-2 rounded-xl border border-slate-200 bg-white p-3 shadow-sm">
          {selectedWalletFilter && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-teal-200 bg-teal-50 px-3 py-1.5 text-xs">
              <span className="font-semibold text-teal-900">
                Filter Dompet: <strong>{selectedWalletFilter}</strong>
              </span>
              <button
                type="button"
                onClick={() => setSelectedWalletFilter(null)}
                className="inline-flex items-center gap-1 rounded-full bg-white px-2 py-0.5 text-[11px] font-semibold text-teal-800 hover:bg-teal-100"
              >
                <X className="h-3 w-3" />
                Tampilkan Semua Dompet
              </button>
            </div>
          )}
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative min-w-[12rem] flex-1">
              <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-slate-400" />
              <input
                value={txSearch}
                onChange={(e) => setTxSearch(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    loadPeriodCategoryTransactions(selectedCatObj.name);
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
            </select>
            <button
              type="button"
              onClick={() => loadPeriodCategoryTransactions(selectedCatObj.name)}
              className="rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-800"
            >
              Terapkan
            </button>
          </div>
        </div>

        {/* Daily Grouped Cards */}
        {periodLoading ? (
          <div className="rounded-xl border border-slate-200 bg-white py-10 text-center text-xs text-slate-500">
            Memuat transaksi...
          </div>
        ) : (
          <DailyTransactionList
            transactions={periodTxs}
            categoryStyles={categoryStylesMap}
            walletScope={selectedWalletFilter || "Semua"}
            dateLocale={dateLocale}
            incomeColor={incomeColor}
            expenseColor={expenseColor}
            emptyMessage={`Belum ada transaksi kategori ${selectedCatObj.name} untuk periode ${periodWindow.label}.`}
            onOpenTransaction={onOpenTransaction}
            onDeleteTransaction={handleDeleteTx}
          />
        )}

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

  /* -------------------- Page: Category Detail -------------------- */
  if (selectedCatObj) {
    const accent = selectedCatObj.color || "#0F766E";
    return (
      <div className="mx-auto max-w-3xl space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => setSelectedCatName(null)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
          >
            <ArrowLeft className="h-4 w-4" />
            Kembali
          </button>

          <button
            type="button"
            onClick={() => openEditEditor(selectedCatObj)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100"
          >
            <Palette className="h-3.5 w-3.5" />
            Kustomisasi
          </button>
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

        {/* Category Header Card with Switcher */}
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
                <CategoryIcon icon={selectedCatObj.icon} className="h-6 w-6" />
              </div>
              <div>
                <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                  Kategori
                </div>
                <button
                  type="button"
                  onClick={() => setCatPickerOpen(true)}
                  aria-label="Ganti kategori"
                  className="mt-0.5 inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-base font-extrabold text-slate-900 hover:bg-slate-50"
                >
                  <span>{selectedCatObj.name}</span>
                  <ChevronDown className="h-4 w-4 text-slate-400" />
                </button>
              </div>
            </div>

            <div className="text-right">
              <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                Total Netto
              </div>
              <div
                className="text-2xl font-black"
                style={{
                  color:
                    catDetailStats.net > 0
                      ? incomeColor
                      : catDetailStats.net < 0
                      ? expenseColor
                      : undefined,
                }}
              >
                {formatIDR(catDetailStats.net)}
              </div>
            </div>
          </div>

          <div className="mt-4 grid grid-cols-3 gap-2 border-t border-slate-200/70 pt-3 text-center">
            <div className="rounded-lg bg-white/80 p-2">
              <div className="text-[11px] font-semibold text-slate-500">Masuk</div>
              <div className="text-base font-extrabold text-emerald-700">
                {catDetailStats.incomeCount}
              </div>
            </div>
            <div className="rounded-lg bg-white/80 p-2">
              <div className="text-[11px] font-semibold text-slate-500">Keluar</div>
              <div className="text-base font-extrabold text-red-700">
                {catDetailStats.expenseCount}
              </div>
            </div>
            <div className="rounded-lg bg-white/80 p-2">
              <div className="text-[11px] font-semibold text-slate-500">Total</div>
              <div className="text-base font-extrabold text-slate-900">
                {catDetailStats.totalCount}
              </div>
            </div>
          </div>

          {(selectedCatObj.subcategories || []).length > 0 && (
            <div className="mt-3 flex flex-wrap items-center gap-1.5 border-t border-slate-200/70 pt-3">
              <span className="text-[11px] font-semibold text-slate-500">
                Subkategori:
              </span>
              {(selectedCatObj.subcategories || []).map((s) => (
                <span
                  key={s.id}
                  className="rounded-full border border-slate-300 bg-white px-2.5 py-0.5 text-[11px] font-semibold text-slate-800"
                >
                  {s.name}
                </span>
              ))}
            </div>
          )}
        </div>

        {/* Wallet Breakdown List + "Lihat Semua" */}
        <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
          <div className="flex items-center justify-between border-b border-slate-100 px-4 py-3">
            <div>
              <h3 className="text-sm font-bold text-slate-900">
                Ringkasan Dompet ({catDetailStats.walletList.length})
              </h3>
              <p className="text-[11px] text-slate-500">
                Klik dompet untuk melihat transaksi {selectedCatObj.name} pada dompet tersebut
              </p>
            </div>
            <button
              type="button"
              onClick={() => {
                setSelectedWalletFilter(null);
                setCatView("transactions");
              }}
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
          ) : catDetailStats.walletList.length === 0 ? (
            <div className="py-8 text-center text-xs text-slate-500">
              Belum ada transaksi pada kategori ini.
            </div>
          ) : (
            <div className="divide-y divide-slate-100">
              {catDetailStats.walletList.map((row) => {
                const wObj = walletObjMap.get(row.wallet);
                const wColor = wObj?.color || "#0F766E";
                return (
                  <button
                    key={row.wallet}
                    type="button"
                    onClick={() => {
                      setSelectedWalletFilter(row.wallet);
                      setCatView("transactions");
                    }}
                    className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left transition hover:bg-slate-50"
                  >
                    <div className="flex min-w-0 items-center gap-3">
                      <span
                        className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-white"
                        style={{ backgroundColor: wColor }}
                      >
                        <WalletIcon
                          icon={wObj?.icon || "wallet"}
                          className="h-4 w-4"
                        />
                      </span>
                      <div className="min-w-0">
                        <div className="truncate text-sm font-bold text-slate-900">
                          {row.wallet}
                        </div>
                        <div className="text-xs text-slate-500">
                          {row.count} transaksi
                        </div>
                      </div>
                    </div>
                    <div className="flex shrink-0 items-center gap-2">
                      <span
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
                      </span>
                      <ChevronRight className="h-4 w-4 text-slate-400" />
                    </div>
                  </button>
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
      <div className="space-y-4 rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h2 className="text-lg font-bold text-slate-900">
              Dashboard Kategori &amp; Kustomisasi
            </h2>
            <p className="text-xs text-slate-600">
              Klik kartu kategori untuk melihat semua transaksi di dalamnya, atau klik{" "}
              <strong>Kustomisasi</strong> untuk memilih warna &amp;{" "}
              <strong>{CATEGORY_ICON_TEMPLATES.length} template icon</strong> unik.
            </p>
          </div>
          <button
            onClick={openCreateEditor}
            className="inline-flex items-center gap-1.5 rounded-lg bg-teal-700 px-4 py-2 text-xs font-semibold text-white hover:bg-teal-800"
          >
            <Plus className="h-4 w-4" />
            Tambah Kategori Baru
          </button>
        </div>

        {/* Period & Sort Bar */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 pt-3">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-xs font-semibold text-slate-500">Periode:</span>
            {PERIOD_CHIPS.map((p) => (
              <button
                key={p}
                onClick={() => setPeriod(p)}
                className={`whitespace-nowrap rounded-full px-3 py-1 text-xs font-semibold transition ${
                  period === p
                    ? "bg-teal-700 text-white"
                    : "bg-slate-100 text-slate-700 hover:bg-slate-200"
                }`}
              >
                {p}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search className="absolute left-2.5 top-2 h-3.5 w-3.5 text-slate-400" />
              <input
                value={catSearch}
                onChange={(e) => setCatSearch(e.target.value)}
                placeholder="Cari kategori..."
                className="rounded-lg border border-slate-300 py-1.5 pl-8 pr-3 text-xs"
              />
            </div>
            <select
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as "expense" | "count" | "name")}
              className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700"
            >
              <option value="expense">Urut: Pengeluaran Terbesar</option>
              <option value="count">Urut: Transaksi Terbanyak</option>
              <option value="name">Urut: Nama A–Z</option>
            </select>
          </div>
        </div>

        {/* 4 Summary KPI Cards */}
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-4">
          <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
            <div className="text-xs font-semibold text-slate-600">Total Kategori</div>
            <div className="mt-1 text-xl font-bold text-slate-900">
              {categories.length} Kategori
            </div>
          </div>
          <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
            <div className="flex items-center gap-1 text-xs font-semibold text-slate-600">
              <ArrowDownRight className="h-3.5 w-3.5 text-red-700" />
              Total Pengeluaran ({period})
            </div>
            <div className="mt-1 text-xl font-bold text-red-700">
              {formatIDR(totalExpenseAll)}
            </div>
          </div>
          <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
            <div className="flex items-center gap-1 text-xs font-semibold text-slate-600">
              <ArrowUpRight className="h-3.5 w-3.5 text-emerald-700" />
              Total Pemasukan ({period})
            </div>
            <div className="mt-1 text-xl font-bold text-emerald-700">
              {formatIDR(totalIncomeAll)}
            </div>
          </div>
          <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
            <div className="text-xs font-semibold text-slate-600">Pengeluaran Terbesar</div>
            <div className="mt-1 truncate text-base font-bold text-teal-800">
              {topExpenseCat
                ? `${topExpenseCat.name} (${topExpenseCat.expense_share_pct}%)`
                : "Belum ada data"}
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

      {/* Interactive Category Cards Dashboard Grid */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {visibleCategories.map((c) => {
          const isSelected = selectedCatName === c.name;
          const accent = c.color || "#0F766E";
          const isIncomeOnly = c.total_expense === 0 && c.total_income > 0;
          return (
            <div
              key={c.name}
              onClick={() => handleSelectCategory(c)}
              role="button"
              tabIndex={0}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault();
                  handleSelectCategory(c);
                }
              }}
              className="cursor-pointer rounded-xl border p-4 shadow-sm transition hover:-translate-y-0.5 hover:shadow-md"
              style={cardSurfaceStyle(accent, isSelected, isDark)}
            >
              <div className="flex items-start justify-between gap-2">
                <div className="flex min-w-0 items-center gap-3">
                  <div
                    className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-white shadow-sm"
                    style={{ backgroundColor: accent }}
                  >
                    <CategoryIcon icon={c.icon} className="h-5 w-5" />
                  </div>
                  <div className="min-w-0">
                    <h3 className="truncate text-base font-bold text-slate-900">{c.name}</h3>
                    <div className="text-xs text-slate-500">
                      {c.tx_count} transaksi · Klik untuk detail
                    </div>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    openEditEditor(c);
                  }}
                  title="Kustomisasi warna & icon kategori"
                  className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-100"
                >
                  <Palette className="h-3.5 w-3.5" />
                  Kustomisasi
                </button>
              </div>

              <div className="mt-4">
                <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                  {isIncomeOnly ? `Total Pemasukan (${period})` : `Total Pengeluaran (${period})`}
                </div>
                <div
                  className={`text-2xl font-extrabold ${
                    isIncomeOnly ? "text-emerald-700" : "text-slate-900"
                  }`}
                >
                  {formatIDR(isIncomeOnly ? c.total_income : c.total_expense)}
                </div>
              </div>

              {/* Expense Share Bar / Income Indicator */}
              {isIncomeOnly ? (
                <div className="mt-2.5 rounded-lg border border-emerald-300 bg-emerald-50 px-2.5 py-1.5 text-[11px] font-semibold text-emerald-800">
                  Kategori Pemasukan · Rp 0 Pengeluaran
                </div>
              ) : (
                <div className="mt-2.5">
                  <div className="mb-1 flex justify-between text-[11px] font-medium text-slate-600">
                    <span>Porsi Pengeluaran</span>
                    <span className="font-bold text-slate-800">{c.expense_share_pct}%</span>
                  </div>
                  <div
                    className="h-2.5 w-full overflow-hidden rounded-full"
                    style={{ backgroundColor: hexToRgba(accent, 0.18) }}
                  >
                    <div
                      className="h-full rounded-full transition-all"
                      style={{
                        width: `${Math.min(100, c.expense_share_pct)}%`,
                        backgroundColor: accent,
                      }}
                    />
                  </div>
                </div>
              )}

              <div
                className="mt-3 grid grid-cols-3 gap-2 border-t pt-2.5 text-[11px]"
                style={{ borderColor: hexToRgba(accent, 0.25) }}
              >
                <div>
                  <span className="text-slate-500">Keluar</span>
                  <div className="font-semibold text-red-700">
                    {formatIDR(c.total_expense)}
                  </div>
                </div>
                <div>
                  <span className="text-slate-500">Masuk</span>
                  <div className="font-semibold text-emerald-700">
                    {formatIDR(c.total_income)}
                  </div>
                </div>
                <div>
                  <span className="text-slate-500">Auto-Rule</span>
                  <div className="font-semibold text-slate-700">{c.rule_count} kata</div>
                </div>
              </div>
            </div>
          );
        })}
      </div>

      {/* Auto-Categorization Rules Manager */}
      <div className="space-y-3 rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-teal-800">
            <Sparkles className="h-5 w-5" />
            <h3 className="text-base font-bold text-slate-900">
              Aturan Kata Kunci Otomatis ({rules.length})
            </h3>
          </div>
          <button
            type="button"
            onClick={() => setShowRules((v) => !v)}
            className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-slate-50 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100"
          >
            <Tag className="h-3.5 w-3.5" />
            {showRules ? "Sembunyikan Aturan" : "Kelola Aturan Kata Kunci"}
          </button>
        </div>

        {showRules && (
          <div className="space-y-3 pt-2">
            <form onSubmit={handleAddRule} className="grid grid-cols-1 gap-2 sm:grid-cols-3">
              <input
                value={newRuleKw}
                onChange={(e) => setNewRuleKw(e.target.value)}
                placeholder="Kata kunci memo (mis. starbucks, shopee)..."
                className="rounded-lg border border-slate-300 px-3 py-2 text-xs"
                required
              />
              <select
                value={newRuleCat}
                onChange={(e) => setNewRuleCat(e.target.value)}
                className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs"
              >
                {categories.map((c) => (
                  <option key={c.name} value={c.name}>
                    {c.name}
                  </option>
                ))}
              </select>
              <button
                type="submit"
                className="inline-flex items-center justify-center gap-1 rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800"
              >
                <Plus className="h-3.5 w-3.5" />
                Tambah Kata Kunci
              </button>
            </form>

            <div className="max-h-64 overflow-auto rounded-lg border border-slate-200">
              <table className="min-w-full divide-y divide-slate-200 text-left text-xs">
                <thead className="sticky top-0 z-20 bg-slate-900 text-white">
                  <tr>
                    <th className="px-3 py-2">Keyword</th>
                    <th className="px-3 py-2">Kategori Target</th>
                    <th className="px-3 py-2">Prioritas</th>
                    <th className="px-3 py-2 text-center">Hapus</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 bg-white">
                  {rules.map((r) => (
                    <tr key={r.id}>
                      <td className="px-3 py-1.5 font-mono">{r.keyword}</td>
                      <td className="px-3 py-1.5 font-semibold">{r.target_category}</td>
                      <td className="px-3 py-1.5">{r.priority}</td>
                      <td className="px-3 py-1.5 text-center">
                        <button
                          onClick={() => handleDeleteRule(r.id)}
                          className="text-slate-400 hover:text-red-700"
                        >
                          <Trash2 className="inline h-3.5 w-3.5" />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
