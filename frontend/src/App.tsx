import React, { useEffect, useRef, useState } from "react";
import {
  BarChart3,
  BellRing,
  CalendarDays,
  Check,
  ChevronDown,
  Download,
  Eye,
  HandCoins,
  LayoutDashboard,
  LogOut,
  Moon,
  PieChart,
  Plus,
  Settings,
  Sparkles,
  Sun,
  Tag,
  Target,
  UploadCloud,
  User,
  Wallet,
  WifiOff,
  Zap,
} from "lucide-react";
import { FeedbackHost } from "./components/FeedbackHost";
import { QuickEntrySheet } from "./components/QuickEntrySheet";
import {
  AccountItem,
  apiFetch,
  createAccountApi,
  currentMonthKey,
  fetchAccounts,
  fetchPreferences,
  Preferences,
  StagingRow,
  TransactionRow,
} from "./lib/api";
import { flushOfflineQueue, getOfflineQueue } from "./lib/offlineQueue";
import { useReviewMode } from "./lib/reviewMode";
import { ThemeProvider, useTheme } from "./lib/theme";
import { getLastWallet } from "./lib/useFormDraft";
import { Account, AuthState } from "./pages/Account";
import { Budgets } from "./pages/Budgets";
import { CalendarView } from "./pages/CalendarView";
import { CategoriesDashboard } from "./pages/CategoriesDashboard";
import { CategoriesWallets } from "./pages/CategoriesWallets";
import { Dashboard } from "./pages/Dashboard";
import { Debts } from "./pages/Debts";
import { ExportBackup } from "./pages/ExportBackup";
import { Goals } from "./pages/Goals";
import { InsightsHub } from "./pages/InsightsHub";
import { RecurringBills } from "./pages/RecurringBills";
import { SettingsHub } from "./pages/SettingsHub";
import { StagingImport } from "./pages/StagingImport";
import { StatisticView } from "./pages/StatisticView";
import { TransactionPage, TransactionPageMode } from "./pages/TransactionPage";

const TABS = [
  { id: "dashboard", label: "Transaction", icon: LayoutDashboard },
  { id: "calendar", label: "Calendar", icon: CalendarDays },
  { id: "statistic", label: "Statistic", icon: BarChart3 },
  { id: "wallets", label: "Wallet", icon: Wallet },
  { id: "categories", label: "Kategori", icon: Tag },
  { id: "budgets", label: "Budgets", icon: PieChart },
  { id: "goals", label: "Goals", icon: Target },
  { id: "bills", label: "Bills", icon: BellRing },
  { id: "debts", label: "Debts", icon: HandCoins },
  { id: "insights", label: "Insights", icon: Sparkles },
  { id: "import", label: "Impor & OCR", icon: UploadCloud },
  { id: "export", label: "Export & Backup", icon: Download },
  { id: "settings", label: "Settings", icon: Settings },
  { id: "account", label: "Akun", icon: User },
] as const;

const DEFAULT_PREFS: Preferences = {
  carry_over: false,
  ignore_future_balance: false,
  first_day_of_week: "Monday",
  first_day_of_month: 1,
  startup_screen: "transaction",
  language: "id",
  smart_reminder: true,
  income_color: "#059669",
  expense_color: "#DC2626",
  keyboard_zero_mode: "none",
  currency: "IDR",
  currency_format: "Rp 1.000.000",
};

const STAGING_SESSION_KEY = "lokafin_draft_staging_session";

function AppShell() {
  const { isDark, toggleTheme, setAccent } = useTheme();
  const [reviewMode, setReviewMode] = useReviewMode();
  const [quickOpen, setQuickOpen] = useState(false);
  const [addMenuOpen, setAddMenuOpen] = useState(false);
  const [tab, setTab] = useState<string>("dashboard");
  const [monthKey, setMonthKey] = useState<string>(() => currentMonthKey());
  const [accounts, setAccounts] = useState<AccountItem[]>([]);
  const [activeAccountId, setActiveAccountId] = useState<number | null>(null);
  const [accMenuOpen, setAccMenuOpen] = useState(false);
  const [addingAccount, setAddingAccount] = useState(false);
  const [newAccName, setNewAccName] = useState("");
  const [accBusy, setAccBusy] = useState(false);
  const accMenuRef = useRef<HTMLDivElement | null>(null);
  const [preferences, setPreferences] = useState<Preferences>(DEFAULT_PREFS);
  const [pendingCount, setPendingCount] = useState<number>(0);
  const [txView, setTxView] = useState<{
    mode: TransactionPageMode;
    tx?: TransactionRow | null;
  } | null>(null);
  const [txRefreshToken, setTxRefreshToken] = useState(0);

  useEffect(() => {
    setTxView(null);
  }, [tab]);

  const navigateTab = (nextTab: string) => {
    setTxView(null);
    setAddMenuOpen(false);
    setQuickOpen(false);
    if (nextTab !== tab && nextTab !== "dashboard") {
      try {
        window.history.pushState({ mcTab: nextTab }, "");
      } catch {
        // ignore
      }
    }
    setTab(nextTab);
  };

  // Push history entry when opening overlays/subpages so Android Back button steps back instead of exiting
  useEffect(() => {
    if (txView || quickOpen || addMenuOpen) {
      try {
        window.history.pushState({ mcOverlay: true }, "");
      } catch {
        // ignore
      }
    }
  }, [Boolean(txView), quickOpen, addMenuOpen]);

  useEffect(() => {
    const onPopState = () => {
      if (addMenuOpen) {
        setAddMenuOpen(false);
        return;
      }
      if (quickOpen) {
        setQuickOpen(false);
        setQuickDefaultDate(undefined);
        return;
      }
      if (txView) {
        const txEv = new CustomEvent("mc-tx-back", { cancelable: true });
        const notHandledByTxSub = window.dispatchEvent(txEv);
        if (notHandledByTxSub) {
          setTxView(null);
        }
        return;
      }
      const ev = new CustomEvent("mc-back", { cancelable: true });
      const notHandled = window.dispatchEvent(ev);
      if (!notHandled) return;
      if (tab !== "dashboard") {
        setTab("dashboard");
      }
    };
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, [addMenuOpen, quickOpen, txView, tab]);
  const [quickDefaultDate, setQuickDefaultDate] = useState<string | undefined>(undefined);
  const [quickOcrBusy, setQuickOcrBusy] = useState(false);
  const [quickOcrToast, setQuickOcrToast] = useState<string | null>(null);
  const quickCamRef = useRef<HTMLInputElement | null>(null);

  const countPendingItems = () => {
    try {
      const raw = localStorage.getItem(STAGING_SESSION_KEY);
      if (!raw) {
        setPendingCount(0);
        return;
      }
      const parsed = JSON.parse(raw);
      setPendingCount(Array.isArray(parsed.rows) ? parsed.rows.length : 0);
    } catch {
      setPendingCount(0);
    }
  };

  const loadWorkspaceMeta = async () => {
    try {
      const [accs, prefs] = await Promise.all([fetchAccounts(), fetchPreferences()]);
      setAccounts(accs);
      if (accs.length > 0) {
        const defAcc = accs.find((a) => a.is_default) || accs[0];
        setActiveAccountId((prev) => (prev !== null && accs.some((a) => a.id === prev) ? prev : defAcc.id));
      }
      setPreferences(prefs);
      if (prefs.accent_color) {
        setAccent(prefs.accent_color);
      }
      if (prefs.startup_screen && prefs.startup_screen !== "transaction") {
        const mapped = prefs.startup_screen === "dashboard" ? "dashboard" : prefs.startup_screen;
        if (["calendar", "statistic", "wallets"].includes(mapped)) {
          setTab((curr) => (curr === "dashboard" ? mapped : curr));
        }
      }
    } catch {
      // ignore if unauthenticated
    }
  };

  const [authState, setAuthState] = useState<AuthState>({
    auth_required: false,
    authenticated: true,
    auth_mode: "none",
    source: "none",
  });
  const authRequired = authState.auth_required;
  const authenticated = authState.authenticated;
  const [pin, setPin] = useState("");
  const [authErr, setAuthErr] = useState<string | null>(null);
  const [isOnline, setIsOnline] = useState<boolean>(
    typeof navigator !== "undefined" ? navigator.onLine : true
  );
  const [queueCount, setQueueCount] = useState<number>(() => getOfflineQueue().length);
  const [syncNotice, setSyncNotice] = useState<string | null>(null);

  const checkAuth = async () => {
    try {
      const st = await apiFetch<Partial<AuthState>>("/api/auth/status");
      setAuthState({
        auth_required: Boolean(st.auth_required),
        authenticated: st.authenticated !== false,
        auth_mode: (st.auth_mode as AuthState["auth_mode"]) || "none",
        source: (st.source as AuthState["source"]) || "none",
      });
      setIsOnline(true);
    } catch {
      setIsOnline(false);
    }
  };

  const tryFlushQueue = async () => {
    const res = await flushOfflineQueue();
    setQueueCount(res.remaining);
    if (res.synced > 0) {
      setSyncNotice(`${res.synced} transaksi offline berhasil disinkronkan!`);
      setTimeout(() => setSyncNotice(null), 4000);
    }
    if (res.authRequired) {
      await checkAuth();
    }
  };

  useEffect(() => {
    checkAuth();
    countPendingItems();
    const syncQueueBadge = () => setQueueCount(getOfflineQueue().length);
    const onStagingUpdated = () => countPendingItems();
    const onOnline = () => {
      setIsOnline(true);
      tryFlushQueue();
    };
    const onOffline = () => setIsOnline(false);

    window.addEventListener("lokafin-offline-queue-updated", syncQueueBadge);
    window.addEventListener("lokafin-staging-updated", onStagingUpdated);
    window.addEventListener("online", onOnline);
    window.addEventListener("offline", onOffline);

    const timer = window.setInterval(() => {
      if (navigator.onLine) {
        apiFetch("/api/health")
          .then(() => {
            setIsOnline(true);
            if (getOfflineQueue().length > 0) {
              tryFlushQueue();
            }
          })
          .catch(() => setIsOnline(false));
      }
    }, 30000);

    return () => {
      window.removeEventListener("lokafin-offline-queue-updated", syncQueueBadge);
      window.removeEventListener("lokafin-staging-updated", onStagingUpdated);
      window.removeEventListener("online", onOnline);
      window.removeEventListener("offline", onOffline);
      window.clearInterval(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (authenticated) {
      loadWorkspaceMeta();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [authenticated]);

  useEffect(() => {
    if (!accMenuOpen) return;
    const onOutside = (e: MouseEvent) => {
      if (accMenuRef.current && !accMenuRef.current.contains(e.target as Node)) {
        setAccMenuOpen(false);
        setAddingAccount(false);
      }
    };
    document.addEventListener("mousedown", onOutside);
    return () => document.removeEventListener("mousedown", onOutside);
  }, [accMenuOpen]);

  const handleQuickCreateAccount = async (e: React.FormEvent) => {
    e.preventDefault();
    const clean = newAccName.trim();
    if (!clean) return;
    setAccBusy(true);
    try {
      const next = await createAccountApi(clean);
      setAccounts(next);
      const created = next.find((a) => a.name.toLowerCase() === clean.toLowerCase());
      if (created) setActiveAccountId(created.id);
      setNewAccName("");
      setAddingAccount(false);
      setAccMenuOpen(false);
      setSyncNotice(`Akun "${clean}" berhasil ditambahkan.`);
      setTimeout(() => setSyncNotice(null), 3000);
    } catch (err) {
      setSyncNotice(err instanceof Error ? err.message : "Gagal menambah akun.");
      setTimeout(() => setSyncNotice(null), 3500);
    } finally {
      setAccBusy(false);
    }
  };

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthErr(null);
    try {
      // Exchange PIN/token for HttpOnly session cookie (never store token in URL or localStorage)
      await apiFetch("/api/auth/login", {
        method: "POST",
        body: JSON.stringify({ token: pin }),
      });
      localStorage.removeItem("lokafin_token");
      setPin("");
      await checkAuth();
      await tryFlushQueue();
    } catch (err) {
      setAuthErr(err instanceof Error ? err.message : "PIN salah.");
    }
  };

  const handleLogout = async () => {
    localStorage.removeItem("lokafin_token");
    await apiFetch("/api/auth/logout", { method: "POST" }).catch(() => {});
    await checkAuth();
  };

  const handleMobileQuickCamera = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    setQuickOcrBusy(true);
    setQuickOcrToast("Memproses foto struk secara lokal...");
    try {
      const fd = new FormData();
      fd.append("file", files[0]);
      fd.append("default_wallet", getLastWallet("BCA"));
      fd.append("save_archive", "false");

      const res = await apiFetch<{
        items: StagingRow[];
        telemetry: { filename: string; engine: string; elapsed_ms: number };
      }>("/api/ingest/ocr", { method: "POST", body: fd });

      let existingRows: StagingRow[] = [];
      let existingSummaries: string[] = [];
      try {
        const raw = localStorage.getItem(STAGING_SESSION_KEY);
        if (raw) {
          const parsed = JSON.parse(raw);
          if (Array.isArray(parsed.rows)) existingRows = parsed.rows;
          if (Array.isArray(parsed.summaries)) existingSummaries = parsed.summaries;
        }
      } catch {
        // ignore corrupted staging cache
      }

      const nextSummary = `OCR Cepat ${res.telemetry.filename} (${res.telemetry.engine}, ${res.telemetry.elapsed_ms} ms): ${res.items.length} baris`;
      localStorage.setItem(
        STAGING_SESSION_KEY,
        JSON.stringify({
          rows: [...res.items, ...existingRows],
          summaries: [nextSummary, ...existingSummaries],
        })
      );
      window.dispatchEvent(new CustomEvent("lokafin-staging-updated"));
      setTab("import");
      setQuickOcrToast(`Berhasil! ${res.items.length} baris masuk ke Staging Review.`);
      setTimeout(() => setQuickOcrToast(null), 3500);
    } catch (err) {
      setQuickOcrToast(err instanceof Error ? err.message : "Gagal memproses foto struk.");
      setTimeout(() => setQuickOcrToast(null), 4000);
    } finally {
      setQuickOcrBusy(false);
      if (quickCamRef.current) quickCamRef.current.value = "";
    }
  };

  if (authRequired && !authenticated) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-100 p-4">
        <form
          onSubmit={handleLogin}
          className="w-full max-w-sm space-y-5 rounded-2xl border border-slate-200 bg-white p-6 shadow-md"
        >
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2.5">
              <img
                src="/icons/icon-192.png"
                alt="Money Compass"
                className="h-9 w-9 rounded-lg object-cover"
              />
              <h1 className="text-xl font-bold text-slate-900">Money Compass</h1>
            </div>
            <button
              type="button"
              onClick={toggleTheme}
              title={isDark ? "Ganti ke Mode Terang" : "Ganti ke Mode Gelap"}
              className="rounded-lg border border-slate-300 bg-slate-50 p-2 text-slate-700 hover:bg-slate-100"
            >
              {isDark ? <Sun className="h-4 w-4 text-amber-400" /> : <Moon className="h-4 w-4" />}
            </button>
          </div>
          <p className="text-sm text-slate-600">
            {authState.auth_mode === "pin"
              ? "Masukkan PIN untuk membuka Money Compass."
              : "Masukkan password untuk membuka Money Compass."}
          </p>
          {authErr && (
            <div className="rounded-lg border border-red-300 bg-red-50 px-3 py-2 text-xs font-semibold text-red-800">
              {authErr}
            </div>
          )}
          <input
            type="password"
            inputMode={authState.auth_mode === "pin" ? "numeric" : "text"}
            value={pin}
            onChange={(e) =>
              setPin(
                authState.auth_mode === "pin"
                  ? e.target.value.replace(/\D/g, "").slice(0, 12)
                  : e.target.value
              )
            }
            placeholder={authState.auth_mode === "pin" ? "PIN" : "Password"}
            className="w-full rounded-lg border border-slate-300 px-3 py-2.5 text-sm"
            required
          />
          <button
            type="submit"
            className="w-full rounded-lg bg-teal-700 py-2.5 text-sm font-semibold text-white hover:bg-teal-800"
          >
            Masuk
          </button>
        </form>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900">
      {/* Hidden Quick Receipt / Gallery input for Mobile */}
      <input
        ref={quickCamRef}
        type="file"
        accept="image/*"
        onChange={(e) => handleMobileQuickCamera(e.target.files)}
        className="hidden"
      />

      <header className="sticky top-0 z-20 border-b border-slate-200 bg-white">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-3 px-4 py-3">
          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={() => navigateTab(preferences.startup_screen || "dashboard")}
              title="Ke Dashboard Utama"
              aria-label="Ke Dashboard Utama"
              className="flex items-center gap-2.5 rounded-lg text-left transition hover:opacity-85 active:scale-[0.99]"
            >
              <img
                src="/icons/icon-192.png"
                alt="Money Compass"
                className="h-9 w-9 shrink-0 rounded-lg object-cover"
              />
              <h1 className="text-base font-bold leading-tight text-slate-900">
                Money Compass
              </h1>
            </button>
            <div>
              <div className="flex items-center gap-2">
                {accounts.length > 0 && (
                  <div ref={accMenuRef} className="relative">
                    <button
                      type="button"
                      aria-label="Pilih akun aktif"
                      aria-expanded={accMenuOpen}
                      onClick={() => {
                        setAccMenuOpen((v) => !v);
                        setAddingAccount(false);
                      }}
                      className="inline-flex items-center gap-1 rounded-full border border-slate-300 bg-slate-50 px-2.5 py-1 text-xs font-semibold text-slate-800 hover:bg-slate-100"
                    >
                      <span className="max-w-[7.5rem] truncate">
                        {accounts.find((a) => a.id === activeAccountId)?.name || accounts[0].name}
                      </span>
                      <ChevronDown className="h-3.5 w-3.5 shrink-0 text-slate-500" />
                    </button>

                    {accMenuOpen && (
                      <div className="absolute left-0 top-full z-40 mt-1.5 w-56 rounded-xl border border-slate-200 bg-white p-1.5 shadow-lg">
                        <div className="max-h-52 space-y-0.5 overflow-y-auto">
                          {accounts.map((a) => {
                            const isActive = a.id === activeAccountId;
                            return (
                              <button
                                key={a.id}
                                type="button"
                                onClick={() => {
                                  setActiveAccountId(a.id);
                                  setAccMenuOpen(false);
                                  setAddingAccount(false);
                                }}
                                className={`flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-left text-xs font-semibold ${
                                  isActive
                                    ? "bg-teal-50 text-teal-800"
                                    : "text-slate-700 hover:bg-slate-100"
                                }`}
                              >
                                <span className="truncate">{a.name}</span>
                                {isActive && <Check className="h-3.5 w-3.5 shrink-0 text-teal-700" />}
                              </button>
                            );
                          })}
                        </div>

                        <div className="my-1 border-t border-slate-100" />

                        {!addingAccount ? (
                          <button
                            type="button"
                            onClick={() => {
                              setAddingAccount(true);
                              setNewAccName("");
                            }}
                            className="flex w-full items-center gap-1.5 rounded-lg px-2.5 py-2 text-left text-xs font-semibold text-teal-700 hover:bg-teal-50"
                          >
                            <Plus className="h-3.5 w-3.5 shrink-0" />
                            <span>Tambah Akun</span>
                          </button>
                        ) : (
                          <form onSubmit={handleQuickCreateAccount} className="space-y-1.5 p-1">
                            <input
                              type="text"
                              autoFocus
                              value={newAccName}
                              onChange={(e) => setNewAccName(e.target.value)}
                              placeholder="Nama akun baru..."
                              className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
                              required
                            />
                            <div className="flex justify-end gap-1">
                              <button
                                type="button"
                                onClick={() => setAddingAccount(false)}
                                className="rounded-lg border border-slate-300 px-2 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-100"
                              >
                                Batal
                              </button>
                              <button
                                type="submit"
                                disabled={accBusy}
                                className="rounded-lg bg-teal-700 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-teal-800 disabled:opacity-60"
                              >
                                {accBusy ? "..." : "Simpan"}
                              </button>
                            </div>
                          </form>
                        )}
                      </div>
                    )}
                  </div>
                )}
              </div>
              {(!isOnline || queueCount > 0) && (
                <button
                  type="button"
                  onClick={() => {
                    if (isOnline && queueCount > 0) tryFlushQueue();
                  }}
                  title={
                    isOnline
                      ? "Klik untuk menyinkronkan antrean offline"
                      : "Mode offline: mutasi baru masuk antrean lokal"
                  }
                  className="mt-0.5 inline-flex items-center gap-1 rounded-full border border-amber-300 bg-amber-100 px-2 py-0.5 text-[10px] font-semibold text-amber-900"
                >
                  <WifiOff className="h-3 w-3 shrink-0" />
                  <span>
                    {queueCount > 0 ? `Offline Queue (${queueCount})` : "Offline Queue"}
                  </span>
                </button>
              )}
            </div>
          </div>

          {/* Desktop Navigation Tabs */}
          <div className="hidden flex-wrap items-center gap-1.5 md:flex">
            {TABS.map(({ id, label, icon: Icon }) => (
              <button
                key={id}
                onClick={() => navigateTab(id)}
                className={`inline-flex h-8 items-center gap-1.5 whitespace-nowrap rounded-lg border border-transparent px-3 text-xs font-semibold leading-none transition-colors ${
                  tab === id
                    ? "bg-teal-700 text-white"
                    : "bg-slate-100 text-slate-700 hover:bg-slate-200"
                }`}
              >
                <Icon className="h-3.5 w-3.5 shrink-0" />
                {label}
              </button>
            ))}
            <button
              type="button"
              onClick={() => setReviewMode(!reviewMode)}
              title="Mode Review: tampilkan semua form secara terbuka"
              className={`inline-flex h-8 items-center gap-1 whitespace-nowrap rounded-lg border px-2.5 text-xs font-semibold leading-none transition-colors ${
                reviewMode
                  ? "border-amber-400 bg-amber-100 text-amber-900"
                  : "border-slate-300 bg-slate-50 text-slate-700 hover:bg-slate-100"
              }`}
            >
              <Eye className="h-3.5 w-3.5 shrink-0" />
              <span>Mode Review</span>
            </button>
            <button
              type="button"
              onClick={() => setQuickOpen(true)}
              title="Tambah Cepat"
              className="inline-flex h-8 items-center gap-1 whitespace-nowrap rounded-lg border border-transparent bg-slate-900 px-2.5 text-xs font-semibold leading-none text-white transition-colors hover:bg-slate-800"
            >
              <Zap className="h-3.5 w-3.5 shrink-0" />
              <span>Cepat</span>
            </button>
            <button
              type="button"
              onClick={() => setTxView({ mode: "create", tx: null })}
              title="Tambah Manual"
              className="inline-flex h-8 items-center gap-1 whitespace-nowrap rounded-lg border border-transparent bg-teal-700 px-2.5 text-xs font-semibold leading-none text-white transition-colors hover:bg-teal-800"
            >
              <Plus className="h-3.5 w-3.5 shrink-0" />
              <span>Manual</span>
            </button>
            <button
              type="button"
              onClick={toggleTheme}
              title={isDark ? "Ganti ke Mode Terang" : "Ganti ke Mode Gelap"}
              aria-label={isDark ? "Mode Terang" : "Mode Gelap"}
              className="inline-flex h-8 w-[5.5rem] items-center justify-center gap-1.5 whitespace-nowrap rounded-lg border border-slate-300 bg-slate-50 px-2.5 text-xs font-semibold leading-none text-slate-700 transition-colors hover:bg-slate-100"
            >
              {isDark ? (
                <>
                  <Sun className="h-3.5 w-3.5 shrink-0 text-amber-400" />
                  <span>Terang</span>
                </>
              ) : (
                <>
                  <Moon className="h-3.5 w-3.5 shrink-0" />
                  <span>Gelap</span>
                </>
              )}
            </button>
            {authRequired && (
              <button
                onClick={handleLogout}
                title="Kunci / Keluar"
                className="inline-flex h-8 items-center gap-1 rounded-lg border border-slate-300 px-2.5 text-xs font-semibold leading-none text-slate-700 transition-colors hover:bg-slate-100"
              >
                <LogOut className="h-3.5 w-3.5 shrink-0" />
              </button>
            )}
          </div>

          {/* Mobile Header Controls (Settings + Theme + Lock) */}
          <div className="flex items-center gap-1.5 md:hidden">
            <button
              type="button"
              onClick={() => navigateTab("settings")}
              title="Settings"
              aria-label="Settings"
              className={`inline-flex h-8 w-8 items-center justify-center rounded-lg border ${
                tab === "settings"
                  ? "border-teal-700 bg-teal-700 text-white"
                  : "border-slate-300 bg-slate-50 text-slate-700"
              }`}
            >
              <Settings className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={toggleTheme}
              title={isDark ? "Ganti ke Mode Terang" : "Ganti ke Mode Gelap"}
              aria-label={isDark ? "Mode Terang" : "Mode Gelap"}
              className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-300 bg-slate-50 text-slate-700"
            >
              {isDark ? (
                <Sun className="h-4 w-4 text-amber-400" />
              ) : (
                <Moon className="h-4 w-4" />
              )}
            </button>
            {authRequired && (
              <button
                onClick={handleLogout}
                title="Keluar"
                aria-label="Keluar"
                className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-300 bg-slate-50 text-slate-700"
              >
                <LogOut className="h-4 w-4" />
              </button>
            )}
          </div>
        </div>
      </header>

      <FeedbackHost />

      {(quickOcrToast || syncNotice) && (
        <div className="mx-auto max-w-7xl px-4 pt-3">
          <div className="rounded-lg border border-teal-300 bg-teal-50 px-4 py-2 text-xs font-semibold text-teal-800 shadow-sm">
            {quickOcrToast || syncNotice}
          </div>
        </div>
      )}

      <main className="mx-auto max-w-7xl px-4 pb-24 pt-5 md:py-6">
        {txView && (
          <TransactionPage
            mode={txView.mode}
            tx={txView.tx}
            accountId={activeAccountId}
            preferences={preferences}
            onChangeMode={(mode) => setTxView((prev) => (prev ? { ...prev, mode } : prev))}
            onClose={(changed) => {
              setTxView(null);
              if (changed) setTxRefreshToken((n) => n + 1);
            }}
          />
        )}
        <div className={txView ? "hidden" : undefined}>
        {tab === "dashboard" && (
          <Dashboard
            onNavigate={setTab}
            accountId={activeAccountId}
            preferences={preferences}
            pendingCount={pendingCount}
            monthKey={monthKey}
            onChangeMonth={setMonthKey}
            refreshToken={txRefreshToken}
            onOpenTransaction={(tx) => setTxView({ mode: "detail", tx })}
          />
        )}
        {tab === "calendar" && (
          <CalendarView
            monthKey={monthKey}
            onChangeMonth={setMonthKey}
            accountId={activeAccountId}
            preferences={preferences}
            pendingCount={pendingCount}
            onOpenPending={() => setTab("import")}
            onQuickAddAtDate={(dateDisplay) => {
              setQuickDefaultDate(dateDisplay);
              setQuickOpen(true);
            }}
            refreshToken={txRefreshToken}
            onOpenTransaction={(tx) => setTxView({ mode: "detail", tx })}
          />
        )}
        {tab === "statistic" && (
          <StatisticView
            monthKey={monthKey}
            onChangeMonth={setMonthKey}
            accountId={activeAccountId}
            preferences={preferences}
            pendingCount={pendingCount}
            onOpenPending={() => setTab("import")}
            onNavigate={setTab}
          />
        )}
        {tab === "budgets" && <Budgets />}
        {tab === "goals" && <Goals accountId={activeAccountId} />}
        {tab === "bills" && <RecurringBills />}
        {tab === "debts" && <Debts />}
        {(tab === "wallets" || tab === "manage") && (
          <CategoriesWallets
            accountId={activeAccountId}
            preferences={preferences}
            refreshToken={txRefreshToken}
            onOpenTransaction={(tx) => setTxView({ mode: "detail", tx })}
          />
        )}
        {tab === "categories" && (
          <CategoriesDashboard
            accountId={activeAccountId}
            preferences={preferences}
            refreshToken={txRefreshToken}
            onOpenTransaction={(tx) => setTxView({ mode: "detail", tx })}
          />
        )}
        {tab === "insights" && <InsightsHub />}
        {tab === "import" && <StagingImport />}
        {tab === "export" && <ExportBackup />}
        {tab === "settings" && (
          <SettingsHub
            accounts={accounts}
            onAccountsChange={setAccounts}
            preferences={preferences}
            onPreferencesChange={setPreferences}
            onNavigate={setTab}
          />
        )}
        {tab === "account" && (
          <Account
            authState={authState}
            onAuthChange={checkAuth}
            onLockNow={handleLogout}
          />
        )}
        </div>
      </main>

      <QuickEntrySheet
        open={quickOpen}
        defaultDate={quickDefaultDate}
        accountId={activeAccountId}
        onClose={() => {
          setQuickOpen(false);
          setQuickDefaultDate(undefined);
        }}
        onOpenCamera={() => quickCamRef.current?.click()}
        onSuccess={(notice) => {
          setSyncNotice(notice);
          setTimeout(() => setSyncNotice(null), 3500);
        }}
      />

      {/* Mobile Add Choice Popover ("Tambah Cepat" & "Tambah Manual") */}
      {addMenuOpen && (
        <div
          className="fixed inset-0 z-40 bg-black/30 md:hidden"
          onClick={() => setAddMenuOpen(false)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="fixed inset-x-4 bottom-20 mx-auto max-w-xs space-y-2 rounded-2xl border border-slate-200 bg-white p-3 shadow-2xl"
          >
            <button
              type="button"
              onClick={() => {
                setAddMenuOpen(false);
                setQuickDefaultDate(undefined);
                setQuickOpen(true);
              }}
              className="flex w-full items-center gap-3 rounded-xl bg-slate-900 px-4 py-3 text-left text-white transition active:scale-[0.99]"
            >
              <Zap className="h-5 w-5 shrink-0 text-amber-400" />
              <div>
                <div className="text-sm font-bold">Tambah Cepat</div>
                <div className="text-[11px] text-slate-300">
                  Input kilat 1 tangan atau scan struk
                </div>
              </div>
            </button>
            <button
              type="button"
              onClick={() => {
                setAddMenuOpen(false);
                setTxView({ mode: "create", tx: null });
              }}
              className="flex w-full items-center gap-3 rounded-xl border border-teal-200 bg-teal-50 px-4 py-3 text-left text-teal-900 transition active:scale-[0.99]"
            >
              <Plus className="h-5 w-5 shrink-0 text-teal-700" />
              <div>
                <div className="text-sm font-bold">Tambah Manual</div>
                <div className="text-[11px] text-teal-700">
                  Buka halaman form transaksi lengkap
                </div>
              </div>
            </button>
          </div>
        </div>
      )}

      {/* Mobile Bottom Navigation Bar: Transaction | Calendar | + FAB | Statistic | Wallet */}
      <nav
        aria-label="Navigasi Bawah Mobile"
        className="fixed inset-x-0 bottom-0 z-30 border-t border-slate-200 bg-white/95 backdrop-blur md:hidden"
      >
        <div className="grid grid-cols-5 items-center px-1 py-1.5">
          <button
            type="button"
            onClick={() => navigateTab("dashboard")}
            className={`flex flex-col items-center gap-0.5 rounded-lg py-1 text-[10px] font-semibold ${
              tab === "dashboard" ? "text-teal-700" : "text-slate-600"
            }`}
          >
            <LayoutDashboard className="h-5 w-5" />
            <span>Transaction</span>
          </button>

          <button
            type="button"
            onClick={() => navigateTab("calendar")}
            className={`flex flex-col items-center gap-0.5 rounded-lg py-1 text-[10px] font-semibold ${
              tab === "calendar" ? "text-teal-700" : "text-slate-600"
            }`}
          >
            <CalendarDays className="h-5 w-5" />
            <span>Calendar</span>
          </button>

          <button
            type="button"
            disabled={quickOcrBusy}
            onClick={() => setAddMenuOpen((v) => !v)}
            title="Tambah Transaksi"
            aria-label="Tambah Transaksi"
            aria-expanded={addMenuOpen}
            className="mx-auto -mt-5 flex h-12 w-12 items-center justify-center rounded-full bg-teal-700 text-white shadow-lg ring-4 ring-white active:scale-95"
          >
            <Plus className="h-6 w-6" />
          </button>

          <button
            type="button"
            onClick={() => navigateTab("statistic")}
            className={`flex flex-col items-center gap-0.5 rounded-lg py-1 text-[10px] font-semibold ${
              tab === "statistic" ? "text-teal-700" : "text-slate-600"
            }`}
          >
            <BarChart3 className="h-5 w-5" />
            <span>Statistic</span>
          </button>

          <button
            type="button"
            onClick={() => navigateTab("wallets")}
            className={`flex flex-col items-center gap-0.5 rounded-lg py-1 text-[10px] font-semibold ${
              tab === "wallets" ? "text-teal-700" : "text-slate-600"
            }`}
          >
            <Wallet className="h-5 w-5" />
            <span>Wallet</span>
          </button>
        </div>
      </nav>
    </div>
  );
}

export function App() {
  return (
    <ThemeProvider>
      <AppShell />
    </ThemeProvider>
  );
}

export default App;
