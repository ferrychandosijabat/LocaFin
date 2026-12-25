import React, { useEffect, useState } from "react";
import { CheckCircle2, Plus, Target, Trash2 } from "lucide-react";
import { ColorPickerPanel } from "../components/ColorPalette";
import {
  contributeGoalApi,
  createGoalApi,
  deleteGoalApi,
  fetchGoals,
  formatIDR,
  GoalItem,
} from "../lib/api";
import { notifyFeedback } from "../lib/feedback";

interface GoalsProps {
  accountId: number | null;
}

const CircularProgress: React.FC<{ pct: number; color: string }> = ({ pct, color }) => {
  const radius = 26;
  const circumference = 2 * Math.PI * radius;
  const offset = circumference - (Math.min(100, Math.max(0, pct)) / 100) * circumference;

  return (
    <div className="relative flex h-16 w-16 shrink-0 items-center justify-center">
      <svg className="h-16 w-16 -rotate-90" viewBox="0 0 64 64">
        <circle
          cx="32"
          cy="32"
          r={radius}
          fill="none"
          stroke="currentColor"
          className="text-slate-200"
          strokeWidth="6"
        />
        <circle
          cx="32"
          cy="32"
          r={radius}
          fill="none"
          stroke={color || "#0F766E"}
          strokeWidth="6"
          strokeLinecap="round"
          strokeDasharray={circumference}
          strokeDashoffset={offset}
        />
      </svg>
      <span className="absolute text-xs font-extrabold text-slate-900">
        {Math.round(pct)}%
      </span>
    </div>
  );
};

export const Goals: React.FC<GoalsProps> = ({ accountId }) => {
  const [filter, setFilter] = useState<"ONGOING" | "ACHIEVED">("ONGOING");
  const [goals, setGoals] = useState<GoalItem[]>([]);
  const [showForm, setShowForm] = useState(false);
  const [name, setName] = useState("");
  const [targetAmount, setTargetAmount] = useState("1000000");
  const [currentAmount, setCurrentAmount] = useState("0");
  const [targetDate, setTargetDate] = useState("");
  const [color, setColor] = useState("#0F766E");
  const [currency, setCurrency] = useState("IDR");
  const [contribMap, setContribMap] = useState<Record<number, string>>({});
  const [err, setErr] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);

  const load = async () => {
    try {
      const items = await fetchGoals(filter, accountId);
      setGoals(items);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Gagal memuat goal.");
    }
  };

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filter, accountId]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr(null);
    setMsg(null);
    try {
      await createGoalApi({
        name: name.trim(),
        target_amount: Number(targetAmount),
        current_amount: Number(currentAmount || 0),
        target_date: targetDate || null,
        color,
        currency,
        account_id: accountId || 1,
      });
      setName("");
      setTargetAmount("1000000");
      setCurrentAmount("0");
      setTargetDate("");
      setShowForm(false);
      setMsg("Goal baru berhasil dibuat.");
      notifyFeedback("success", "Goal baru berhasil dibuat.");
      await load();
    } catch (e) {
      const eMsg = e instanceof Error ? e.message : "Gagal membuat goal.";
      setErr(eMsg);
      notifyFeedback("error", eMsg);
    }
  };

  const handleContribute = async (goalId: number) => {
    const val = Number(contribMap[goalId] || 0);
    if (!val || val <= 0) return;
    setErr(null);
    try {
      const updated = await contributeGoalApi(goalId, val);
      setContribMap((prev) => ({ ...prev, [goalId]: "" }));
      const okMsg =
        updated.status === "ACHIEVED"
          ? `Selamat! Goal "${updated.name}" tercapai.`
          : `Saldo goal "${updated.name}" bertambah ${formatIDR(val)}.`;
      setMsg(okMsg);
      notifyFeedback("success", okMsg);
      await load();
    } catch (e) {
      const eMsg = e instanceof Error ? e.message : "Gagal menambah tabungan goal.";
      setErr(eMsg);
      notifyFeedback("error", eMsg);
    }
  };

  const handleDelete = async (goalId: number) => {
    if (!window.confirm("Hapus goal ini?")) return;
    try {
      await deleteGoalApi(goalId);
      notifyFeedback("success", "Goal berhasil dihapus.");
      await load();
    } catch (e) {
      const eMsg = e instanceof Error ? e.message : "Gagal menghapus goal.";
      setErr(eMsg);
      notifyFeedback("error", eMsg);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
        <div className="flex items-center gap-2">
          <Target className="h-5 w-5 text-teal-700" />
          <h2 className="text-base font-bold text-slate-900">Goals</h2>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setFilter("ONGOING")}
            className={`rounded-full px-3 py-1 text-xs font-bold ${
              filter === "ONGOING"
                ? "bg-teal-700 text-white"
                : "bg-slate-100 text-slate-700"
            }`}
          >
            ONGOING
          </button>
          <button
            type="button"
            onClick={() => setFilter("ACHIEVED")}
            className={`rounded-full px-3 py-1 text-xs font-bold ${
              filter === "ACHIEVED"
                ? "bg-emerald-700 text-white"
                : "bg-slate-100 text-slate-700"
            }`}
          >
            ACHIEVE
          </button>
          <button
            type="button"
            onClick={() => setShowForm((v) => !v)}
            className="inline-flex items-center gap-1 rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white"
          >
            <Plus className="h-3.5 w-3.5" />
            Goal Baru
          </button>
        </div>
      </div>

      {err && (
        <div className="rounded-lg border border-red-300 bg-red-50 px-3 py-2 text-xs font-semibold text-red-800">
          {err}
        </div>
      )}
      {msg && (
        <div className="rounded-lg border border-emerald-300 bg-emerald-50 px-3 py-2 text-xs font-semibold text-emerald-800">
          {msg}
        </div>
      )}

      {showForm && (
        <form
          onSubmit={handleCreate}
          className="space-y-3 rounded-xl border border-slate-200 bg-white p-4 shadow-sm"
        >
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="text-xs font-semibold text-slate-700">Name</label>
              <input
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Contoh: Dana Darurat"
                className="mt-0.5 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                required
              />
            </div>
            <div>
              <label className="text-xs font-semibold text-slate-700">Target Amount</label>
              <input
                type="number"
                min="1"
                step="any"
                value={targetAmount}
                onChange={(e) => setTargetAmount(e.target.value)}
                className="mt-0.5 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                required
              />
            </div>
            <div>
              <label className="text-xs font-semibold text-slate-700">Saldo Awal Goal</label>
              <input
                type="number"
                min="0"
                step="any"
                value={currentAmount}
                onChange={(e) => setCurrentAmount(e.target.value)}
                className="mt-0.5 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="text-xs font-semibold text-slate-700">Target Date</label>
                <input
                  type="date"
                  value={targetDate}
                  onChange={(e) => setTargetDate(e.target.value)}
                  className="mt-0.5 w-full rounded-lg border border-slate-300 px-2.5 py-2 text-xs"
                />
              </div>
              <div>
                <label className="text-xs font-semibold text-slate-700">Currency</label>
                <input
                  value={currency}
                  onChange={(e) => setCurrency(e.target.value.toUpperCase())}
                  className="mt-0.5 w-full rounded-lg border border-slate-300 px-2.5 py-2 text-xs"
                />
              </div>
            </div>
          </div>

          <ColorPickerPanel value={color} onChange={setColor} label="Warna Goal" />

          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setShowForm(false)}
              className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-semibold text-slate-700"
            >
              Batal
            </button>
            <button
              type="submit"
              className="rounded-lg bg-teal-700 px-4 py-1.5 text-xs font-semibold text-white"
            >
              Simpan Goal
            </button>
          </div>
        </form>
      )}

      {goals.length === 0 ? (
        <div className="rounded-xl border border-slate-200 bg-white p-8 text-center text-xs text-slate-500">
          Belum ada goal pada tab {filter === "ONGOING" ? "ONGOING" : "ACHIEVE"}.
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
          {goals.map((g) => (
            <div
              key={g.id}
              className="space-y-3 rounded-xl border border-slate-200 bg-white p-4 shadow-sm"
            >
              <div className="flex items-center gap-3.5">
                <CircularProgress pct={g.progress_pct} color={g.color} />
                <div className="min-w-0 flex-1">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="truncate text-sm font-bold text-slate-900">{g.name}</h3>
                    <button
                      type="button"
                      onClick={() => handleDelete(g.id)}
                      className="text-slate-400 hover:text-red-600"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                  <div className="text-xs font-semibold text-slate-700">
                    {formatIDR(g.current_amount)} / {formatIDR(g.target_amount)}
                  </div>
                  <div className="mt-0.5 flex flex-wrap items-center gap-2 text-[11px] text-slate-500">
                    {g.status === "ACHIEVED" ? (
                      <span className="inline-flex items-center gap-1 font-bold text-emerald-700">
                        <CheckCircle2 className="h-3.5 w-3.5" /> Tercapai
                      </span>
                    ) : (
                      <span>{formatIDR(g.remaining_amount)} left</span>
                    )}
                    {g.target_date && <span>· Target {g.target_date}</span>}
                  </div>
                </div>
              </div>

              {g.status === "ONGOING" && (
                <div className="flex gap-1.5">
                  <input
                    type="number"
                    min="1"
                    step="any"
                    value={contribMap[g.id] || ""}
                    onChange={(e) =>
                      setContribMap((prev) => ({ ...prev, [g.id]: e.target.value }))
                    }
                    placeholder="Tambah tabungan (Rp)"
                    className="flex-1 rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
                  />
                  <button
                    type="button"
                    onClick={() => handleContribute(g.id)}
                    className="rounded-lg bg-teal-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-teal-800"
                  >
                    + Tabung
                  </button>
                </div>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
