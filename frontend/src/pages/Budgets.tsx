import React, { useEffect, useState } from "react";
import { Copy, Plus, RotateCcw, Trash2 } from "lucide-react";
import { CategoryIcon } from "../components/CategoryVisuals";
import { cardSurfaceStyle } from "../components/ColorPalette";
import {
  apiFetch,
  BudgetStatusResponse,
  createCategory,
  currentMonthKey,
  formatIDR,
} from "../lib/api";
import { useTheme } from "../lib/theme";
import { notifyFeedback } from "../lib/feedback";
import { useFormDraft } from "../lib/useFormDraft";

const BADGE_CLASS: Record<string, string> = {
  SAFE: "border-emerald-300 bg-emerald-100 text-emerald-800",
  "NEAR LIMIT": "border-amber-300 bg-amber-100 text-amber-900",
  "OVER BUDGET": "border-red-300 bg-red-100 text-red-800",
};

const BAR_CLASS: Record<string, string> = {
  SAFE: "bg-emerald-600",
  "NEAR LIMIT": "bg-amber-500",
  "OVER BUDGET": "bg-red-600",
};

const FALLBACK_CATEGORIES = [
  "Belanja",
  "IndiHome",
  "Kos",
  "Laundry",
  "Listrik",
  "Makan",
  "Obat",
  "Pulsa/Kuota",
  "Transportasi",
  "YouTube Premium",
  "Others",
];

export const Budgets: React.FC = () => {
  const { isDark } = useTheme();
  const [monthKey, setMonthKey] = useState<string>(currentMonthKey());
  const [data, setData] = useState<BudgetStatusResponse | null>(null);
  const {
    draft: budgetDraft,
    setField: setBudgetField,
    isDirty: budgetIsDirty,
    clearDraft: clearBudgetDraft,
    confirmAndDiscard: confirmDiscardBudget,
  } = useFormDraft(
    "lokafin_draft_budgets_form",
    {
      category: "Makan",
      limitAmount: "1500000",
      rollover: false,
    },
    ["category", "limitAmount", "rollover"]
  );
  const category = budgetDraft.category;
  const limitAmount = budgetDraft.limitAmount;
  const rollover = budgetDraft.rollover;

  const [copyWithRollover, setCopyWithRollover] = useState(true);
  const [copyBusy, setCopyBusy] = useState(false);
  const [showAddCat, setShowAddCat] = useState(false);
  const [newCatInput, setNewCatInput] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);

  const categoryOptions =
    data?.categories && data.categories.length > 0 ? data.categories : FALLBACK_CATEGORIES;

  const loadBudgets = async (mk = monthKey) => {
    setError(null);
    try {
      const res = await apiFetch<BudgetStatusResponse>(
        `/api/budgets?month=${encodeURIComponent(mk)}`
      );
      setData(res);
      if (res.categories && res.categories.length > 0) {
        if (category !== "__UNLISTED__" && !res.categories.includes(category)) {
          setBudgetField("category", res.categories[0]);
        }
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "Gagal memuat anggaran.");
    }
  };

  useEffect(() => {
    loadBudgets(monthKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [monthKey]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setInfo(null);
    const limitVal = parseFloat(limitAmount);
    const resolvedCategory =
      category === "__UNLISTED__" || !categoryOptions.includes(category)
        ? "Others"
        : category;
    if (!limitVal || limitVal <= 0) {
      setError("Batas nominal wajib diisi (> 0).");
      return;
    }
    try {
      await apiFetch("/api/budgets", {
        method: "POST",
        body: JSON.stringify({
          category: resolvedCategory,
          month_key: monthKey,
          limit_amount: limitVal,
          rollover_enabled: rollover,
        }),
      });
      const okMsg = `Anggaran kategori ${resolvedCategory} untuk ${monthKey} tersimpan.`;
      setInfo(okMsg);
      notifyFeedback("success", okMsg);
      clearBudgetDraft({ category: resolvedCategory, limitAmount: "1500000", rollover: false });
      await loadBudgets(monthKey);
    } catch (err) {
      const eMsg = err instanceof Error ? err.message : "Gagal menyimpan anggaran.";
      setError(eMsg);
      notifyFeedback("error", eMsg);
    }
  };

  const handleCopyPreviousMonth = async () => {
    setCopyBusy(true);
    setError(null);
    setInfo(null);
    try {
      const res = await apiFetch<{
        source_month: string;
        target_month: string;
        copied_count: number;
        skipped_count: number;
        status: BudgetStatusResponse;
      }>("/api/budgets/copy-previous", {
        method: "POST",
        body: JSON.stringify({
          month_key: monthKey,
          enable_rollover: copyWithRollover,
          overwrite: false,
        }),
      });
      setData(res.status);
      if (res.copied_count === 0 && res.skipped_count === 0) {
        const msg = `Tidak ada anggaran di bulan sebelumnya (${res.source_month}) untuk disalin.`;
        setInfo(msg);
        notifyFeedback("info", msg);
      } else {
        const msg =
          `Berhasil menyalin ${res.copied_count} anggaran dari ${res.source_month} ke ${res.target_month}` +
          (res.skipped_count > 0 ? ` (${res.skipped_count} kategori sudah ada & dilewati).` : ".");
        setInfo(msg);
        notifyFeedback("success", msg);
      }
    } catch (err) {
      const eMsg = err instanceof Error ? err.message : "Gagal menyalin anggaran bulan lalu.";
      setError(eMsg);
      notifyFeedback("error", eMsg);
    } finally {
      setCopyBusy(false);
    }
  };

  const handleDelete = async (id: number) => {
    try {
      await apiFetch(`/api/budgets/${id}`, { method: "DELETE" });
      notifyFeedback("success", "Anggaran berhasil dihapus.");
      await loadBudgets(monthKey);
    } catch (err) {
      const eMsg = err instanceof Error ? err.message : "Gagal menghapus anggaran.";
      setError(eMsg);
      notifyFeedback("error", eMsg);
    }
  };

  const handleQuickAddCategory = async () => {
    if (!newCatInput.trim()) return;
    setError(null);
    setInfo(null);
    try {
      const res = await createCategory(newCatInput.trim());
      setNewCatInput("");
      setShowAddCat(false);
      await loadBudgets(monthKey);
      setBudgetField("category", res.category);
      setInfo(`Kategori "${res.category}" ditambahkan.`);
      notifyFeedback("success", `Kategori "${res.category}" ditambahkan.`);
    } catch (err) {
      const eMsg = err instanceof Error ? err.message : "Gagal menambah kategori.";
      setError(eMsg);
      notifyFeedback("error", eMsg);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
        <div>
          <h2 className="text-lg font-bold text-slate-900">
            Anggaran Bulanan per Kategori
          </h2>
          <p className="text-xs text-slate-600">
            Dihitung otomatis dari transaksi <strong>Expense</strong> bulan terpilih (Transfer dikecualikan).
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <label className="text-xs font-semibold text-slate-700">Bulan:</label>
          <input
            type="month"
            value={monthKey}
            onChange={(e) => setMonthKey(e.target.value)}
            className="rounded-lg border border-slate-300 px-3 py-1.5 text-sm font-medium"
          />
          <button
            type="button"
            onClick={() => setMonthKey("2026-12")}
            className="whitespace-nowrap rounded-lg border border-slate-300 bg-slate-50 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100"
          >
            Des 2026
          </button>
          <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs font-medium text-slate-700">
            <input
              type="checkbox"
              checked={copyWithRollover}
              onChange={(e) => setCopyWithRollover(e.target.checked)}
              className="h-3.5 w-3.5 rounded border-slate-300 text-teal-700"
            />
            Rollover
          </label>
          <button
            type="button"
            disabled={copyBusy}
            onClick={handleCopyPreviousMonth}
            className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg border border-teal-300 bg-teal-50 px-3 py-1.5 text-xs font-semibold text-teal-800 hover:bg-teal-100 disabled:opacity-60"
          >
            <Copy className="h-3.5 w-3.5" />
            Salin Anggaran Bulan Lalu
          </button>
        </div>
      </div>

      {error && (
        <div className="rounded-lg border border-red-300 bg-red-50 px-4 py-3 text-sm font-medium text-red-800">
          {error}
        </div>
      )}
      {info && (
        <div className="rounded-lg border border-emerald-300 bg-emerald-50 px-4 py-3 text-sm font-medium text-emerald-800">
          {info}
        </div>
      )}

      {/* Create / Update Budget Form */}
      <form
        onSubmit={handleSave}
        className="grid grid-cols-1 gap-3 rounded-xl border border-slate-200 bg-white p-4 shadow-sm sm:grid-cols-4"
      >
        <div>
          <div className="mb-1 flex items-center justify-between">
            <label className="text-xs font-semibold text-slate-700">
              Kategori
            </label>
            <button
              type="button"
              onClick={() => setShowAddCat((v) => !v)}
              className="text-[11px] font-semibold text-teal-700 hover:underline"
            >
              {showAddCat ? "Tutup" : "+ Tambah Kategori"}
            </button>
          </div>
          {showAddCat && (
            <div className="mb-2 flex gap-1">
              <input
                value={newCatInput}
                onChange={(e) => setNewCatInput(e.target.value)}
                placeholder="Nama kategori..."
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
            value={category}
            onChange={(e) => setBudgetField("category", e.target.value)}
            className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
            required
          >
            {categoryOptions.map((cat) => (
              <option key={cat} value={cat}>
                {cat}
              </option>
            ))}
            <option value="__UNLISTED__">
              Belum ada di daftar (Otomatis &rarr; Others)
            </option>
          </select>
        </div>
        <div>
          <label className="mb-1 block text-xs font-semibold text-slate-700">
            Batas Anggaran (IDR)
          </label>
          <input
            type="number"
            min="1"
            step="any"
            value={limitAmount}
            onChange={(e) => setBudgetField("limitAmount", e.target.value)}
            className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            required
          />
        </div>
        <div className="flex items-end pb-2">
          <label className="inline-flex cursor-pointer items-center gap-2 text-sm font-medium text-slate-700">
            <input
              type="checkbox"
              checked={rollover}
              onChange={(e) => setBudgetField("rollover", e.target.checked)}
              className="h-4 w-4 rounded border-slate-300 text-teal-700"
            />
            Aktifkan Rollover Bulan Lalu
          </label>
        </div>
        <div className="flex items-end gap-2">
          <button
            type="submit"
            className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-lg bg-teal-700 px-4 py-2 text-sm font-semibold text-white hover:bg-teal-800"
          >
            <Plus className="h-4 w-4" />
            Simpan Anggaran
          </button>
          {budgetIsDirty && (
            <button
              type="button"
              title="Reset draf form"
              onClick={() => confirmDiscardBudget()}
              className="inline-flex items-center justify-center rounded-lg border border-slate-300 bg-slate-50 px-2.5 py-2 text-slate-700 hover:bg-slate-100"
            >
              <RotateCcw className="h-4 w-4" />
            </button>
          )}
        </div>
      </form>

      {/* Budget Cards */}
      {data && (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          {data.items.map((item) => {
            const barWidth = Math.min(100, item.utilization_pct);
            const catStyle = data.category_styles?.[item.category];
            const accentColor = catStyle?.color || "#0F766E";

            return (
              <div
                key={item.id}
                className="rounded-xl border p-4 shadow-sm"
                style={cardSurfaceStyle(accentColor, false, isDark)}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2.5">
                    <div
                      className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-white"
                      style={{ backgroundColor: accentColor }}
                    >
                      <CategoryIcon icon={catStyle?.icon || "tag"} className="h-4 w-4" />
                    </div>
                    <div>
                      <h3 className="text-base font-bold text-slate-900">
                        {item.category}
                      </h3>
                      <div className="text-xs text-slate-500">
                        Batas: {formatIDR(item.limit_amount)}
                        {item.rollover_amount > 0 &&
                          ` + Rollover ${formatIDR(item.rollover_amount)}`}
                      </div>
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <span
                      className={`whitespace-nowrap rounded-full border px-2.5 py-0.5 text-xs font-bold ${
                        BADGE_CLASS[item.status]
                      }`}
                    >
                      {item.status}
                    </span>
                    <button
                      onClick={() => handleDelete(item.id)}
                      title="Hapus anggaran"
                      className="rounded p-1 text-slate-400 hover:bg-red-50 hover:text-red-700"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                </div>

                <div className="mt-3 h-3 w-full overflow-hidden rounded-full bg-slate-200">
                  <div
                    className={`h-full transition-all ${BAR_CLASS[item.status]}`}
                    style={{ width: `${barWidth}%` }}
                  />
                </div>

                <div className="mt-2 flex flex-wrap justify-between text-xs font-medium text-slate-700">
                  <span>
                    Terpakai: <strong>{formatIDR(item.spent_amount)}</strong> (
                    {item.utilization_pct.toFixed(1)}%)
                  </span>
                  <span
                    className={
                      item.remaining_amount >= 0 ? "text-emerald-700" : "text-red-700"
                    }
                  >
                    Sisa: <strong>{formatIDR(item.remaining_amount, true)}</strong>
                  </span>
                </div>
              </div>
            );
          })}

          {data.items.length === 0 && (
            <div className="rounded-xl border border-dashed border-slate-300 bg-white p-8 text-center text-sm text-slate-500 md:col-span-2">
              Belum ada anggaran yang ditetapkan untuk bulan {monthKey}. Tambahkan kategori di atas.
            </div>
          )}
        </div>
      )}

      {/* Unbudgeted Expenses */}
      {data && data.unbudgeted_expenses.length > 0 && (
        <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
          <h3 className="mb-2 text-sm font-bold text-slate-900">
            Pengeluaran Kategori Tanpa Anggaran ({monthKey})
          </h3>
          <div className="flex flex-wrap gap-2">
            {data.unbudgeted_expenses.map((u) => (
              <button
                key={u.category}
                onClick={() => {
                  setBudgetField(
                    "category",
                    categoryOptions.includes(u.category) ? u.category : "__UNLISTED__"
                  );
                  setBudgetField("limitAmount", String(Math.round(u.spent_amount)));
                }}
                className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-medium text-slate-800 hover:border-teal-500"
              >
                {u.category}: <strong>{formatIDR(u.spent_amount)}</strong> (+ Atur Batas)
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};
