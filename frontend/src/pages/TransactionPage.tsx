import React, { useEffect, useMemo, useState } from "react";
import {
  ArrowLeft,
  ArrowLeftRight,
  ChevronRight,
  Copy,
  Loader2,
  Pencil,
  Plus,
  Trash2,
} from "lucide-react";
import { notifyFeedback } from "../lib/feedback";
import { CategoryPickerPage } from "../components/CategoryPickerPage";
import {
  CATEGORY_ICON_TEMPLATES,
  CategoryIcon,
} from "../components/CategoryVisuals";
import { ColorPickerPanel } from "../components/ColorPalette";
import { WalletPickerPage } from "../components/WalletPickerPage";
import {
  WALLET_ICON_TEMPLATES,
  WalletIcon,
} from "../components/WalletVisuals";
import {
  apiFetch,
  CategoryDetail,
  createCategory,
  createSubcategoryApi,
  createWallet,
  fetchCategories,
  fetchCategoryDetails,
  fetchWallets,
  formatIDR,
  postTransactionIdempotent,
  Preferences,
  TransactionRow,
  updateCategoryStyle,
  WalletBalance,
} from "../lib/api";

import {
  getLastTransferTarget,
  getLastWallet,
  setLastTransferTarget,
  setLastWallet,
} from "../lib/useFormDraft";

export type TransactionPageMode = "detail" | "edit" | "duplicate" | "create";

const MANUAL_DRAFT_KEY = "lokafin_draft_dashboard_manual";

interface TransactionPageProps {
  mode: TransactionPageMode;
  tx?: TransactionRow | null;
  accountId?: number | null;
  preferences?: Preferences;
  onChangeMode: (mode: TransactionPageMode) => void;
  /** Called when leaving the page; `changed` = true if data was created/edited/deleted. */
  onClose: (changed: boolean) => void;
}

function nowDatePart(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(
    d.getDate()
  ).padStart(2, "0")}`;
}

function nowTimePart(): string {
  const d = new Date();
  return `${String(d.getHours()).padStart(2, "0")}:${String(
    d.getMinutes()
  ).padStart(2, "0")}`;
}

function parseDateDisplayToParts(display?: string): {
  datePart: string;
  timePart: string;
} | null {
  if (!display) return null;
  const m = display
    .trim()
    .match(/^(\d{1,2})\/(\d{1,2})\/(\d{4}),\s*(\d{1,2}):(\d{2})\s*(AM|PM)$/i);
  if (!m) return null;
  const mm = m[1].padStart(2, "0");
  const dd = m[2].padStart(2, "0");
  const yyyy = m[3];
  let hh = parseInt(m[4], 10);
  const min = m[5];
  const ampm = m[6].toUpperCase();
  if (ampm === "AM") {
    if (hh === 12) hh = 0;
  } else if (hh !== 12) {
    hh += 12;
  }
  return {
    datePart: `${yyyy}-${mm}-${dd}`,
    timePart: `${String(hh).padStart(2, "0")}:${min}`,
  };
}

function splitTxDateTime(tx?: TransactionRow | null): {
  datePart: string;
  timePart: string;
} {
  if (tx?.timestamp) {
    const iso = String(tx.timestamp).trim();
    if (/^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}/.test(iso)) {
      return {
        datePart: iso.slice(0, 10),
        timePart: iso.slice(11, 16),
      };
    }
  }
  const fromDisplay = parseDateDisplayToParts(tx?.date_display);
  if (fromDisplay) return fromDisplay;
  return { datePart: nowDatePart(), timePart: nowTimePart() };
}

function combineDateTimeToDisplay(datePart: string, timePart: string): string {
  const [yyyy, mm, dd] = datePart.split("-");
  const [hStr, mStr] = (timePart || "00:00").split(":");
  const h24 = parseInt(hStr || "0", 10);
  const min = (mStr || "00").padStart(2, "0");
  const ampm = h24 < 12 ? "AM" : "PM";
  const h12 = h24 % 12 || 12;
  return `${mm}/${dd}/${yyyy}, ${h12}:${min} ${ampm}`;
}

function DetailRow({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-4 py-2.5 text-sm">
      <span className="shrink-0 text-slate-500">{label}</span>
      <span className="min-w-0 break-words text-right font-semibold text-slate-900">
        {value}
      </span>
    </div>
  );
}

export const TransactionPage: React.FC<TransactionPageProps> = ({
  mode,
  tx,
  accountId,
  preferences,
  onChangeMode,
  onClose,
}) => {
  const incomeColor = preferences?.income_color || "#059669";
  const expenseColor = preferences?.expense_color || "#DC2626";

  const [catDetails, setCatDetails] = useState<CategoryDetail[]>([]);
  const [categories, setCategories] = useState<string[]>([]);
  const [wallets, setWallets] = useState<WalletBalance[]>([]);

  const [pickerView, setPickerView] = useState<
    null | "wallet-src" | "wallet-dst" | "category"
  >(null);

  // Inline sub-page for quick-creating Wallet or Category from picker
  const [creatingWallet, setCreatingWallet] = useState(false);
  const [newWName, setNewWName] = useState("");
  const [newWInitBal, setNewWInitBal] = useState("0");
  const [newWExclude, setNewWExclude] = useState(false);
  const [newWColor, setNewWColor] = useState("#0F766E");
  const [newWIcon, setNewWIcon] = useState("wallet");

  const [creatingCat, setCreatingCat] = useState(false);
  const [newCName, setNewCName] = useState("");
  const [newCType, setNewCType] = useState<"INCOME" | "EXPENSE">("EXPENSE");
  const [newCSub, setNewCSub] = useState("");
  const [newCColor, setNewCColor] = useState("#0F766E");
  const [newCIcon, setNewCIcon] = useState("tag");

  const initialSrc = tx ? tx.source_wallet || tx.wallet_raw : getLastWallet("BCA");
  const initialDst = tx ? tx.target_wallet || "" : getLastTransferTarget("SeaBank");
  const initialDT = splitTxDateTime(tx);

  const [datePart, setDatePart] = useState(initialDT.datePart);
  const [timePart, setTimePart] = useState(initialDT.timePart);
  const [type, setType] = useState<"Expense" | "Income" | "Transfer">(
    tx ? tx.type : "Expense"
  );
  const [amount, setAmount] = useState(tx ? String(Math.abs(tx.amount)) : "");
  const [srcWallet, setSrcWallet] = useState(initialSrc);
  const [dstWallet, setDstWallet] = useState(initialDst);
  const [category, setCategory] = useState(tx ? tx.category : "Others");
  const [subcategory, setSubcategory] = useState(tx?.subcategory || "");
  const [memo, setMemo] = useState(tx?.memo || "");

  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);

  // Reset the form whenever a different transaction/mode is shown
  useEffect(() => {
    if (mode === "create" || !tx) {
      let restored: Partial<{
        date: string;
        datePart: string;
        timePart: string;
        type: "Expense" | "Income" | "Transfer";
        amount: string;
        srcWallet: string;
        dstWallet: string;
        category: string;
        subcategory: string;
        memo: string;
      }> | null = null;
      try {
        const raw = window.localStorage.getItem(MANUAL_DRAFT_KEY);
        if (raw) restored = JSON.parse(raw);
      } catch {
        restored = null;
      }
      const parsedOld = parseDateDisplayToParts(restored?.date);
      setDatePart(restored?.datePart || parsedOld?.datePart || nowDatePart());
      setTimePart(restored?.timePart || parsedOld?.timePart || nowTimePart());
      setType(restored?.type || "Expense");
      setAmount(restored?.amount || "");
      setSrcWallet(restored?.srcWallet || getLastWallet("BCA"));
      setDstWallet(restored?.dstWallet || getLastTransferTarget("SeaBank"));
      setCategory(restored?.category || "Others");
      setSubcategory(restored?.subcategory || "");
      setMemo(restored?.memo || "");
    } else {
      const dt = splitTxDateTime(tx);
      setDatePart(dt.datePart);
      setTimePart(dt.timePart);
      setType(tx.type);
      setAmount(String(Math.abs(tx.amount)));
      setSrcWallet(tx.source_wallet || tx.wallet_raw);
      setDstWallet(tx.target_wallet || "");
      setCategory(tx.category);
      setSubcategory(tx.subcategory || "");
      setMemo(tx.memo || "");
    }
    setErr(null);
    setConfirmDelete(false);
    setPickerView(null);
    setCreatingWallet(false);
    setCreatingCat(false);
  }, [tx, mode]);

  // Push history entry when opening picker or sub-create screens; handle Android Back button
  useEffect(() => {
    if (pickerView || creatingWallet || creatingCat) {
      try {
        window.history.pushState({ mcTxSub: true }, "");
      } catch {
        // ignore
      }
    }
  }, [pickerView, creatingWallet, creatingCat]);

  useEffect(() => {
    const onBack = (e: Event) => {
      if (creatingWallet) {
        e.preventDefault();
        setCreatingWallet(false);
        return;
      }
      if (creatingCat) {
        e.preventDefault();
        setCreatingCat(false);
        return;
      }
      if (pickerView) {
        e.preventDefault();
        setPickerView(null);
        return;
      }
      if (confirmDelete) {
        e.preventDefault();
        setConfirmDelete(false);
        return;
      }
      if (mode === "edit") {
        e.preventDefault();
        onChangeMode("detail");
      }
    };
    window.addEventListener("mc-tx-back", onBack);
    return () => window.removeEventListener("mc-tx-back", onBack);
  }, [creatingWallet, creatingCat, pickerView, confirmDelete, mode, onChangeMode]);

  // Persist create-mode draft to localStorage
  useEffect(() => {
    if (mode !== "create") return;
    try {
      window.localStorage.setItem(
        MANUAL_DRAFT_KEY,
        JSON.stringify({
          datePart,
          timePart,
          type,
          amount,
          srcWallet,
          dstWallet,
          category,
          subcategory,
          memo,
        })
      );
    } catch {
      // ignore storage errors
    }
  }, [
    mode,
    datePart,
    timePart,
    type,
    amount,
    srcWallet,
    dstWallet,
    category,
    subcategory,
    memo,
  ]);

  const reloadMeta = async () => {
    const [dRes, cRes, wRes] = await Promise.all([
      fetchCategoryDetails().catch(() => null),
      fetchCategories(false).catch(() => []),
      fetchWallets(false, true, accountId).catch(() => []),
    ]);
    if (dRes) setCatDetails(dRes.details);
    setCategories(cRes);
    setWallets(wRes);
  };

  useEffect(() => {
    reloadMeta();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [accountId]);

  const handleQuickCreateWallet = async (e: React.FormEvent) => {
    e.preventDefault();
    const clean = newWName.trim();
    if (!clean) {
      setErr("Nama dompet wajib diisi.");
      return;
    }
    setBusy(true);
    setErr(null);
    try {
      await createWallet(
        clean,
        parseFloat(newWInitBal || "0") || 0,
        newWColor,
        newWIcon,
        {
          account_id: accountId || 1,
          exclude_from_balance: newWExclude,
        }
      );
      await reloadMeta();
      if (pickerView === "wallet-dst") {
        setDstWallet(clean);
      } else {
        setSrcWallet(clean);
      }
      setNewWName("");
      setNewWInitBal("0");
      setNewWExclude(false);
      setCreatingWallet(false);
      setPickerView(null);
      notifyFeedback("success", `Dompet "${clean}" berhasil ditambahkan.`);
    } catch (error) {
      const msg = error instanceof Error ? error.message : "Gagal menambah dompet.";
      setErr(msg);
      notifyFeedback("error", msg);
    } finally {
      setBusy(false);
    }
  };

  const handleQuickCreateCategory = async (e: React.FormEvent) => {
    e.preventDefault();
    const clean = newCName.trim();
    if (!clean) {
      setErr("Nama kategori wajib diisi.");
      return;
    }
    setBusy(true);
    setErr(null);
    try {
      const res = await createCategory(clean);
      await updateCategoryStyle(res.category, {
        color: newCColor,
        icon: newCIcon,
        type: newCType,
      });
      const subClean = newCSub.trim();
      if (subClean) {
        await createSubcategoryApi(res.category, subClean);
      }
      await reloadMeta();
      setCategory(res.category);
      setSubcategory(subClean);
      setNewCName("");
      setNewCSub("");
      setCreatingCat(false);
      setPickerView(null);
      notifyFeedback("success", `Kategori "${res.category}" berhasil ditambahkan.`);
    } catch (error) {
      const msg = error instanceof Error ? error.message : "Gagal menambah kategori.";
      setErr(msg);
      notifyFeedback("error", msg);
    } finally {
      setBusy(false);
    }
  };

  const handleQuickCreateSubcategory = async (catName: string, subName: string) => {
    const clean = subName.trim();
    if (!clean) return;
    setBusy(true);
    setErr(null);
    try {
      await createSubcategoryApi(catName, clean);
      await reloadMeta();
      setCategory(catName);
      setSubcategory(clean);
      setPickerView(null);
      notifyFeedback("success", `Subkategori "${clean}" berhasil ditambahkan.`);
    } catch (error) {
      const msg = error instanceof Error ? error.message : "Gagal menambah subkategori.";
      setErr(msg);
      notifyFeedback("error", msg);
    } finally {
      setBusy(false);
    }
  };

  const catStyle = tx ? catDetails.find((c) => c.name === tx.category) : undefined;
  const isTransfer = tx ? tx.type === "Transfer" : type === "Transfer";
  const iconBg = isTransfer ? "#0284C7" : catStyle?.color || "#0F766E";
  const amtColor = isTransfer
    ? "#0284C7"
    : tx?.type === "Income"
    ? incomeColor
    : expenseColor;
  const amtText = tx
    ? isTransfer
      ? formatIDR(Math.abs(tx.amount))
      : formatIDR(tx.type === "Expense" ? -Math.abs(tx.amount) : Math.abs(tx.amount))
    : formatIDR(0);

  const activeWallets = useMemo(
    () => wallets.filter((w) => !w.is_archived),
    [wallets]
  );

  const mergedCategories = useMemo<CategoryDetail[]>(() => {
    const byName = new Map<string, CategoryDetail>();
    for (const c of catDetails) {
      byName.set(c.name, c);
    }
    for (const name of categories) {
      if (name !== "Transfer" && !byName.has(name)) {
        byName.set(name, {
          name,
          color: "#0F766E",
          icon: "tag",
          type: "EXPENSE",
          subcategories: [],
          tx_count: 0,
          expense_count: 0,
          income_count: 0,
          total_expense: 0,
          total_income: 0,
          net_amount: 0,
          expense_share_pct: 0,
          rule_count: 0,
          is_deletable: false,
        });
      }
    }
    return Array.from(byName.values());
  }, [catDetails, categories]);

  const srcWalletObj = activeWallets.find((w) => w.name === srcWallet);
  const dstWalletObj = activeWallets.find((w) => w.name === dstWallet);
  const selectedCatObj = mergedCategories.find((c) => c.name === category);

  const buildPayload = (): Record<string, unknown> | null => {
    const amt = parseFloat(amount);
    if (!amt || amt <= 0) {
      setErr("Nominal harus lebih dari 0.");
      return null;
    }
    if (!datePart || !timePart) {
      setErr("Tanggal dan waktu wajib diisi.");
      return null;
    }
    if (!srcWallet) {
      setErr("Dompet wajib dipilih.");
      return null;
    }
    if (type === "Transfer") {
      if (!dstWallet) {
        setErr("Dompet tujuan wajib dipilih untuk Transfer.");
        return null;
      }
      if (dstWallet === srcWallet) {
        setErr("Dompet sumber dan tujuan tidak boleh sama untuk Transfer.");
        return null;
      }
    }
    return {
      timestamp: combineDateTimeToDisplay(datePart, timePart),
      type,
      category: type === "Transfer" ? "Transfer" : category || "Others",
      subcategory: type === "Transfer" ? "" : subcategory,
      amount: amt,
      currency: tx?.currency || "IDR",
      memo: memo.trim(),
      wallet_raw: type === "Transfer" ? `${srcWallet} -> ${dstWallet}` : srcWallet,
    };
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr(null);
    const payload = buildPayload();
    if (!payload) return;
    setBusy(true);
    try {
      if (mode === "edit" && tx) {
        await apiFetch(`/api/transactions/${tx.id}`, {
          method: "PUT",
          body: JSON.stringify(payload),
        });
        notifyFeedback("success", "Perubahan transaksi berhasil disimpan.");
      } else {
        const res = await postTransactionIdempotent(
          { ...payload, fee_amount: 0 },
          `${mode === "duplicate" ? "Duplikat" : type}: ${memo.trim() || category}`
        );
        if (!res.queued && res.inserted === 0) {
          const dupMsg =
            "Transaksi identik sudah ada (terdeteksi duplikat). Ubah tanggal, nominal, atau memo lalu simpan lagi.";
          setErr(dupMsg);
          notifyFeedback("error", dupMsg);
          setBusy(false);
          return;
        }
        setLastWallet(srcWallet);
        if (type === "Transfer") {
          setLastTransferTarget(dstWallet);
        }
        if (mode === "create") {
          try {
            window.localStorage.removeItem(MANUAL_DRAFT_KEY);
          } catch {
            // ignore
          }
        }
        notifyFeedback(
          res.queued ? "info" : "success",
          res.queued
            ? "Offline: transaksi masuk Offline Queue & akan sync otomatis."
            : mode === "duplicate"
            ? "Duplikat transaksi berhasil disimpan."
            : "Transaksi berhasil disimpan."
        );
      }
      onClose(true);
    } catch (error) {
      const msg = error instanceof Error ? error.message : "Gagal menyimpan transaksi.";
      setErr(msg);
      notifyFeedback("error", msg);
    } finally {
      setBusy(false);
    }
  };

  const handleDelete = async () => {
    if (!tx) return;
    setBusy(true);
    setErr(null);
    try {
      await apiFetch(`/api/transactions/${tx.id}`, { method: "DELETE" });
      notifyFeedback("success", "Transaksi berhasil dihapus.");
      onClose(true);
    } catch (error) {
      const msg = error instanceof Error ? error.message : "Gagal menghapus transaksi.";
      setErr(msg);
      notifyFeedback("error", msg);
      setConfirmDelete(false);
    } finally {
      setBusy(false);
    }
  };

  /* ---------------------------- Detail view ---------------------------- */
  if (mode === "detail" && tx) {
    return (
      <div className="mx-auto max-w-xl space-y-4">
        <button
          type="button"
          onClick={() => onClose(false)}
          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
        >
          <ArrowLeft className="h-4 w-4" />
          Kembali
        </button>

        {err && (
          <div className="rounded-lg border border-red-300 bg-red-50 px-3 py-2 text-xs font-semibold text-red-800">
            {err}
          </div>
        )}

        <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
          <div className="flex items-center gap-3 border-b border-slate-100 px-4 py-4">
            <span
              className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full text-white"
              style={{ backgroundColor: iconBg }}
            >
              {isTransfer ? (
                <ArrowLeftRight className="h-5 w-5" />
              ) : (
                <CategoryIcon icon={catStyle?.icon || "tag"} className="h-5 w-5" />
              )}
            </span>
            <div className="min-w-0 flex-1">
              <div className="truncate text-sm font-bold text-slate-900">
                {tx.memo?.trim() || tx.category}
              </div>
              <div className="text-xs text-slate-500">{tx.type}</div>
            </div>
            <div className="text-right text-lg font-extrabold" style={{ color: amtColor }}>
              {amtText}
            </div>
          </div>

          <div className="divide-y divide-slate-100 px-4">
            <DetailRow label="Tanggal" value={tx.date_display} />
            <DetailRow label="Tipe" value={tx.type} />
            {!isTransfer && (
              <DetailRow
                label="Kategori"
                value={tx.subcategory ? `${tx.category} · ${tx.subcategory}` : tx.category}
              />
            )}
            <DetailRow
              label={isTransfer ? "Dari → Ke" : "Dompet"}
              value={isTransfer ? `${tx.source_wallet} → ${tx.target_wallet}` : tx.wallet_raw}
            />
            <DetailRow label="Memo" value={tx.memo?.trim() || "-"} />
            <DetailRow label="Mata Uang" value={tx.currency || "IDR"} />
            {tx.source_file && <DetailRow label="Sumber Data" value={tx.source_file} />}
          </div>
        </div>

        <div className="grid grid-cols-3 gap-2">
          <button
            type="button"
            onClick={() => onChangeMode("duplicate")}
            className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-slate-300 bg-white py-2.5 text-xs font-semibold text-slate-800 hover:bg-slate-50"
          >
            <Copy className="h-4 w-4" />
            Duplikat
          </button>
          <button
            type="button"
            onClick={() => onChangeMode("edit")}
            className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-teal-700 py-2.5 text-xs font-semibold text-white hover:bg-teal-800"
          >
            <Pencil className="h-4 w-4" />
            Edit
          </button>
          <button
            type="button"
            onClick={() => setConfirmDelete(true)}
            className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-red-300 bg-red-50 py-2.5 text-xs font-semibold text-red-800 hover:bg-red-100"
          >
            <Trash2 className="h-4 w-4" />
            Hapus
          </button>
        </div>

        {confirmDelete && (
          <div
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4"
            onClick={() => !busy && setConfirmDelete(false)}
          >
            <div
              role="alertdialog"
              aria-modal="true"
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-sm space-y-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-2xl"
            >
              <div>
                <h3 className="text-base font-bold text-slate-900">Hapus transaksi?</h3>
                <p className="mt-1 text-sm text-slate-600">
                  {tx.memo?.trim() || tx.category} · {amtText}. Tindakan ini tidak dapat
                  dibatalkan.
                </p>
              </div>
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => setConfirmDelete(false)}
                  className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                >
                  Batal
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={handleDelete}
                  className="rounded-lg bg-red-600 px-4 py-2 text-xs font-semibold text-white hover:bg-red-700 disabled:opacity-60"
                >
                  {busy ? "Menghapus..." : "Ya, Hapus"}
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    );
  }

  /* ------------------------ Sub-menu: Quick Create Wallet ------------------------ */
  if ((pickerView === "wallet-src" || pickerView === "wallet-dst") && creatingWallet) {
    return (
      <div className="mx-auto max-w-xl space-y-3">
        <div className="flex items-center justify-between rounded-xl border border-slate-200 bg-white px-3 py-2.5 shadow-sm">
          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={() => setCreatingWallet(false)}
              aria-label="Kembali"
              className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-slate-700 hover:bg-slate-100"
            >
              <ArrowLeft className="h-5 w-5" />
            </button>
            <h2 className="text-base font-bold text-slate-900">Tambah Dompet Baru</h2>
          </div>
        </div>

        <form
          onSubmit={handleQuickCreateWallet}
          className="space-y-4 rounded-xl border border-slate-200 bg-white p-4 shadow-sm"
        >
          {err && (
            <div className="rounded-lg border border-red-300 bg-red-50 px-3 py-2 text-xs font-semibold text-red-800">
              {err}
            </div>
          )}
          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-700">
              Nama Dompet
            </label>
            <input
              value={newWName}
              onChange={(e) => setNewWName(e.target.value)}
              placeholder="Contoh: OVO, Mandiri, Tabungan"
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              required
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-700">
              Saldo Awal (IDR)
            </label>
            <input
              type="number"
              step="any"
              value={newWInitBal}
              onChange={(e) => setNewWInitBal(e.target.value)}
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            />
          </div>
          <label className="flex items-center justify-between rounded-lg border border-slate-200 bg-slate-50 px-3 py-2.5 text-xs font-semibold text-slate-800">
            <span>Exclude from total (kecualikan dari total saldo)</span>
            <input
              type="checkbox"
              checked={newWExclude}
              onChange={(e) => setNewWExclude(e.target.checked)}
              className="h-4 w-4 rounded border-slate-300 text-teal-700"
            />
          </label>
          <ColorPickerPanel
            label="Warna Dompet"
            value={newWColor}
            onChange={setNewWColor}
          />
          <div>
            <label className="mb-1.5 block text-xs font-semibold text-slate-700">
              Ikon Dompet
            </label>
            <div className="grid grid-cols-6 gap-2 sm:grid-cols-8">
              {WALLET_ICON_TEMPLATES.map((tpl) => {
                const active = newWIcon === tpl.id;
                return (
                  <button
                    key={tpl.id}
                    type="button"
                    onClick={() => setNewWIcon(tpl.id)}
                    title={tpl.label}
                    className={`flex h-10 items-center justify-center rounded-lg border transition ${
                      active
                        ? "border-teal-700 bg-teal-50 text-teal-800 ring-2 ring-teal-500/30"
                        : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
                    }`}
                  >
                    <WalletIcon icon={tpl.id} className="h-4 w-4" />
                  </button>
                );
              })}
            </div>
          </div>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => setCreatingWallet(false)}
              className="rounded-lg border border-slate-300 bg-white px-4 py-2.5 text-sm font-semibold text-slate-700"
            >
              Batal
            </button>
            <button
              type="submit"
              disabled={busy}
              className="flex-1 rounded-lg bg-teal-700 py-2.5 text-sm font-semibold text-white hover:bg-teal-800 disabled:opacity-60"
            >
              {busy ? "Menyimpan..." : "Simpan & Pilih"}
            </button>
          </div>
        </form>
      </div>
    );
  }

  /* ------------------------ Sub-menu: Select Wallet ------------------------ */
  if (pickerView === "wallet-src" || pickerView === "wallet-dst") {
    const selectedName = pickerView === "wallet-src" ? srcWallet : dstWallet;
    return (
      <WalletPickerPage
        title={pickerView === "wallet-dst" ? "Pilih Dompet Tujuan" : "Select wallet"}
        wallets={activeWallets}
        selectedWallet={selectedName}
        onSelect={(name) => {
          if (pickerView === "wallet-src") {
            setSrcWallet(name);
          } else {
            setDstWallet(name);
          }
          setPickerView(null);
        }}
        onBack={() => setPickerView(null)}
        onAddNew={() => {
          setErr(null);
          setCreatingWallet(true);
        }}
      />
    );
  }

  /* ------------------------ Sub-menu: Quick Create Category ------------------------ */
  if (pickerView === "category" && creatingCat) {
    return (
      <div className="mx-auto max-w-xl space-y-3">
        <div className="flex items-center justify-between rounded-xl border border-slate-200 bg-white px-3 py-2.5 shadow-sm">
          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={() => setCreatingCat(false)}
              aria-label="Kembali"
              className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-slate-700 hover:bg-slate-100"
            >
              <ArrowLeft className="h-5 w-5" />
            </button>
            <h2 className="text-base font-bold text-slate-900">Tambah Kategori Baru</h2>
          </div>
        </div>

        <form
          onSubmit={handleQuickCreateCategory}
          className="space-y-4 rounded-xl border border-slate-200 bg-white p-4 shadow-sm"
        >
          {err && (
            <div className="rounded-lg border border-red-300 bg-red-50 px-3 py-2 text-xs font-semibold text-red-800">
              {err}
            </div>
          )}
          <div className="grid grid-cols-2 gap-2">
            {(["EXPENSE", "INCOME"] as const).map((t) => (
              <button
                key={t}
                type="button"
                onClick={() => setNewCType(t)}
                className={`rounded-lg border py-2 text-xs font-bold transition ${
                  newCType === t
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
          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-700">
              Nama Kategori
            </label>
            <input
              value={newCName}
              onChange={(e) => setNewCName(e.target.value)}
              placeholder="Contoh: Makan, Hiburan, Bonus"
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              required
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-700">
              Subkategori Pertama (Opsional)
            </label>
            <input
              value={newCSub}
              onChange={(e) => setNewCSub(e.target.value)}
              placeholder="Contoh: Jajan, Online Food"
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            />
          </div>
          <ColorPickerPanel
            label="Warna Kategori"
            value={newCColor}
            onChange={setNewCColor}
          />
          <div>
            <label className="mb-1.5 block text-xs font-semibold text-slate-700">
              Ikon Kategori
            </label>
            <div className="grid max-h-44 grid-cols-6 gap-2 overflow-y-auto sm:grid-cols-8">
              {CATEGORY_ICON_TEMPLATES.slice(0, 32).map((tpl) => {
                const active = newCIcon === tpl.id;
                return (
                  <button
                    key={tpl.id}
                    type="button"
                    onClick={() => setNewCIcon(tpl.id)}
                    title={tpl.label}
                    className={`flex h-10 items-center justify-center rounded-lg border transition ${
                      active
                        ? "border-teal-700 bg-teal-50 text-teal-800 ring-2 ring-teal-500/30"
                        : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
                    }`}
                  >
                    <CategoryIcon icon={tpl.id} className="h-4 w-4" />
                  </button>
                );
              })}
            </div>
          </div>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => setCreatingCat(false)}
              className="rounded-lg border border-slate-300 bg-white px-4 py-2.5 text-sm font-semibold text-slate-700"
            >
              Batal
            </button>
            <button
              type="submit"
              disabled={busy}
              className="flex-1 rounded-lg bg-teal-700 py-2.5 text-sm font-semibold text-white hover:bg-teal-800 disabled:opacity-60"
            >
              {busy ? "Menyimpan..." : "Simpan & Pilih"}
            </button>
          </div>
        </form>
      </div>
    );
  }

  /* ------------------------ Sub-menu: Select Category ------------------------ */
  if (pickerView === "category") {
    return (
      <CategoryPickerPage
        title="Select Category"
        categories={mergedCategories}
        selectedCategory={category}
        selectedSubcategory={subcategory}
        initialTab={type === "Income" ? "INCOME" : "EXPENSE"}
        allowSubcategories
        onSelect={(catName, subName) => {
          setCategory(catName);
          setSubcategory(subName);
          setPickerView(null);
        }}
        onBack={() => setPickerView(null)}
        onAddNew={(activeTab) => {
          setErr(null);
          setNewCType(activeTab);
          setCreatingCat(true);
        }}
        onQuickAddSubcategory={handleQuickCreateSubcategory}
      />
    );
  }

  /* ------------------------ Create / Edit / Duplicate form ------------------------ */
  const isEdit = mode === "edit";
  const isCreate = mode === "create";
  return (
    <div className="mx-auto max-w-xl space-y-4">
      <button
        type="button"
        onClick={() => (isEdit ? onChangeMode("detail") : onClose(false))}
        className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
      >
        <ArrowLeft className="h-4 w-4" />
        Kembali
      </button>

      <form
        onSubmit={handleSave}
        className="space-y-3.5 rounded-xl border border-slate-200 bg-white p-4 shadow-sm"
      >
        <div>
          <h2 className="text-base font-bold text-slate-900">
            {isEdit
              ? "Edit Transaksi"
              : isCreate
              ? "Tambah Transaksi"
              : "Duplikat Transaksi"}
          </h2>
          <p className="text-[11px] text-slate-500">
            {isEdit
              ? "Ubah data lalu simpan perubahan."
              : isCreate
              ? "Catat transaksi manual baru."
              : "Data disalin dari transaksi asal. Ubah seperlunya lalu simpan sebagai transaksi baru."}
          </p>
        </div>

        {err && (
          <div className="rounded-lg border border-red-300 bg-red-50 px-3 py-2 text-xs font-semibold text-red-800">
            {err}
          </div>
        )}

        <div className="grid grid-cols-3 gap-1.5">
          {(["Expense", "Income", "Transfer"] as const).map((t) => (
            <button
              key={t}
              type="button"
              onClick={() => setType(t)}
              className={`rounded-lg border py-1.5 text-xs font-bold transition ${
                type === t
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

        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-700">
              Tanggal
            </label>
            <input
              type="date"
              value={datePart}
              onChange={(e) => setDatePart(e.target.value)}
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              required
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-700">
              Waktu
            </label>
            <input
              type="time"
              value={timePart}
              onChange={(e) => setTimePart(e.target.value)}
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              required
            />
          </div>
        </div>

        <div>
          <label className="mb-1 block text-xs font-semibold text-slate-700">
            Nominal (IDR)
          </label>
          <input
            type="number"
            min="1"
            step="any"
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
            className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-bold"
            required
          />
        </div>

        <div className={`grid gap-2.5 ${type === "Transfer" ? "grid-cols-2" : "grid-cols-1"}`}>
          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-700">
              {type === "Transfer" ? "Dari Dompet" : "Dompet"}
            </label>
            <button
              type="button"
              onClick={() => setPickerView("wallet-src")}
              className="flex w-full items-center justify-between gap-2 rounded-lg border border-slate-300 bg-white px-3 py-2 text-left text-sm transition hover:bg-slate-50"
            >
              <span className="flex min-w-0 items-center gap-2.5">
                <span
                  className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-white"
                  style={{ backgroundColor: srcWalletObj?.color || "#0F766E" }}
                >
                  <WalletIcon
                    icon={srcWalletObj?.icon || "wallet"}
                    className="h-3.5 w-3.5"
                  />
                </span>
                <span className="truncate font-semibold text-slate-900">
                  {srcWallet || "Pilih dompet"}
                </span>
              </span>
              <ChevronRight className="h-4 w-4 shrink-0 text-slate-400" />
            </button>
          </div>
          {type === "Transfer" && (
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700">
                Ke Dompet
              </label>
              <button
                type="button"
                onClick={() => setPickerView("wallet-dst")}
                className="flex w-full items-center justify-between gap-2 rounded-lg border border-slate-300 bg-white px-3 py-2 text-left text-sm transition hover:bg-slate-50"
              >
                <span className="flex min-w-0 items-center gap-2.5">
                  <span
                    className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-white"
                    style={{ backgroundColor: dstWalletObj?.color || "#0284C7" }}
                  >
                    <WalletIcon
                      icon={dstWalletObj?.icon || "wallet"}
                      className="h-3.5 w-3.5"
                    />
                  </span>
                  <span className="truncate font-semibold text-slate-900">
                    {dstWallet || "Pilih dompet tujuan"}
                  </span>
                </span>
                <ChevronRight className="h-4 w-4 shrink-0 text-slate-400" />
              </button>
            </div>
          )}
        </div>

        {type !== "Transfer" && (
          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-700">
              Kategori
            </label>
            <button
              type="button"
              onClick={() => setPickerView("category")}
              className="flex w-full items-center justify-between gap-2 rounded-lg border border-slate-300 bg-white px-3 py-2 text-left text-sm transition hover:bg-slate-50"
            >
              <span className="flex min-w-0 items-center gap-2.5">
                <span
                  className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-white"
                  style={{ backgroundColor: selectedCatObj?.color || "#0F766E" }}
                >
                  <CategoryIcon
                    icon={selectedCatObj?.icon || "tag"}
                    className="h-3.5 w-3.5"
                  />
                </span>
                <span className="truncate font-semibold text-slate-900">
                  {subcategory ? `${category} · ${subcategory}` : category || "Pilih kategori"}
                </span>
              </span>
              <ChevronRight className="h-4 w-4 shrink-0 text-slate-400" />
            </button>
          </div>
        )}

        <div>
          <label className="mb-1 block text-xs font-semibold text-slate-700">Memo</label>
          <input
            value={memo}
            onChange={(e) => setMemo(e.target.value)}
            className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
          />
        </div>

        <div className="flex gap-2 pt-1">
          <button
            type="button"
            disabled={busy}
            onClick={() => (isEdit ? onChangeMode("detail") : onClose(false))}
            className="rounded-lg border border-slate-300 bg-white px-4 py-2.5 text-sm font-semibold text-slate-700 hover:bg-slate-50"
          >
            Batal
          </button>
          <button
            type="submit"
            disabled={busy}
            className="inline-flex flex-1 items-center justify-center gap-2 rounded-lg bg-teal-700 py-2.5 text-sm font-semibold text-white hover:bg-teal-800 disabled:opacity-60"
          >
            {busy && <Loader2 className="h-4 w-4 animate-spin" />}
            <span>
              {busy ? "Menyimpan..." : isEdit ? "Simpan Perubahan" : "Simpan Sebagai Transaksi Baru"}
            </span>
          </button>
        </div>
      </form>
    </div>
  );
};
