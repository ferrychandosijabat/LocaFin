import React, { useState } from "react";
import {
  ArrowDown,
  ArrowUp,
  BellRing,
  Download,
  HandCoins,
  KeyRound,
  PieChart,
  Plus,
  Sparkles,
  Tag,
  Target,
  Trash2,
  UploadCloud,
  Users,
  Wallet,
} from "lucide-react";
import {
  AccountItem,
  createAccountApi,
  deleteAccountApi,
  Preferences,
  reorderAccountsApi,
  savePreferences,
  updateAccountApi,
} from "../lib/api";
import { useTheme } from "../lib/theme";
import { ACCENT_PRESETS } from "../lib/accent";
import { notifyFeedback } from "../lib/feedback";

interface SettingsHubProps {
  accounts: AccountItem[];
  onAccountsChange: (next: AccountItem[]) => void;
  preferences: Preferences;
  onPreferencesChange: (next: Preferences) => void;
  onNavigate: (tab: string) => void;
}

const MANAGEMENT_ITEMS = [
  { id: "account", label: "Password / PIN", icon: KeyRound },
  { id: "wallets", label: "Wallet", icon: Wallet },
  { id: "categories", label: "Category", icon: Tag },
  { id: "budgets", label: "Budget", icon: PieChart },
  { id: "goals", label: "Goal", icon: Target },
  { id: "debts", label: "Debt", icon: HandCoins },
  { id: "bills", label: "Recurring", icon: BellRing },
  { id: "insights", label: "Insights", icon: Sparkles },
  { id: "import", label: "Impor & OCR", icon: UploadCloud },
  { id: "export", label: "Export & Backup", icon: Download },
] as const;

export const SettingsHub: React.FC<SettingsHubProps> = ({
  accounts,
  onAccountsChange,
  preferences,
  onPreferencesChange,
  onNavigate,
}) => {
  const { isDark, toggleTheme, accent, setAccent } = useTheme();
  const [newAccName, setNewAccName] = useState("");
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  const patchPref = async (patch: Partial<Preferences>) => {
    setErr(null);
    try {
      const updated = await savePreferences(patch);
      onPreferencesChange(updated);
      setMsg("Pengaturan tersimpan.");
      notifyFeedback("success", "Pengaturan tersimpan.");
      setTimeout(() => setMsg(null), 2000);
    } catch (e) {
      const eMsg = e instanceof Error ? e.message : "Gagal menyimpan pengaturan.";
      setErr(eMsg);
      notifyFeedback("error", eMsg);
    }
  };

  const handleAddAccount = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newAccName.trim()) return;
    setErr(null);
    try {
      const next = await createAccountApi(newAccName.trim());
      onAccountsChange(next);
      notifyFeedback("success", `Akun "${newAccName.trim()}" berhasil ditambahkan.`);
      setNewAccName("");
    } catch (e) {
      const eMsg = e instanceof Error ? e.message : "Gagal menambah akun.";
      setErr(eMsg);
      notifyFeedback("error", eMsg);
    }
  };

  const handleMoveAccount = async (index: number, delta: number) => {
    const target = index + delta;
    if (target < 0 || target >= accounts.length) return;
    const copy = [...accounts];
    const [moved] = copy.splice(index, 1);
    copy.splice(target, 0, moved);
    const next = await reorderAccountsApi(copy.map((a) => a.id));
    onAccountsChange(next);
  };

  return (
    <div className="mx-auto max-w-3xl space-y-5">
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

      {/* Management Shortcuts */}
      <section className="space-y-3 rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
        <h2 className="text-sm font-bold text-slate-900">Management</h2>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 md:grid-cols-5">
          {MANAGEMENT_ITEMS.map(({ id, label, icon: Icon }) => (
            <button
              key={id}
              type="button"
              onClick={() => onNavigate(id)}
              className="flex flex-col items-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50 px-2 py-3 text-xs font-semibold text-slate-800 hover:border-teal-400 hover:bg-teal-50"
            >
              <Icon className="h-5 w-5 text-teal-700" />
              <span className="text-center leading-tight">{label}</span>
            </button>
          ))}
        </div>
      </section>

      {/* Multi-Account Management */}
      <section className="space-y-3 rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
        <div className="flex items-center gap-2">
          <Users className="h-4 w-4 text-teal-700" />
          <h2 className="text-sm font-bold text-slate-900">Account</h2>
        </div>

        <form onSubmit={handleAddAccount} className="flex gap-2">
          <input
            value={newAccName}
            onChange={(e) => setNewAccName(e.target.value)}
            placeholder="Tambah akun baru (misal: Bisnis, Keluarga)"
            className="flex-1 rounded-lg border border-slate-300 px-3 py-2 text-xs"
          />
          <button
            type="submit"
            className="inline-flex items-center gap-1 rounded-lg bg-teal-700 px-3 py-2 text-xs font-semibold text-white"
          >
            <Plus className="h-3.5 w-3.5" />
            Tambah
          </button>
        </form>

        <div className="divide-y divide-slate-100">
          {accounts.map((acc, idx) => (
            <div key={acc.id} className="flex items-center justify-between gap-2 py-2 text-xs">
              <div className="flex items-center gap-2">
                <span className="font-bold text-slate-900">{acc.name}</span>
                {acc.is_default && (
                  <span className="rounded bg-teal-100 px-1.5 py-0.5 text-[10px] font-bold text-teal-800">
                    Default
                  </span>
                )}
              </div>
              <div className="flex items-center gap-1">
                {!acc.is_default && (
                  <button
                    type="button"
                    onClick={async () => {
                      const next = await updateAccountApi(acc.id, { is_default: true });
                      onAccountsChange(next);
                    }}
                    className="rounded border border-slate-300 px-2 py-1 text-[10px] font-semibold text-slate-700"
                  >
                    Jadikan Default
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => handleMoveAccount(idx, -1)}
                  disabled={idx === 0}
                  className="rounded border border-slate-200 p-1 text-slate-600 disabled:opacity-30"
                >
                  <ArrowUp className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => handleMoveAccount(idx, 1)}
                  disabled={idx === accounts.length - 1}
                  className="rounded border border-slate-200 p-1 text-slate-600 disabled:opacity-30"
                >
                  <ArrowDown className="h-3.5 w-3.5" />
                </button>
                {accounts.length > 1 && (
                  <button
                    type="button"
                    onClick={async () => {
                      if (!window.confirm(`Hapus akun "${acc.name}"? Dompetnya akan dipindahkan ke akun lain.`)) return;
                      try {
                        const next = await deleteAccountApi(acc.id);
                        onAccountsChange(next);
                      } catch (e) {
                        setErr(e instanceof Error ? e.message : "Gagal menghapus akun.");
                      }
                    }}
                    className="rounded border border-red-200 p-1 text-red-600"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* Balance Rules */}
      <section className="space-y-3 rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
        <h2 className="text-sm font-bold text-slate-900">Aturan Saldo</h2>

        <label className="flex items-center justify-between gap-3 rounded-lg border border-slate-200 bg-slate-50 p-3">
          <div>
            <div className="text-xs font-bold text-slate-900">Carry over</div>
            <div className="text-[11px] text-slate-600">
              Bawa sisa saldo periode lalu ke hari pertama periode berikutnya.
            </div>
          </div>
          <input
            type="checkbox"
            checked={preferences.carry_over}
            onChange={(e) => patchPref({ carry_over: e.target.checked })}
            className="h-4 w-4 rounded border-slate-300 text-teal-700"
          />
        </label>

        <label className="flex items-center justify-between gap-3 rounded-lg border border-slate-200 bg-slate-50 p-3">
          <div>
            <div className="text-xs font-bold text-slate-900">Ignore future balance</div>
            <div className="text-[11px] text-slate-600">
              Kecualikan transaksi bertanggal masa depan dari perhitungan saldo dompet.
            </div>
          </div>
          <input
            type="checkbox"
            checked={preferences.ignore_future_balance}
            onChange={(e) => patchPref({ ignore_future_balance: e.target.checked })}
            className="h-4 w-4 rounded border-slate-300 text-teal-700"
          />
        </label>
      </section>

      {/* Configuration */}
      <section className="space-y-3 rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
        <h2 className="text-sm font-bold text-slate-900">Configuration</h2>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div>
            <label className="text-xs font-semibold text-slate-700">First day of week</label>
            <select
              value={preferences.first_day_of_week}
              onChange={(e) =>
                patchPref({ first_day_of_week: e.target.value as "Monday" | "Sunday" })
              }
              className="mt-0.5 w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
            >
              <option value="Monday">Monday</option>
              <option value="Sunday">Sunday</option>
            </select>
          </div>

          <div>
            <label className="text-xs font-semibold text-slate-700">First day of month</label>
            <select
              value={preferences.first_day_of_month}
              onChange={(e) => patchPref({ first_day_of_month: Number(e.target.value) })}
              className="mt-0.5 w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
            >
              {Array.from({ length: 28 }, (_, i) => i + 1).map((d) => (
                <option key={d} value={d}>
                  Tanggal {d}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="text-xs font-semibold text-slate-700">Startup screen</label>
            <select
              value={preferences.startup_screen}
              onChange={(e) => patchPref({ startup_screen: e.target.value })}
              className="mt-0.5 w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
            >
              <option value="transaction">Transaction</option>
              <option value="calendar">Calendar</option>
              <option value="statistic">Statistic</option>
              <option value="wallets">Wallet</option>
            </select>
          </div>

          <div>
            <label className="text-xs font-semibold text-slate-700">Language</label>
            <select
              value={preferences.language}
              onChange={(e) => patchPref({ language: e.target.value as "id" | "en" })}
              className="mt-0.5 w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
            >
              <option value="id">Indonesia</option>
              <option value="en">English</option>
            </select>
          </div>

          <div>
            <label className="text-xs font-semibold text-slate-700">Keyboard zero settings</label>
            <select
              value={preferences.keyboard_zero_mode}
              onChange={(e) =>
                patchPref({ keyboard_zero_mode: e.target.value as "none" | "000" })
              }
              className="mt-0.5 w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
            >
              <option value="none">Standar</option>
              <option value="000">3 digits - 000 (+000 button)</option>
            </select>
          </div>

          <div>
            <label className="text-xs font-semibold text-slate-700">Currency & Format</label>
            <div className="mt-0.5 flex gap-2">
              <input
                value={preferences.currency}
                onChange={(e) =>
                  onPreferencesChange({ ...preferences, currency: e.target.value.toUpperCase() })
                }
                onBlur={() => patchPref({ currency: preferences.currency })}
                className="w-20 rounded-lg border border-slate-300 px-2.5 py-2 text-xs"
              />
              <select
                value={preferences.currency_format}
                onChange={(e) => patchPref({ currency_format: e.target.value })}
                className="flex-1 rounded-lg border border-slate-300 px-2.5 py-2 text-xs"
              >
                <option value="Rp 1.000.000">Rp 1.000.000</option>
                <option value="Rp 1,000,000">Rp 1,000,000</option>
                <option value="IDR 1.000.000">IDR 1.000.000</option>
              </select>
            </div>
          </div>

          <div className="sm:col-span-2 grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="flex items-center justify-between gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2">
              <span className="text-xs font-semibold text-slate-700">Income color</span>
              <div className="flex items-center gap-1.5">
                {["#059669", "#0F766E", "#16A34A", "#0284C7", "#4F46E5"].map((hex) => {
                  const active = preferences.income_color.toLowerCase() === hex.toLowerCase();
                  return (
                    <button
                      key={hex}
                      type="button"
                      onClick={() => patchPref({ income_color: hex })}
                      aria-label={`Income color ${hex}`}
                      className={`h-6 w-6 rounded-full border-2 transition ${
                        active
                          ? "scale-110 border-slate-900 ring-2 ring-slate-300"
                          : "border-white shadow-sm hover:scale-105"
                      }`}
                      style={{ backgroundColor: hex }}
                    />
                  );
                })}
              </div>
            </div>

            <div className="flex items-center justify-between gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2">
              <span className="text-xs font-semibold text-slate-700">Expense color</span>
              <div className="flex items-center gap-1.5">
                {["#DC2626", "#E11D48", "#EA580C", "#D97706", "#9333EA"].map((hex) => {
                  const active = preferences.expense_color.toLowerCase() === hex.toLowerCase();
                  return (
                    <button
                      key={hex}
                      type="button"
                      onClick={() => patchPref({ expense_color: hex })}
                      aria-label={`Expense color ${hex}`}
                      className={`h-6 w-6 rounded-full border-2 transition ${
                        active
                          ? "scale-110 border-slate-900 ring-2 ring-slate-300"
                          : "border-white shadow-sm hover:scale-105"
                      }`}
                      style={{ backgroundColor: hex }}
                    />
                  );
                })}
              </div>
            </div>
          </div>

          <div className="sm:col-span-2 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2">
            <span className="text-xs font-semibold text-slate-700">Warna Aksen Aplikasi</span>
            <div className="flex flex-wrap items-center gap-2">
              {ACCENT_PRESETS.map((p) => {
                const active = accent === p.key;
                return (
                  <button
                    key={p.key}
                    type="button"
                    title={p.label}
                    aria-label={`Warna aksen ${p.label}`}
                    onClick={() => {
                      setAccent(p.key);
                      patchPref({ accent_color: p.key });
                    }}
                    className={`h-6 w-6 rounded-full border-2 transition ${
                      active
                        ? "scale-110 border-slate-900 ring-2 ring-slate-300"
                        : "border-white shadow-sm hover:scale-105"
                    }`}
                    style={{ backgroundColor: p.swatch }}
                  />
                );
              })}
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-3">
          <label className="flex items-center gap-2 text-xs font-semibold text-slate-700">
            <input
              type="checkbox"
              checked={preferences.smart_reminder}
              onChange={(e) => patchPref({ smart_reminder: e.target.checked })}
              className="h-4 w-4 rounded border-slate-300 text-teal-700"
            />
            Smart reminder
          </label>
          <button
            type="button"
            onClick={toggleTheme}
            className="rounded-lg border border-slate-300 bg-slate-50 px-3 py-1.5 text-xs font-semibold text-slate-700"
          >
            Theme: {isDark ? "Dark" : "Light"}
          </button>
        </div>
      </section>
    </div>
  );
};
