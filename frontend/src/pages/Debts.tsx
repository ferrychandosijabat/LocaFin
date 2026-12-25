import React, { useEffect, useState } from "react";
import { Plus, RotateCcw, Trash2 } from "lucide-react";
import { apiFetch, DebtItem, DebtsSummary, fetchWallets, formatIDR } from "../lib/api";
import { notifyFeedback } from "../lib/feedback";
import { confirmIfDirty, useFormDraft } from "../lib/useFormDraft";

const DEBT_BADGE: Record<string, string> = {
  ACTIVE: "border-amber-300 bg-amber-100 text-amber-900",
  PARTIAL: "border-sky-300 bg-sky-100 text-sky-900",
  PAID: "border-emerald-300 bg-emerald-100 text-emerald-800",
};

export const Debts: React.FC = () => {
  const [filterType, setFilterType] = useState<"ALL" | "DEBT_OWED" | "RECEIVABLE">("ALL");
  const [items, setItems] = useState<DebtItem[]>([]);
  const [wallets, setWallets] = useState<string[]>(["BCA", "SeaBank", "GoPay", "Cash", "Uang Testing"]);
  const [summary, setSummary] = useState<DebtsSummary | null>(null);

  // New debt form with scoped localStorage draft persistence
  const {
    draft: debtDraft,
    setField: setDebtField,
    isDirty: debtIsDirty,
    clearDraft: clearDebtDraft,
    confirmAndDiscard: confirmDiscardDebt,
  } = useFormDraft(
    "lokafin_draft_debts_create",
    {
      title: "",
      debtType: "RECEIVABLE" as "DEBT_OWED" | "RECEIVABLE",
      counterparty: "",
      principal: "500000",
      dueDate: "",
      memo: "",
    },
    ["title", "counterparty", "principal", "dueDate", "memo"]
  );
  const title = debtDraft.title;
  const debtType = debtDraft.debtType;
  const counterparty = debtDraft.counterparty;
  const principal = debtDraft.principal;
  const dueDate = debtDraft.dueDate;
  const memo = debtDraft.memo;

  // Payment modal state
  const [payingDebt, setPayingDebt] = useState<DebtItem | null>(null);
  const [payAmount, setPayAmount] = useState("");
  const [payWallet, setPayWallet] = useState("BCA");
  const [payNote, setPayNote] = useState("");
  const [linkToTx, setLinkToTx] = useState(true);
  const [payDirty, setPayDirty] = useState(false);

  const [error, setError] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);

  const loadDebts = async (ft = filterType) => {
    setError(null);
    try {
      const q = ft === "ALL" ? "" : `?debt_type=${encodeURIComponent(ft)}`;
      const [res, walletList] = await Promise.all([
        apiFetch<{ items: DebtItem[]; summary: DebtsSummary }>(`/api/debts${q}`),
        fetchWallets(true).catch(() => []),
      ]);
      setItems(res.items);
      setSummary(res.summary);
      if (walletList.length > 0) {
        setWallets(walletList.map((w) => w.name));
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "Gagal memuat hutang/piutang.");
    }
  };

  useEffect(() => {
    loadDebts(filterType);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filterType]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setMsg(null);
    try {
      await apiFetch("/api/debts", {
        method: "POST",
        body: JSON.stringify({
          title,
          debt_type: debtType,
          counterparty,
          principal_amount: parseFloat(principal),
          due_date: dueDate || null,
          memo,
        }),
      });
      clearDebtDraft();
      const okMsg = "Catatan hutang/piutang berhasil ditambahkan.";
      setMsg(okMsg);
      notifyFeedback("success", okMsg);
      await loadDebts(filterType);
    } catch (err) {
      const eMsg = err instanceof Error ? err.message : "Gagal menyimpan catatan.";
      setError(eMsg);
      notifyFeedback("error", eMsg);
    }
  };

  const handleRecordPayment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!payingDebt) return;
    setError(null);
    setMsg(null);
    try {
      const res = await apiFetch<{ debt: DebtItem; transaction_id: number | null }>(
        `/api/debts/${payingDebt.id}/payments`,
        {
          method: "POST",
          body: JSON.stringify({
            amount: parseFloat(payAmount),
            wallet: payWallet,
            note: payNote,
            link_to_transactions: linkToTx,
          }),
        }
      );
      const okMsg =
        `Pembayaran tercatat. Status: ${res.debt.status}, Sisa: ${formatIDR(res.debt.remaining_amount)}` +
        (res.transaction_id ? ` (terhubung ke Transaksi #${res.transaction_id})` : "");
      setMsg(okMsg);
      notifyFeedback("success", okMsg);
      setPayingDebt(null);
      setPayDirty(false);
      await loadDebts(filterType);
    } catch (err) {
      const eMsg = err instanceof Error ? err.message : "Gagal mencatat pembayaran.";
      setError(eMsg);
      notifyFeedback("error", eMsg);
    }
  };

  const handleDelete = async (id: number) => {
    try {
      await apiFetch(`/api/debts/${id}`, { method: "DELETE" });
      notifyFeedback("success", "Catatan hutang/piutang dihapus.");
      await loadDebts(filterType);
    } catch (err) {
      const eMsg = err instanceof Error ? err.message : "Gagal menghapus catatan.";
      setError(eMsg);
      notifyFeedback("error", eMsg);
    }
  };

  return (
    <div className="space-y-6">
      {/* Summary & Chips */}
      <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h2 className="text-lg font-bold text-slate-900">
              Debt, Cicilan & Cash Advance Tracker
            </h2>
            <p className="text-xs text-slate-600">
              Pisahkan hutang & dana talangan (seperti Uang Testing) agar arus kas tidak terdistorsi.
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            {(
              [
                ["ALL", "Semua"],
                ["DEBT_OWED", "Hutang / Cicilan"],
                ["RECEIVABLE", "Piutang / Cash Advance"],
              ] as const
            ).map(([k, label]) => (
              <button
                key={k}
                onClick={() => setFilterType(k)}
                className={`whitespace-nowrap rounded-full border px-3 py-1.5 text-xs font-semibold ${
                  filterType === k
                    ? "border-teal-700 bg-teal-700 text-white"
                    : "border-slate-300 bg-white text-slate-700 hover:bg-slate-100"
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        {summary && (
          <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
              <div className="text-xs font-semibold text-slate-600">Sisa Hutang (DEBT_OWED)</div>
              <div className="mt-1 text-xl font-bold text-red-700">
                {formatIDR(summary.total_debt_owed_remaining)}
              </div>
            </div>
            <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
              <div className="text-xs font-semibold text-slate-600">Sisa Piutang (RECEIVABLE)</div>
              <div className="mt-1 text-xl font-bold text-emerald-700">
                {formatIDR(summary.total_receivable_remaining)}
              </div>
            </div>
            <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
              <div className="text-xs font-semibold text-slate-600">Posisi Bersih</div>
              <div className="mt-1 text-xl font-bold text-slate-900">
                {formatIDR(summary.net_debt_position, true)}
              </div>
            </div>
          </div>
        )}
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

      {/* Add Form */}
      <form
        onSubmit={handleCreate}
        className="grid grid-cols-1 gap-3 rounded-xl border border-slate-200 bg-white p-4 shadow-sm sm:grid-cols-3"
      >
        <div>
          <label className="mb-1 block text-xs font-semibold text-slate-700">Judul</label>
          <input
            value={title}
            onChange={(e) => setDebtField("title", e.target.value)}
            placeholder="Mis. Pengembalian Uang Testing BHI"
            className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            required
          />
        </div>
        <div>
          <label className="mb-1 block text-xs font-semibold text-slate-700">Tipe Entitas</label>
          <select
            value={debtType}
            onChange={(e) =>
              setDebtField("debtType", e.target.value as "DEBT_OWED" | "RECEIVABLE")
            }
            className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
          >
            <option value="RECEIVABLE">RECEIVABLE (Piutang / Talangan)</option>
            <option value="DEBT_OWED">DEBT_OWED (Hutang / Cicilan)</option>
          </select>
        </div>
        <div>
          <label className="mb-1 block text-xs font-semibold text-slate-700">Pihak Terkait</label>
          <input
            value={counterparty}
            onChange={(e) => setDebtField("counterparty", e.target.value)}
            placeholder="Mis. Kantor / Mama"
            className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
          />
        </div>
        <div>
          <label className="mb-1 block text-xs font-semibold text-slate-700">Nominal Pokok (IDR)</label>
          <input
            type="number"
            min="1"
            step="any"
            value={principal}
            onChange={(e) => setDebtField("principal", e.target.value)}
            className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            required
          />
        </div>
        <div>
          <label className="mb-1 block text-xs font-semibold text-slate-700">Jatuh Tempo (opsional)</label>
          <input
            type="date"
            value={dueDate}
            onChange={(e) => setDebtField("dueDate", e.target.value)}
            className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
          />
        </div>
        <div className="flex items-end gap-2">
          <button
            type="submit"
            className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-lg bg-teal-700 px-4 py-2 text-sm font-semibold text-white hover:bg-teal-800"
          >
            <Plus className="h-4 w-4" />
            Tambah Hutang / Piutang
          </button>
          {debtIsDirty && (
            <button
              type="button"
              title="Reset draf hutang/piutang"
              onClick={() => confirmDiscardDebt()}
              className="inline-flex items-center justify-center rounded-lg border border-slate-300 bg-slate-50 px-2.5 py-2 text-slate-700 hover:bg-slate-100"
            >
              <RotateCcw className="h-4 w-4" />
            </button>
          )}
        </div>
      </form>

      {/* Payment Modal */}
      {payingDebt && (
        <form
          onSubmit={handleRecordPayment}
          className="space-y-3 rounded-xl border-2 border-teal-600 bg-teal-50 p-4 shadow-sm"
        >
          <h3 className="text-sm font-bold text-slate-900">
            Catat Pembayaran: {payingDebt.title} (Sisa {formatIDR(payingDebt.remaining_amount)})
          </h3>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700">
                Nominal Bayar (IDR)
              </label>
              <input
                type="number"
                min="1"
                max={payingDebt.remaining_amount}
                step="any"
                value={payAmount}
                onChange={(e) => {
                  setPayAmount(e.target.value);
                  setPayDirty(true);
                }}
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                required
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700">Dompet</label>
              <select
                value={payWallet}
                onChange={(e) => {
                  setPayWallet(e.target.value);
                  setPayDirty(true);
                }}
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                required
              >
                {Array.from(new Set([...wallets, ...(payWallet ? [payWallet] : [])])).map((w) => (
                  <option key={w} value={w}>
                    {w}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700">Catatan</label>
              <input
                value={payNote}
                onChange={(e) => {
                  setPayNote(e.target.value);
                  setPayDirty(true);
                }}
                placeholder="Cicilan #1 / Pelunasan"
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
              />
            </div>
          </div>
          <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-semibold text-slate-800">
            <input
              type="checkbox"
              checked={linkToTx}
              onChange={(e) => setLinkToTx(e.target.checked)}
              className="h-4 w-4 rounded border-slate-300 text-teal-700"
            />
            Link ke Transaksi ({payingDebt.debt_type === "DEBT_OWED" ? "Buat Expense di dompet" : "Buat Income di dompet"})
          </label>
          <div className="flex gap-2">
            <button
              type="submit"
              className="rounded-lg bg-teal-700 px-4 py-2 text-xs font-semibold text-white hover:bg-teal-800"
            >
              Simpan Pembayaran
            </button>
            <button
              type="button"
              onClick={() => {
                if (confirmIfDirty(payDirty)) {
                  setPayingDebt(null);
                  setPayDirty(false);
                }
              }}
              className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-700"
            >
              Batal
            </button>
          </div>
        </form>
      )}

      {/* Debt Cards */}
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        {items.map((d) => (
          <div
            key={d.id}
            className="flex flex-col justify-between gap-3 rounded-xl border border-slate-200 bg-white p-4 shadow-sm"
          >
            <div>
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="rounded bg-slate-100 px-2 py-0.5 text-[11px] font-bold text-slate-700">
                      {d.debt_type}
                    </span>
                    <span
                      className={`whitespace-nowrap rounded-full border px-2.5 py-0.5 text-[11px] font-bold ${
                        DEBT_BADGE[d.status]
                      }`}
                    >
                      {d.status}
                    </span>
                  </div>
                  <h3 className="mt-1.5 text-base font-bold text-slate-900">{d.title}</h3>
                  {d.counterparty && (
                    <p className="text-xs text-slate-600">Pihak: {d.counterparty}</p>
                  )}
                </div>
                <button
                  onClick={() => handleDelete(d.id)}
                  className="rounded p-1 text-slate-400 hover:bg-red-50 hover:text-red-700"
                  title="Hapus"
                >
                  <Trash2 className="h-4 w-4" />
                </button>
              </div>

              <div className="mt-3 h-2.5 w-full overflow-hidden rounded-full bg-slate-200">
                <div
                  className="h-full bg-teal-600 transition-all"
                  style={{ width: `${d.progress_pct}%` }}
                />
              </div>
              <div className="mt-2 flex flex-wrap justify-between text-xs text-slate-700">
                <span>
                  Terbayar: <strong>{formatIDR(d.paid_amount)}</strong> ({d.progress_pct}%)
                </span>
                <span>
                  Sisa: <strong>{formatIDR(d.remaining_amount)}</strong> / {formatIDR(d.principal_amount)}
                </span>
              </div>
            </div>

            {d.status !== "PAID" && (
              <button
                onClick={() => {
                  setPayingDebt(d);
                  setPayAmount(String(d.remaining_amount));
                  setPayWallet(d.debt_type === "RECEIVABLE" ? "Uang Testing" : "BCA");
                  setPayNote("");
                  setPayDirty(false);
                }}
                className="w-full rounded-lg bg-slate-900 px-3 py-2 text-xs font-semibold text-white hover:bg-slate-800"
              >
                Catat Pembayaran / Cicilan
              </button>
            )}
          </div>
        ))}
        {items.length === 0 && (
          <div className="rounded-xl border border-dashed border-slate-300 bg-white p-8 text-center text-sm text-slate-500 md:col-span-2">
            Belum ada catatan hutang atau piutang.
          </div>
        )}
      </div>
    </div>
  );
};
