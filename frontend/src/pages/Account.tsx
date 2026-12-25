import React, { useState } from "react";
import { Eye, EyeOff, KeyRound, Lock, ShieldOff, Unlock } from "lucide-react";
import { apiFetch } from "../lib/api";
import { notifyFeedback } from "../lib/feedback";

export interface AuthState {
  auth_required: boolean;
  authenticated: boolean;
  auth_mode: "none" | "pin" | "password" | "env";
  source: "none" | "account" | "env";
}

interface AccountProps {
  authState: AuthState;
  onAuthChange: () => Promise<void>;
  onLockNow: () => Promise<void>;
}

export function Account({ authState, onAuthChange, onLockNow }: AccountProps) {
  const [mode, setMode] = useState<"pin" | "password">(
    authState.auth_mode === "password" ? "password" : "pin"
  );
  const [currentSecret, setCurrentSecret] = useState("");
  const [newSecret, setNewSecret] = useState("");
  const [confirmSecret, setConfirmSecret] = useState("");
  const [disableSecret, setDisableSecret] = useState("");
  const [showText, setShowText] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  const isLocked = authState.auth_required;
  const isEnvManaged = authState.source === "env";

  const statusLabel =
    authState.auth_mode === "pin"
      ? "PIN Angka Aktif"
      : authState.auth_mode === "password"
      ? "Password Aktif"
      : authState.auth_mode === "env"
      ? "Kunci Server Aktif"
      : "Tanpa Kunci (Terbuka)";

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSuccess(null);

    const cleanNew = newSecret.trim();
    if (mode === "pin" && (!/^\d{4,12}$/.test(cleanNew))) {
      setError("PIN angka harus terdiri dari 4 sampai 12 digit.");
      return;
    }
    if (mode === "password" && cleanNew.length < 4) {
      setError("Password minimal 4 karakter.");
      return;
    }
    if (cleanNew !== confirmSecret.trim()) {
      setError(mode === "pin" ? "Konfirmasi PIN tidak cocok." : "Konfirmasi password tidak cocok.");
      return;
    }
    if (isLocked && !currentSecret.trim()) {
      setError("Masukkan PIN / password saat ini terlebih dahulu.");
      return;
    }

    setBusy(true);
    try {
      await apiFetch("/api/auth/setup", {
        method: "POST",
        body: JSON.stringify({
          mode,
          secret: cleanNew,
          current_secret: currentSecret.trim(),
        }),
      });
      setCurrentSecret("");
      setNewSecret("");
      setConfirmSecret("");
      const okMsg =
        mode === "pin"
          ? "PIN angka berhasil disimpan."
          : "Password berhasil disimpan.";
      setSuccess(okMsg);
      notifyFeedback("success", okMsg);
      await onAuthChange();
    } catch (err) {
      const eMsg = err instanceof Error ? err.message : "Gagal menyimpan kunci.";
      setError(eMsg);
      notifyFeedback("error", eMsg);
    } finally {
      setBusy(false);
    }
  };

  const handleDisable = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSuccess(null);
    if (!disableSecret.trim()) {
      setError("Masukkan PIN / password saat ini untuk menonaktifkan kunci.");
      return;
    }
    setBusy(true);
    try {
      await apiFetch("/api/auth/disable", {
        method: "POST",
        body: JSON.stringify({ current_secret: disableSecret.trim() }),
      });
      setDisableSecret("");
      const okMsg = "Kunci dinonaktifkan. Money Compass sekarang terbuka tanpa PIN.";
      setSuccess(okMsg);
      notifyFeedback("success", okMsg);
      await onAuthChange();
    } catch (err) {
      const eMsg = err instanceof Error ? err.message : "Gagal menonaktifkan kunci.";
      setError(eMsg);
      notifyFeedback("error", eMsg);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mx-auto max-w-xl space-y-5">
      <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div
              className={`flex h-10 w-10 items-center justify-center rounded-xl ${
                isLocked
                  ? "bg-teal-100 text-teal-700"
                  : "bg-slate-100 text-slate-600"
              }`}
            >
              {isLocked ? <Lock className="h-5 w-5" /> : <Unlock className="h-5 w-5" />}
            </div>
            <div>
              <h2 className="text-base font-bold text-slate-900">Keamanan Akun</h2>
              <p className="text-xs font-medium text-slate-600">{statusLabel}</p>
            </div>
          </div>

          {isLocked && (
            <button
              type="button"
              onClick={onLockNow}
              className="rounded-lg border border-slate-300 bg-slate-50 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100"
            >
              Kunci Sekarang
            </button>
          )}
        </div>
      </div>

      {error && (
        <div className="rounded-lg border border-red-300 bg-red-50 px-4 py-2.5 text-xs font-semibold text-red-800">
          {error}
        </div>
      )}
      {success && (
        <div className="rounded-lg border border-emerald-300 bg-emerald-50 px-4 py-2.5 text-xs font-semibold text-emerald-800">
          {success}
        </div>
      )}

      <form
        onSubmit={handleSave}
        className="space-y-4 rounded-xl border border-slate-200 bg-white p-5 shadow-sm"
      >
        <div className="flex items-center gap-2 text-sm font-bold text-slate-900">
          <KeyRound className="h-4 w-4 text-teal-700" />
          <span>{isLocked ? "Ubah Kunci Aplikasi" : "Buat PIN / Password"}</span>
        </div>

        <div className="grid grid-cols-2 gap-2">
          <button
            type="button"
            onClick={() => {
              setMode("pin");
              setNewSecret("");
              setConfirmSecret("");
              setError(null);
            }}
            className={`rounded-lg border py-2 text-xs font-semibold transition ${
              mode === "pin"
                ? "border-teal-700 bg-teal-700 text-white"
                : "border-slate-300 bg-slate-50 text-slate-700 hover:bg-slate-100"
            }`}
          >
            PIN Angka (4–12 digit)
          </button>
          <button
            type="button"
            onClick={() => {
              setMode("password");
              setNewSecret("");
              setConfirmSecret("");
              setError(null);
            }}
            className={`rounded-lg border py-2 text-xs font-semibold transition ${
              mode === "password"
                ? "border-teal-700 bg-teal-700 text-white"
                : "border-slate-300 bg-slate-50 text-slate-700 hover:bg-slate-100"
            }`}
          >
            Password
          </button>
        </div>

        {isLocked && (
          <div className="space-y-1">
            <label className="text-xs font-semibold text-slate-700">
              PIN / Password Saat Ini
            </label>
            <input
              type={showText ? "text" : "password"}
              value={currentSecret}
              onChange={(e) => setCurrentSecret(e.target.value)}
              placeholder="Masukkan kunci yang aktif sekarang"
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              required
            />
          </div>
        )}

        <div className="space-y-1">
          <label className="text-xs font-semibold text-slate-700">
            {mode === "pin" ? "PIN Baru (Angka)" : "Password Baru"}
          </label>
          <div className="relative">
            <input
              type={showText ? "text" : "password"}
              inputMode={mode === "pin" ? "numeric" : "text"}
              value={newSecret}
              onChange={(e) =>
                setNewSecret(
                  mode === "pin" ? e.target.value.replace(/\D/g, "").slice(0, 12) : e.target.value
                )
              }
              placeholder={mode === "pin" ? "Contoh: 123456" : "Minimal 4 karakter"}
              className="w-full rounded-lg border border-slate-300 px-3 py-2 pr-10 text-sm"
              required
            />
            <button
              type="button"
              onClick={() => setShowText((v) => !v)}
              aria-label={showText ? "Sembunyikan" : "Tampilkan"}
              className="absolute inset-y-0 right-2 flex items-center text-slate-500 hover:text-slate-700"
            >
              {showText ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
            </button>
          </div>
        </div>

        <div className="space-y-1">
          <label className="text-xs font-semibold text-slate-700">
            {mode === "pin" ? "Ulangi PIN Baru" : "Ulangi Password Baru"}
          </label>
          <input
            type={showText ? "text" : "password"}
            inputMode={mode === "pin" ? "numeric" : "text"}
            value={confirmSecret}
            onChange={(e) =>
              setConfirmSecret(
                mode === "pin" ? e.target.value.replace(/\D/g, "").slice(0, 12) : e.target.value
              )
            }
            placeholder={mode === "pin" ? "Ulangi PIN" : "Ulangi password"}
            className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            required
          />
        </div>

        <button
          type="submit"
          disabled={busy}
          className="w-full rounded-lg bg-teal-700 py-2.5 text-sm font-semibold text-white hover:bg-teal-800 disabled:opacity-60"
        >
          {busy ? "Menyimpan..." : isLocked ? "Simpan Perubahan" : "Aktifkan Kunci"}
        </button>
      </form>

      {isLocked && !isEnvManaged && (
        <form
          onSubmit={handleDisable}
          className="space-y-3 rounded-xl border border-slate-200 bg-white p-5 shadow-sm"
        >
          <div className="flex items-center gap-2 text-sm font-bold text-slate-900">
            <ShieldOff className="h-4 w-4 text-red-600" />
            <span>Nonaktifkan Kunci</span>
          </div>
          <p className="text-xs text-slate-600">
            Kembalikan Money Compass ke mode terbuka tanpa PIN atau password.
          </p>
          <input
            type={showText ? "text" : "password"}
            value={disableSecret}
            onChange={(e) => setDisableSecret(e.target.value)}
            placeholder="Masukkan PIN / password saat ini"
            className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            required
          />
          <button
            type="submit"
            disabled={busy}
            className="w-full rounded-lg border border-red-300 bg-red-50 py-2 text-xs font-semibold text-red-800 hover:bg-red-100 disabled:opacity-60"
          >
            Hapus PIN / Password
          </button>
        </form>
      )}

      {isEnvManaged && (
        <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-xs text-amber-900">
          Kunci saat ini masih berasal dari pengaturan server (<code>LOKAFIN_AUTH_TOKEN</code>).
          Anda bisa langsung menggantinya ke PIN/Password pribadi lewat form di atas, atau hapus
          pengaturan tersebut di Vercel jika ingin mode tanpa kunci secara default.
        </div>
      )}
    </div>
  );
}
