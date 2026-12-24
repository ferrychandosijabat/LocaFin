import React, { useEffect, useRef, useState } from "react";
import {
  ArrowDownRight,
  ArrowUpRight,
  Palette,
  Plus,
  Search,
  Trash2,
  X,
} from "lucide-react";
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
  createWallet,
  deleteWallet,
  formatIDR,
  TransactionRow,
  updateWallet,
  WalletBalance,
} from "../lib/api";
import { useReviewMode } from "../lib/reviewMode";
import { useTheme } from "../lib/theme";
import { confirmIfDirty } from "../lib/useFormDraft";

const WALLET_CREATE_DRAFT_KEY = "lokafin_draft_wallet_create";

export const CategoriesWallets: React.FC<{ accountId?: number | null }> = ({ accountId }) => {
  const { isDark } = useTheme();
  const [reviewMode] = useReviewMode();
  const [wallets, setWallets] = useState<WalletBalance[]>([]);
  const [totalCombined, setTotalCombined] = useState(0);

  // Selected wallet for click-to-inspect all transactions
  const [selectedWalletName, setSelectedWalletName] = useState<string | null>(null);
  const [walletTxs, setWalletTxs] = useState<TransactionRow[]>([]);
  const [txLoading, setTxLoading] = useState(false);
  const [txSearch, setTxSearch] = useState("");
  const [txTypeFilter, setTxTypeFilter] = useState("Semua");
  const ledgerRef = useRef<HTMLDivElement | null>(null);

  // Add / Customize Wallet Modal/Panel state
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
      const wRes = await apiFetch<{
        items: WalletBalance[];
        total_combined_balance: number;
      }>(`/api/wallets${qs}`);
      setWallets(wRes.items);
      setTotalCombined(wRes.total_combined_balance);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Gagal memuat data dompet.");
    }
  };

  const loadWalletTransactions = async (
    walletName: string,
    search = txSearch,
    tType = txTypeFilter
  ) => {
    setTxLoading(true);
    try {
      const params = new URLSearchParams({ wallet: walletName });
      if (tType !== "Semua") params.set("tx_type", tType);
      if (search.trim()) params.set("search_memo", search.trim());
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

  useEffect(() => {
    setSelectedWalletName(null);
    loadAll();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [accountId]);

  useEffect(() => {
    if (reviewMode && editorMode === "closed") {
      openCreateEditor();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reviewMode]);

  useEffect(() => {
    if (selectedWalletName) {
      loadWalletTransactions(selectedWalletName, txSearch, txTypeFilter);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedWalletName, txTypeFilter]);

  const handleSelectWallet = (w: WalletBalance) => {
    setSelectedWalletName(w.name);
    setTxSearch("");
    setTxTypeFilter("Semua");
    setTimeout(() => {
      ledgerRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
    }, 60);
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

  const handleDeleteTx = async (txId: number) => {
    try {
      await apiFetch(`/api/transactions/${txId}`, { method: "DELETE" });
      await loadAll();
      if (selectedWalletName) {
        await loadWalletTransactions(selectedWalletName);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Gagal menghapus transaksi.");
    }
  };

  const activeWalletsCount = wallets.filter((w) => w.is_active).length;
  const totalAllIn = wallets.reduce((acc, w) => acc + (w.total_in || 0), 0);
  const totalAllOut = wallets.reduce((acc, w) => acc + (w.total_out || 0), 0);
  const selectedWalletObj = wallets.find((w) => w.name === selectedWalletName) || null;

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

      {/* Clicked Wallet All-Transactions Drawer/Section */}
      {selectedWalletObj && (
        <div
          ref={ledgerRef}
          className="space-y-4 rounded-xl border-2 bg-white p-5 shadow-sm"
          style={{ borderColor: selectedWalletObj.color || "#0F766E" }}
        >
          <div
            className="flex flex-wrap items-center justify-between gap-3 rounded-xl p-3"
            style={{
              backgroundColor: hexToRgba(selectedWalletObj.color || "#0F766E", 0.1),
            }}
          >
            <div className="flex items-center gap-3">
              <div
                className="flex h-10 w-10 items-center justify-center rounded-xl text-white"
                style={{ backgroundColor: selectedWalletObj.color || "#0F766E" }}
              >
                <WalletIcon icon={selectedWalletObj.icon} className="h-5 w-5" />
              </div>
              <div>
                <h3 className="text-base font-bold text-slate-900">
                  Semua Transaksi pada Dompet {selectedWalletObj.name} ({walletTxs.length})
                </h3>
                <p className="text-xs text-slate-600">
                  Saldo: <strong>{formatIDR(selectedWalletObj.balance)}</strong> · Saldo Awal:{" "}
                  {formatIDR(selectedWalletObj.initial_balance)}
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <div className="relative">
                <Search className="absolute left-2.5 top-2 h-4 w-4 text-slate-400" />
                <input
                  value={txSearch}
                  onChange={(e) => setTxSearch(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      loadWalletTransactions(selectedWalletObj.name, txSearch, txTypeFilter);
                    }
                  }}
                  placeholder="Cari memo..."
                  className="rounded-lg border border-slate-300 py-1.5 pl-8 pr-3 text-xs"
                />
              </div>
              <select
                value={txTypeFilter}
                onChange={(e) => setTxTypeFilter(e.target.value)}
                className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
              >
                <option value="Semua">Semua Tipe</option>
                <option value="Expense">Expense</option>
                <option value="Income">Income</option>
                <option value="Transfer">Transfer</option>
              </select>
              <button
                onClick={() =>
                  loadWalletTransactions(selectedWalletObj.name, txSearch, txTypeFilter)
                }
                className="rounded-lg border border-slate-300 bg-slate-50 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100"
              >
                Cari
              </button>
              <button
                onClick={() => setSelectedWalletName(null)}
                className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs font-semibold text-slate-600 hover:bg-slate-100"
              >
                Tutup
              </button>
            </div>
          </div>

          <div className="max-h-[480px] overflow-auto rounded-lg border border-slate-200">
            <table className="min-w-full divide-y divide-slate-200 text-left text-xs">
              <thead className="sticky top-0 z-20 bg-slate-900 text-white">
                <tr>
                  <th className="px-3 py-2.5 font-semibold">Tanggal</th>
                  <th className="px-3 py-2.5 font-semibold">Arah / Tipe</th>
                  <th className="px-3 py-2.5 font-semibold">Kategori</th>
                  <th className="px-3 py-2.5 font-semibold text-right">Dampak Saldo</th>
                  <th className="px-3 py-2.5 font-semibold">Memo</th>
                  <th className="px-3 py-2.5 font-semibold">Dompet Asal/Tujuan</th>
                  <th className="px-3 py-2.5 font-semibold text-center">Hapus</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 bg-white">
                {txLoading ? (
                  <tr>
                    <td colSpan={7} className="py-8 text-center text-slate-500">
                      Memuat semua transaksi dompet {selectedWalletObj.name}...
                    </td>
                  </tr>
                ) : walletTxs.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="py-8 text-center text-slate-500">
                      Belum ada transaksi pada dompet ini.
                    </td>
                  </tr>
                ) : (
                  walletTxs.map((t) => {
                    const eff = t.wallet_effect ?? t.amount;
                    const dirLabel = t.wallet_direction || t.type;
                    return (
                      <tr key={t.id} className="hover:bg-slate-50">
                        <td className="whitespace-nowrap px-3 py-2 text-slate-700">
                          {t.date_display}
                        </td>
                        <td className="whitespace-nowrap px-3 py-2">
                          <span
                            className={`inline-flex rounded-full px-2 py-0.5 font-semibold ${
                              eff > 0
                                ? "bg-emerald-100 text-emerald-800"
                                : eff < 0
                                ? "bg-red-100 text-red-800"
                                : "bg-slate-100 text-slate-700"
                            }`}
                          >
                            {dirLabel}
                          </span>
                        </td>
                        <td className="whitespace-nowrap px-3 py-2 font-medium text-slate-900">
                          {t.category}
                        </td>
                        <td
                          className={`whitespace-nowrap px-3 py-2 text-right font-bold ${
                            eff >= 0 ? "text-emerald-700" : "text-red-700"
                          }`}
                        >
                          {formatIDR(eff, true)}
                        </td>
                        <td className="max-w-xs truncate px-3 py-2 text-slate-600">
                          {t.memo || "-"}
                        </td>
                        <td className="whitespace-nowrap px-3 py-2 text-slate-700">
                          {t.wallet_raw}
                        </td>
                        <td className="whitespace-nowrap px-3 py-2 text-center">
                          <button
                            onClick={() => handleDeleteTx(t.id)}
                            title="Hapus transaksi"
                            className="rounded p-1 text-slate-400 hover:bg-red-50 hover:text-red-700"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
};
