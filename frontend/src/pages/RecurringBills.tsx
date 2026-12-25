import React, { useEffect, useState } from "react";
import { Bell, CheckCircle2, Plus, RotateCcw, Trash2 } from "lucide-react";
import { apiFetch, fetchWallets, formatIDR, RecurringBill } from "../lib/api";
import { notifyFeedback } from "../lib/feedback";
import { useFormDraft } from "../lib/useFormDraft";

const BILL_BADGE: Record<string, string> = {
  OVERDUE: "border-red-300 bg-red-100 text-red-800",
  "DUE TODAY": "border-amber-300 bg-amber-100 text-amber-900",
  UPCOMING: "border-teal-300 bg-teal-100 text-teal-900",
  SCHEDULED: "border-slate-300 bg-slate-100 text-slate-700",
};

const FALLBACK_CATEGORIES = [
  "Kos",
  "IndiHome",
  "Listrik",
  "YouTube Premium",
  "Pulsa/Kuota",
  "Makan",
  "Transportasi",
  "Others",
];

export const RecurringBills: React.FC = () => {
  const [bills, setBills] = useState<RecurringBill[]>([]);
  const [categories, setCategories] = useState<string[]>(FALLBACK_CATEGORIES);
  const [wallets, setWallets] = useState<string[]>(["BCA", "SeaBank", "GoPay", "Cash"]);
  const {
    draft: billDraft,
    setField: setBillField,
    isDirty: billIsDirty,
    clearDraft: clearBillDraft,
    confirmAndDiscard: confirmDiscardBill,
  } = useFormDraft(
    "lokafin_draft_bills_form",
    {
      title: "Kos",
      category: "Kos",
      wallet: "GoPay",
      amount: "1400000",
      frequency: "MONTHLY" as "MONTHLY" | "WEEKLY" | "YEARLY",
      dueDay: "1",
      nextDue: new Date().toISOString().slice(0, 10),
      remindDays: "3",
    },
    ["title", "category", "amount", "dueDay", "nextDue"]
  );
  const title = billDraft.title;
  const category = billDraft.category;
  const wallet = billDraft.wallet;
  const amount = billDraft.amount;
  const frequency = billDraft.frequency;
  const dueDay = billDraft.dueDay;
  const nextDue = billDraft.nextDue;
  const remindDays = billDraft.remindDays;
  const [error, setError] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);

  const loadBills = async () => {
    setError(null);
    try {
      const [res, walletList] = await Promise.all([
        apiFetch<{ items: RecurringBill[]; categories?: string[] }>("/api/bills"),
        fetchWallets(true).catch(() => []),
      ]);
      setBills(res.items);
      if (walletList.length > 0) {
        const wNames = walletList.map((w) => w.name);
        setWallets(wNames);
        if (!wNames.includes(wallet)) setBillField("wallet", wNames[0]);
      }
      if (res.categories && res.categories.length > 0) {
        setCategories(res.categories);
        if (category !== "__UNLISTED__" && !res.categories.includes(category)) {
          setBillField("category", res.categories[0]);
        }
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "Gagal memuat tagihan.");
    }
  };

  useEffect(() => {
    loadBills();
  }, []);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setMsg(null);
    const resolvedCat =
      category === "__UNLISTED__" || !categories.includes(category) ? "Others" : category;
    try {
      await apiFetch("/api/bills", {
        method: "POST",
        body: JSON.stringify({
          title,
          category: resolvedCat,
          wallet,
          amount: parseFloat(amount),
          frequency,
          due_day: parseInt(dueDay, 10) || 1,
          next_due_date: nextDue,
          auto_remind_days: parseInt(remindDays, 10) || 3,
          is_active: true,
        }),
      });
      const okMsg = `Tagihan "${title}" berhasil ditambahkan.`;
      setMsg(okMsg);
      notifyFeedback("success", okMsg);
      clearBillDraft({
        nextDue: new Date().toISOString().slice(0, 10),
      });
      await loadBills();
    } catch (err) {
      const eMsg = err instanceof Error ? err.message : "Gagal menambah tagihan.";
      setError(eMsg);
      notifyFeedback("error", eMsg);
    }
  };

  const handleOneTapPay = async (bill: RecurringBill) => {
    setError(null);
    setMsg(null);
    try {
      const res = await apiFetch<{ bill: RecurringBill; transaction_id: number }>(
        `/api/bills/${bill.id}/pay`,
        { method: "POST", body: "{}" }
      );
      const okMsg = `Tagihan "${bill.title}" dicatat ke Expense (#${res.transaction_id}). Jatuh tempo berikutnya: ${res.bill.next_due_date}`;
      setMsg(okMsg);
      notifyFeedback("success", okMsg);
      await loadBills();
    } catch (err) {
      const eMsg = err instanceof Error ? err.message : "Gagal mencatat pembayaran tagihan.";
      setError(eMsg);
      notifyFeedback("error", eMsg);
    }
  };

  const handleDelete = async (billId: number) => {
    try {
      await apiFetch(`/api/bills/${billId}`, { method: "DELETE" });
      notifyFeedback("success", "Tagihan berhasil dihapus.");
      await loadBills();
    } catch (err) {
      const eMsg = err instanceof Error ? err.message : "Gagal menghapus tagihan.";
      setError(eMsg);
      notifyFeedback("error", eMsg);
    }
  };

  const triggerLocalNotification = async () => {
    if (!("Notification" in window)) {
      setMsg("Browser ini tidak mendukung notifikasi web lokal.");
      return;
    }
    const perm = await Notification.requestPermission();
    if (perm !== "granted") {
      setError("Izin notifikasi ditolak browser.");
      return;
    }
    const dueCount = bills.filter((b) => b.days_until_due <= b.auto_remind_days).length;
    new Notification("LokaFin Tagihan Rutin", {
      body:
        dueCount > 0
          ? `Ada ${dueCount} tagihan mendekati atau melewati jatuh tempo.`
          : "Semua tagihan rutin aman terjadwal.",
    });
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
        <div>
          <h2 className="text-lg font-bold text-slate-900">
            Recurring Bills & Tagihan Terjadwal
          </h2>
          <p className="text-xs text-slate-600">
            Kelola tagihan rutin seperti Kos, IndiHome, YouTube Premium, Listrik, atau Uang Bulanan dengan 1-tap bayar.
          </p>
        </div>
        <button
          onClick={triggerLocalNotification}
          className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-50"
        >
          <Bell className="h-4 w-4 text-teal-700" />
          Tes Pengingat Lokal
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

      {/* Add Bill Form */}
      <form
        onSubmit={handleCreate}
        className="grid grid-cols-1 gap-3 rounded-xl border border-slate-200 bg-white p-4 shadow-sm sm:grid-cols-4"
      >
        <div>
          <label className="mb-1 block text-xs font-semibold text-slate-700">Nama Tagihan</label>
          <input
            value={title}
            onChange={(e) => setBillField("title", e.target.value)}
            className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            required
          />
        </div>
        <div>
          <label className="mb-1 block text-xs font-semibold text-slate-700">Kategori</label>
          <select
            value={category}
            onChange={(e) => setBillField("category", e.target.value)}
            className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
            required
          >
            {categories.map((cat) => (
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
          <label className="mb-1 block text-xs font-semibold text-slate-700">Dompet Default</label>
          <select
            value={wallet}
            onChange={(e) => setBillField("wallet", e.target.value)}
            className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
            required
          >
            {Array.from(new Set([...wallets, ...(wallet ? [wallet] : [])])).map((w) => (
              <option key={w} value={w}>
                {w}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label className="mb-1 block text-xs font-semibold text-slate-700">Estimasi (IDR)</label>
          <input
            type="number"
            min="1"
            step="any"
            value={amount}
            onChange={(e) => setBillField("amount", e.target.value)}
            className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            required
          />
        </div>
        <div>
          <label className="mb-1 block text-xs font-semibold text-slate-700">Frekuensi</label>
          <select
            value={frequency}
            onChange={(e) =>
              setBillField("frequency", e.target.value as "MONTHLY" | "WEEKLY" | "YEARLY")
            }
            className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
          >
            <option value="MONTHLY">MONTHLY</option>
            <option value="WEEKLY">WEEKLY</option>
            <option value="YEARLY">YEARLY</option>
          </select>
        </div>
        <div>
          <label className="mb-1 block text-xs font-semibold text-slate-700">Tanggal Rutin (1-31)</label>
          <input
            type="number"
            min="1"
            max="31"
            value={dueDay}
            onChange={(e) => setBillField("dueDay", e.target.value)}
            className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            required
          />
        </div>
        <div>
          <label className="mb-1 block text-xs font-semibold text-slate-700">Jatuh Tempo Berikutnya</label>
          <input
            type="date"
            value={nextDue}
            onChange={(e) => setBillField("nextDue", e.target.value)}
            className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            required
          />
        </div>
        <div className="flex items-end gap-2">
          <button
            type="submit"
            className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-lg bg-teal-700 px-4 py-2 text-sm font-semibold text-white hover:bg-teal-800"
          >
            <Plus className="h-4 w-4" />
            Tambah Tagihan
          </button>
          {billIsDirty && (
            <button
              type="button"
              title="Reset draf tagihan"
              onClick={() => confirmDiscardBill()}
              className="inline-flex items-center justify-center rounded-lg border border-slate-300 bg-slate-50 px-2.5 py-2 text-slate-700 hover:bg-slate-100"
            >
              <RotateCcw className="h-4 w-4" />
            </button>
          )}
        </div>
      </form>

      {/* Bills List */}
      <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
        {bills.map((bill) => (
          <div
            key={bill.id}
            className="flex flex-col justify-between gap-3 rounded-xl border border-slate-200 bg-white p-4 shadow-sm"
          >
            <div className="flex items-start justify-between gap-2">
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <h3 className="text-base font-bold text-slate-900">{bill.title}</h3>
                  <span
                    className={`whitespace-nowrap rounded-full border px-2.5 py-0.5 text-[11px] font-bold ${
                      BILL_BADGE[bill.due_status]
                    }`}
                  >
                    {bill.due_status}
                  </span>
                </div>
                <p className="mt-1 text-xs text-slate-600">
                  {bill.category} · {bill.wallet} · {bill.frequency} (tgl {bill.due_day})
                </p>
                <p className="mt-1 text-xs text-slate-700">
                  Jatuh tempo: <strong>{bill.next_due_date}</strong> (
                  {bill.days_until_due < 0
                    ? `telat ${Math.abs(bill.days_until_due)} hari`
                    : bill.days_until_due === 0
                    ? "hari ini"
                    : `${bill.days_until_due} hari lagi`}
                  )
                </p>
              </div>
              <div className="text-right">
                <div className="text-lg font-bold text-slate-900">
                  {formatIDR(bill.amount)}
                </div>
                <button
                  onClick={() => handleDelete(bill.id)}
                  className="mt-1 rounded p-1 text-slate-400 hover:bg-red-50 hover:text-red-700"
                  title="Hapus tagihan"
                >
                  <Trash2 className="h-4 w-4" />
                </button>
              </div>
            </div>

            <button
              onClick={() => handleOneTapPay(bill)}
              className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg bg-teal-700 px-3 py-2 text-xs font-semibold text-white hover:bg-teal-800"
            >
              <CheckCircle2 className="h-4 w-4" />
              Catat & Bayar Sekarang
            </button>
          </div>
        ))}

        {bills.length === 0 && (
          <div className="rounded-xl border border-dashed border-slate-300 bg-white p-8 text-center text-sm text-slate-500 md:col-span-2">
            Belum ada tagihan berulang. Tambahkan tagihan rutin Anda di form atas.
          </div>
        )}
      </div>
    </div>
  );
};
