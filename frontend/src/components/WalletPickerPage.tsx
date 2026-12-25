import React, { useMemo } from "react";
import { ArrowLeft, Check, Plus } from "lucide-react";
import { WalletIcon } from "./WalletVisuals";
import { formatIDR, WalletBalance } from "../lib/api";

interface WalletPickerPageProps {
  title?: string;
  wallets: WalletBalance[];
  selectedWallet: string;
  onSelect: (walletName: string) => void;
  onBack: () => void;
  onAddNew?: () => void;
}

export const WalletPickerPage: React.FC<WalletPickerPageProps> = ({
  title = "Select wallet",
  wallets,
  selectedWallet,
  onSelect,
  onBack,
  onAddNew,
}) => {
  const activeWallets = useMemo(
    () => wallets.filter((w) => !w.is_archived),
    [wallets]
  );
  const includedWallets = useMemo(
    () => activeWallets.filter((w) => !w.exclude_from_balance),
    [activeWallets]
  );
  const excludedWallets = useMemo(
    () => activeWallets.filter((w) => Boolean(w.exclude_from_balance)),
    [activeWallets]
  );

  const renderWalletRow = (w: WalletBalance) => {
    const checked = selectedWallet === w.name;
    return (
      <button
        key={w.id || w.name}
        type="button"
        onClick={() => onSelect(w.name)}
        className="flex w-full items-center justify-between gap-3 rounded-xl px-3 py-2.5 text-left transition hover:bg-slate-50"
      >
        <div className="flex min-w-0 flex-1 items-center gap-3">
          <span
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-white shadow-sm"
            style={{ backgroundColor: w.color || "#0F766E" }}
          >
            <WalletIcon icon={w.icon || "wallet"} className="h-5 w-5" />
          </span>
          <div className="min-w-0 flex-1">
            <div className="truncate text-sm font-bold text-slate-900">
              {w.name}
            </div>
            <div className="text-xs font-medium text-slate-500">
              {formatIDR(w.balance)}
            </div>
          </div>
        </div>
        <span
          className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full border-2 transition ${
            checked
              ? "border-teal-600 bg-teal-600 text-white"
              : "border-slate-300 bg-transparent"
          }`}
        >
          {checked && <Check className="h-3.5 w-3.5 stroke-[3]" />}
        </span>
      </button>
    );
  };

  return (
    <div className="mx-auto max-w-xl space-y-3">
      <div className="flex items-center justify-between rounded-xl border border-slate-200 bg-white px-3 py-2.5 shadow-sm">
        <div className="flex items-center gap-2.5">
          <button
            type="button"
            onClick={onBack}
            aria-label="Kembali"
            className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-slate-700 hover:bg-slate-100"
          >
            <ArrowLeft className="h-5 w-5" />
          </button>
          <h2 className="text-base font-bold text-slate-900">{title}</h2>
        </div>
        {onAddNew && (
          <button
            type="button"
            onClick={onAddNew}
            title="Tambah Dompet Baru"
            aria-label="Tambah Dompet Baru"
            className="inline-flex h-8 items-center gap-1 rounded-lg bg-teal-700 px-2.5 text-xs font-semibold text-white hover:bg-teal-800"
          >
            <Plus className="h-4 w-4" />
            <span>Tambah</span>
          </button>
        )}
      </div>

      <div className="space-y-4 rounded-xl border border-slate-200 bg-white p-3 shadow-sm">
        {includedWallets.length > 0 && (
          <div className="space-y-1">
            <div className="px-2 pb-1 text-xs font-semibold text-slate-500">
              Included in total
            </div>
            {includedWallets.map(renderWalletRow)}
          </div>
        )}

        {excludedWallets.length > 0 && (
          <div className="space-y-1 border-t border-slate-100 pt-3">
            <div className="px-2 pb-1 text-xs font-semibold text-slate-500">
              Excluded from total
            </div>
            {excludedWallets.map(renderWalletRow)}
          </div>
        )}

        {activeWallets.length === 0 && (
          <div className="py-8 text-center text-xs text-slate-500">
            Belum ada dompet aktif.
          </div>
        )}
      </div>
    </div>
  );
};
