import React, { useEffect, useRef, useState } from "react";
import {
  BellRing,
  Camera,
  Download,
  Eye,
  HandCoins,
  LayoutDashboard,
  Lock,
  LogOut,
  Moon,
  MoreHorizontal,
  PieChart,
  ShieldCheck,
  Sparkles,
  Sun,
  Tag,
  UploadCloud,
  Wallet,
  Wifi,
  WifiOff,
  X,
  Zap,
} from "lucide-react";
import { QuickEntrySheet } from "./components/QuickEntrySheet";
import { apiFetch, StagingRow } from "./lib/api";
import { flushOfflineQueue, getOfflineQueue } from "./lib/offlineQueue";
import { useReviewMode } from "./lib/reviewMode";
import { ThemeProvider, useTheme } from "./lib/theme";
import { getLastWallet } from "./lib/useFormDraft";
import { Budgets } from "./pages/Budgets";
import { CategoriesDashboard } from "./pages/CategoriesDashboard";
import { CategoriesWallets } from "./pages/CategoriesWallets";
import { Dashboard } from "./pages/Dashboard";
import { Debts } from "./pages/Debts";
import { ExportBackup } from "./pages/ExportBackup";
import { InsightsHub } from "./pages/InsightsHub";
import { RecurringBills } from "./pages/RecurringBills";
import { StagingImport } from "./pages/StagingImport";

const TABS = [
  { id: "dashboard", label: "Dashboard", icon: LayoutDashboard },
  { id: "wallets", label: "Dompet", icon: Wallet },
  { id: "categories", label: "Kategori", icon: Tag },
  { id: "budgets", label: "Budgets", icon: PieChart },
  { id: "bills", label: "Bills", icon: BellRing },
  { id: "debts", label: "Debts", icon: HandCoins },
  { id: "insights", label: "Insights", icon: Sparkles },
  { id: "import", label: "Impor & OCR", icon: UploadCloud },
  { id: "export", label: "Export & Backup", icon: Download },
] as const;

const MOBILE_MORE_TABS = [
  { id: "wallets", label: "Dompet", icon: Wallet },
  { id: "categories", label: "Kategori", icon: Tag },
  { id: "bills", label: "Bills", icon: BellRing },
  { id: "insights", label: "Insights & Quarantine", icon: Sparkles },
  { id: "import", label: "Impor & OCR", icon: UploadCloud },
  { id: "export", label: "Export & Backup", icon: Download },
] as const;

const STAGING_SESSION_KEY = "lokafin_draft_staging_session";

function AppShell() {
  const { isDark, toggleTheme } = useTheme();
  const [reviewMode, setReviewMode] = useReviewMode();
  const [quickOpen, setQuickOpen] = useState(false);
  const [tab, setTab] = useState<string>("dashboard");
  const [mobileMoreOpen, setMobileMoreOpen] = useState(false);
  const [quickOcrBusy, setQuickOcrBusy] = useState(false);
  const [quickOcrToast, setQuickOcrToast] = useState<string | null>(null);
  const quickCamRef = useRef<HTMLInputElement | null>(null);

  const [authRequired, setAuthRequired] = useState(false);
  const [authenticated, setAuthenticated] = useState(true);
  const [pin, setPin] = useState("");
  const [authErr, setAuthErr] = useState<string | null>(null);
  const [isOnline, setIsOnline] = useState<boolean>(
    typeof navigator !== "undefined" ? navigator.onLine : true
  );
  const [queueCount, setQueueCount] = useState<number>(() => getOfflineQueue().length);
  const [syncNotice, setSyncNotice] = useState<string | null>(null);

  const checkAuth = async () => {
    try {
      const st = await apiFetch<{ auth_required: boolean; authenticated: boolean }>(
        "/api/auth/status"
      );
      setAuthRequired(st.auth_required);
      setAuthenticated(st.authenticated);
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
    const syncQueueBadge = () => setQueueCount(getOfflineQueue().length);
    const onOnline = () => {
      setIsOnline(true);
      tryFlushQueue();
    };
    const onOffline = () => setIsOnline(false);

    window.addEventListener("lokafin-offline-queue-updated", syncQueueBadge);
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
      window.removeEventListener("online", onOnline);
      window.removeEventListener("offline", onOffline);
      window.clearInterval(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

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
      setAuthenticated(true);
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
      setMobileMoreOpen(false);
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
          className="w-full max-w-sm space-y-4 rounded-2xl border border-slate-200 bg-white p-6 shadow-md"
        >
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2 text-teal-800">
              <Lock className="h-6 w-6" />
              <h1 className="text-xl font-bold text-slate-900">LokaFin v2 Lock</h1>
            </div>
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
              title="Quick-Entry 1 Tangan"
              className="inline-flex h-8 items-center gap-1 whitespace-nowrap rounded-lg border border-transparent bg-slate-900 px-2.5 text-xs font-semibold leading-none text-white transition-colors hover:bg-slate-800"
            >
              <Zap className="h-3.5 w-3.5 shrink-0" />
              <span>Cepat</span>
            </button>
            <button
              type="button"
              onClick={toggleTheme}
              title={isDark ? "Ganti ke Mode Terang" : "Ganti ke Mode Gelap"}
              className="rounded-lg border border-slate-300 bg-slate-50 p-2 text-slate-700 hover:bg-slate-100"
            >
              {isDark ? <Sun className="h-4 w-4 text-amber-400" /> : <Moon className="h-4 w-4" />}
            </button>
          </div>
          <p className="text-xs text-slate-600">
            Masukkan PIN / Token server (`LOKAFIN_AUTH_TOKEN`) untuk mengakses keuangan lokal Anda.
          </p>
          {authErr && (
            <div className="rounded-lg border border-red-300 bg-red-50 px-3 py-2 text-xs font-semibold text-red-800">
              {authErr}
            </div>
          )}
          <input
            type="password"
            value={pin}
            onChange={(e) => setPin(e.target.value)}
            placeholder="PIN / Token..."
            className="w-full rounded-lg border border-slate-300 px-3 py-2.5 text-sm"
            required
          />
          <button
            type="submit"
            className="w-full rounded-lg bg-teal-700 py-2.5 text-sm font-semibold text-white hover:bg-teal-800"
          >
            Buka LokaFin
          </button>
        </form>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900">
      {/* Hidden Quick Camera input for Mobile Bottom Navigation */}
      <input
        ref={quickCamRef}
        type="file"
        accept="image/*"
        capture="environment"
        onChange={(e) => handleMobileQuickCamera(e.target.files)}
        className="hidden"
      />

      <header className="sticky top-0 z-20 border-b border-slate-200 bg-white">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-3 px-4 py-3">
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-teal-700 text-sm font-extrabold text-white">
              LF
            </div>
            <div>
              <h1 className="text-base font-bold leading-tight text-slate-900">
                LokaFin v2
              </h1>
              <div className="flex flex-wrap items-center gap-2 text-[11px] font-medium">
                <button
                  type="button"
                  onClick={() => {
                    if (isOnline && queueCount > 0) tryFlushQueue();
                  }}
                  title={
                    isOnline
                      ? queueCount > 0
                        ? "Klik untuk menyinkronkan antrean offline"
                        : "Terhubung ke server LokaFin"
                      : "Mode offline: mutasi baru masuk antrean lokal"
                  }
                  className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-semibold ${
                    isOnline && queueCount === 0
                      ? "border-emerald-300 bg-emerald-50 text-emerald-700"
                      : "border-amber-300 bg-amber-100 text-amber-900"
                  }`}
                >
                  {isOnline ? (
                    <Wifi className="h-3 w-3 shrink-0" />
                  ) : (
                    <WifiOff className="h-3 w-3 shrink-0" />
                  )}
                  <span>
                    {queueCount > 0
                      ? `Offline Queue (${queueCount})`
                      : isOnline
                      ? "LAN/Tailscale Terhubung"
                      : "Offline Queue"}
                  </span>
                </button>
                <span className="hidden items-center gap-1 text-emerald-700 sm:inline-flex">
                  <ShieldCheck className="h-3.5 w-3.5" />
                  <span>SQLite WAL · Zero Cloud Fee</span>
                </span>
              </div>
            </div>
          </div>

          {/* Desktop Navigation Tabs */}
          <div className="hidden flex-wrap items-center gap-1.5 md:flex">
            {TABS.map(({ id, label, icon: Icon }) => (
              <button
                key={id}
                onClick={() => setTab(id)}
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
              title="Quick-Entry 1 Tangan"
              className="inline-flex h-8 items-center gap-1 whitespace-nowrap rounded-lg border border-transparent bg-slate-900 px-2.5 text-xs font-semibold leading-none text-white transition-colors hover:bg-slate-800"
            >
              <Zap className="h-3.5 w-3.5 shrink-0" />
              <span>Cepat</span>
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

          {/* Mobile Header Controls (Theme + Lock) */}
          <div className="flex items-center gap-1.5 md:hidden">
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
              title="Quick-Entry 1 Tangan"
              className="inline-flex h-8 items-center gap-1 whitespace-nowrap rounded-lg border border-transparent bg-slate-900 px-2.5 text-xs font-semibold leading-none text-white transition-colors hover:bg-slate-800"
            >
              <Zap className="h-3.5 w-3.5 shrink-0" />
              <span>Cepat</span>
            </button>
            <button
              type="button"
              onClick={toggleTheme}
              title={isDark ? "Ganti ke Mode Terang" : "Ganti ke Mode Gelap"}
              aria-label={isDark ? "Mode Terang" : "Mode Gelap"}
              className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-slate-50 px-2.5 py-1.5 text-xs font-semibold text-slate-700"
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
                title="Kunci / Keluar"
                className="inline-flex items-center gap-1 rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs font-semibold text-slate-700"
              >
                <LogOut className="h-4 w-4" />
              </button>
            )}
          </div>
        </div>
      </header>

      {(quickOcrToast || syncNotice) && (
        <div className="mx-auto max-w-7xl px-4 pt-3">
          <div className="rounded-lg border border-teal-300 bg-teal-50 px-4 py-2 text-xs font-semibold text-teal-800 shadow-sm">
            {quickOcrToast || syncNotice}
          </div>
        </div>
      )}

      <main className="mx-auto max-w-7xl px-4 pb-24 pt-5 md:py-6">
        {tab === "dashboard" && <Dashboard onNavigate={setTab} />}
        {tab === "budgets" && <Budgets />}
        {tab === "bills" && <RecurringBills />}
        {tab === "debts" && <Debts />}
        {(tab === "wallets" || tab === "manage") && <CategoriesWallets />}
        {tab === "categories" && <CategoriesDashboard />}
        {tab === "insights" && <InsightsHub />}
        {tab === "import" && <StagingImport />}
        {tab === "export" && <ExportBackup />}
      </main>

      {/* Mobile Floating Quick-Entry Button */}
      <button
        type="button"
        onClick={() => setQuickOpen(true)}
        title="Input Kilat 1 Tangan"
        className="fixed bottom-20 right-4 z-30 flex h-12 w-12 items-center justify-center rounded-full bg-slate-900 text-white shadow-xl md:hidden"
      >
        <Zap className="h-5 w-5" />
      </button>

      <QuickEntrySheet
        open={quickOpen}
        onClose={() => setQuickOpen(false)}
        onOpenCamera={() => quickCamRef.current?.click()}
        onSuccess={(notice) => {
          setSyncNotice(notice);
          setTimeout(() => setSyncNotice(null), 3500);
        }}
      />

      {/* Mobile "Lainnya" Bottom Sheet */}
      {mobileMoreOpen && (
        <div
          className="fixed inset-0 z-40 flex items-end bg-black/40 md:hidden"
          onClick={() => setMobileMoreOpen(false)}
        >
          <div
            className="w-full space-y-3 rounded-t-2xl border-t border-slate-200 bg-white p-4 pb-8 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <span className="text-sm font-bold text-slate-900">Menu Lainnya</span>
              <button
                type="button"
                onClick={() => setMobileMoreOpen(false)}
                className="rounded-lg p-1 text-slate-500 hover:bg-slate-100"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <div className="flex items-center justify-between rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5">
              <div className="flex items-center gap-2 text-xs font-semibold text-slate-800">
                <Eye className="h-4 w-4 text-teal-700" />
                <span>Mode Review (Tampilkan Semua Form)</span>
              </div>
              <input
                type="checkbox"
                checked={reviewMode}
                onChange={(e) => setReviewMode(e.target.checked)}
                className="h-4 w-4 rounded border-slate-300 text-teal-700"
              />
            </div>
            <div className="grid grid-cols-2 gap-2">
              {MOBILE_MORE_TABS.map(({ id, label, icon: Icon }) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => {
                    setTab(id);
                    setMobileMoreOpen(false);
                  }}
                  className={`flex items-center gap-2 rounded-xl border px-3 py-3 text-xs font-semibold ${
                    tab === id
                      ? "border-teal-700 bg-teal-700 text-white"
                      : "border-slate-200 bg-slate-50 text-slate-800"
                  }`}
                >
                  <Icon className="h-4 w-4" />
                  <span>{label}</span>
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Mobile Bottom Navigation Bar (Poco F4 Ergonomic Thumb Reach) */}
      <nav
        aria-label="Navigasi Bawah Mobile"
        className="fixed inset-x-0 bottom-0 z-30 border-t border-slate-200 bg-white/95 backdrop-blur md:hidden"
      >
        <div className="grid grid-cols-5 items-center px-1 py-1.5">
          <button
            type="button"
            onClick={() => {
              setTab("dashboard");
              setMobileMoreOpen(false);
            }}
            className={`flex flex-col items-center gap-0.5 rounded-lg py-1 text-[10px] font-semibold ${
              tab === "dashboard" ? "text-teal-700" : "text-slate-600"
            }`}
          >
            <LayoutDashboard className="h-5 w-5" />
            <span>Beranda</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setTab("budgets");
              setMobileMoreOpen(false);
            }}
            className={`flex flex-col items-center gap-0.5 rounded-lg py-1 text-[10px] font-semibold ${
              tab === "budgets" ? "text-teal-700" : "text-slate-600"
            }`}
          >
            <PieChart className="h-5 w-5" />
            <span>Budgets</span>
          </button>

          <button
            type="button"
            disabled={quickOcrBusy}
            onClick={() => quickCamRef.current?.click()}
            title="Foto Struk / Upload Cepat"
            className="mx-auto -mt-5 flex h-12 w-12 flex-col items-center justify-center rounded-full bg-teal-700 text-white shadow-lg ring-4 ring-white active:scale-95"
          >
            <Camera className="h-5 w-5" />
          </button>

          <button
            type="button"
            onClick={() => {
              setTab("debts");
              setMobileMoreOpen(false);
            }}
            className={`flex flex-col items-center gap-0.5 rounded-lg py-1 text-[10px] font-semibold ${
              tab === "debts" ? "text-teal-700" : "text-slate-600"
            }`}
          >
            <HandCoins className="h-5 w-5" />
            <span>Debts</span>
          </button>

          <button
            type="button"
            onClick={() => setMobileMoreOpen((v) => !v)}
            className={`flex flex-col items-center gap-0.5 rounded-lg py-1 text-[10px] font-semibold ${
              mobileMoreOpen ||
              ["wallets", "categories", "bills", "insights", "import", "export"].includes(tab)
                ? "text-teal-700"
                : "text-slate-600"
            }`}
          >
            <MoreHorizontal className="h-5 w-5" />
            <span>Lainnya</span>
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
