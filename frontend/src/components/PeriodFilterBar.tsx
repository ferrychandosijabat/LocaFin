import React, { useEffect, useMemo, useRef, useState } from "react";
import { CalendarRange, ChevronDown, ChevronLeft, ChevronRight, X } from "lucide-react";
import { currentMonthKey, Preferences } from "../lib/api";
import {
  addDaysIso,
  PERIOD_MODE_OPTIONS,
  PeriodMode,
  resolvePeriodWindow,
  toIsoDateLocal,
} from "../lib/period";

export type PeriodWindow = ReturnType<typeof resolvePeriodWindow>;
import { stepMonthKey } from "./MonthHeaderBar";

export interface UsePeriodFilterOptions {
  preferences?: Preferences | null;
  controlledMonth?: string;
  onControlledMonthChange?: (month: string) => void;
}

export interface PeriodFilterController {
  periodMode: PeriodMode;
  setPeriodMode: (mode: PeriodMode) => void;
  activeMonth: string;
  setMonth: (month: string) => void;
  periodWindow: PeriodWindow;
  stepPeriod: (delta: number) => void;
  resetPeriodToCurrent: () => void;
  openCustomModal: () => void;
  periodMenuOpen: boolean;
  setPeriodMenuOpen: React.Dispatch<React.SetStateAction<boolean>>;
  periodMenuRef: React.RefObject<HTMLDivElement>;
  customModalOpen: boolean;
  setCustomModalOpen: React.Dispatch<React.SetStateAction<boolean>>;
  draftStart: string;
  setDraftStart: React.Dispatch<React.SetStateAction<string>>;
  draftEnd: string;
  setDraftEnd: React.Dispatch<React.SetStateAction<string>>;
  customErr: string | null;
  handleApplyCustomRange: (e: React.FormEvent) => void;
}

export function usePeriodFilter(
  options: UsePeriodFilterOptions = {}
): PeriodFilterController {
  const { preferences, controlledMonth, onControlledMonthChange } = options;

  const [periodMode, setPeriodMode] = useState<PeriodMode>("Monthly");
  const [localMonth, setLocalMonth] = useState<string>(() => currentMonthKey());
  const activeMonth = controlledMonth ?? localMonth;
  const setMonth = onControlledMonthChange ?? setLocalMonth;

  const [anchorDate, setAnchorDate] = useState<string>(() =>
    toIsoDateLocal(new Date())
  );
  const [anchorQuarter, setAnchorQuarter] = useState<{ year: number; q: number }>(
    () => {
      const now = new Date();
      return { year: now.getFullYear(), q: Math.floor(now.getMonth() / 3) + 1 };
    }
  );
  const [anchorYear, setAnchorYear] = useState<number>(() =>
    new Date().getFullYear()
  );
  const [customRange, setCustomRange] = useState<{ start: string; end: string }>(
    () => ({
      start: `${currentMonthKey()}-01`,
      end: toIsoDateLocal(new Date()),
    })
  );

  const [periodMenuOpen, setPeriodMenuOpen] = useState(false);
  const periodMenuRef = useRef<HTMLDivElement>(null);
  const [customModalOpen, setCustomModalOpen] = useState(false);
  const [draftStart, setDraftStart] = useState("");
  const [draftEnd, setDraftEnd] = useState("");
  const [customErr, setCustomErr] = useState<string | null>(null);

  const dateLocale = preferences?.language === "en" ? "en-US" : "id-ID";
  const periodWindow = useMemo(
    () =>
      resolvePeriodWindow({
        mode: periodMode,
        activeMonth,
        anchorDate,
        anchorQuarter,
        anchorYear,
        customRange,
        firstDayOfMonth: preferences?.first_day_of_month ?? 1,
        firstDayOfWeek: preferences?.first_day_of_week ?? "Monday",
        locale: dateLocale,
      }),
    [
      periodMode,
      activeMonth,
      anchorDate,
      anchorQuarter,
      anchorYear,
      customRange,
      preferences?.first_day_of_month,
      preferences?.first_day_of_week,
      dateLocale,
    ]
  );

  const stepPeriod = (delta: number) => {
    if (periodMode === "Daily") {
      setAnchorDate((prev) => addDaysIso(prev, delta));
    } else if (periodMode === "Weekly") {
      setAnchorDate((prev) => addDaysIso(prev, delta * 7));
    } else if (periodMode === "Monthly") {
      setMonth(stepMonthKey(activeMonth, delta));
    } else if (periodMode === "Quarterly") {
      setAnchorQuarter((prev) => {
        const idx = prev.year * 4 + (prev.q - 1) + delta;
        return { year: Math.floor(idx / 4), q: ((idx % 4) + 4) % 4 + 1 };
      });
    } else if (periodMode === "Yearly") {
      setAnchorYear((prev) => prev + delta);
    }
  };

  const resetPeriodToCurrent = () => {
    const now = new Date();
    if (periodMode === "Daily" || periodMode === "Weekly") {
      setAnchorDate(toIsoDateLocal(now));
    } else if (periodMode === "Monthly") {
      setMonth(currentMonthKey());
    } else if (periodMode === "Quarterly") {
      setAnchorQuarter({
        year: now.getFullYear(),
        q: Math.floor(now.getMonth() / 3) + 1,
      });
    } else if (periodMode === "Yearly") {
      setAnchorYear(now.getFullYear());
    }
  };

  const openCustomModal = () => {
    setPeriodMenuOpen(false);
    setDraftStart(customRange.start);
    setDraftEnd(customRange.end);
    setCustomErr(null);
    setCustomModalOpen(true);
  };

  const handleApplyCustomRange = (e: React.FormEvent) => {
    e.preventDefault();
    if (!draftStart || !draftEnd) {
      setCustomErr("Start date dan End date wajib diisi.");
      return;
    }
    if (draftStart > draftEnd) {
      setCustomErr("Start date tidak boleh melebihi End date.");
      return;
    }
    setCustomRange({ start: draftStart, end: draftEnd });
    setPeriodMode("Custom");
    setCustomErr(null);
    setCustomModalOpen(false);
  };

  useEffect(() => {
    if (!periodMenuOpen) return;
    const onOutside = (e: MouseEvent) => {
      if (
        periodMenuRef.current &&
        !periodMenuRef.current.contains(e.target as Node)
      ) {
        setPeriodMenuOpen(false);
      }
    };
    document.addEventListener("mousedown", onOutside);
    return () => document.removeEventListener("mousedown", onOutside);
  }, [periodMenuOpen]);

  return {
    periodMode,
    setPeriodMode,
    activeMonth,
    setMonth,
    periodWindow,
    stepPeriod,
    resetPeriodToCurrent,
    openCustomModal,
    periodMenuOpen,
    setPeriodMenuOpen,
    periodMenuRef,
    customModalOpen,
    setCustomModalOpen,
    draftStart,
    setDraftStart,
    draftEnd,
    setDraftEnd,
    customErr,
    handleApplyCustomRange,
  };
}

interface PeriodFilterBarProps {
  period: PeriodFilterController;
  children?: React.ReactNode;
}

export const PeriodFilterBar: React.FC<PeriodFilterBarProps> = ({
  period,
  children,
}) => {
  const {
    periodMode,
    setPeriodMode,
    periodWindow,
    stepPeriod,
    resetPeriodToCurrent,
    openCustomModal,
    periodMenuOpen,
    setPeriodMenuOpen,
    periodMenuRef,
  } = period;

  return (
    <div className="space-y-3 rounded-xl border border-slate-200 bg-white p-3.5 shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 flex-1 items-center gap-2">
          {periodWindow.canStep && (
            <button
              type="button"
              onClick={() => stepPeriod(-1)}
              aria-label="Periode sebelumnya"
              className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100"
            >
              <ChevronLeft className="h-4 w-4" />
            </button>
          )}

          <div className="min-w-0 flex-1 text-center">
            <div className="truncate text-sm font-bold text-slate-900 sm:text-base">
              {periodWindow.label}
            </div>
            {periodWindow.canStep && !periodWindow.isCurrent && (
              <button
                type="button"
                onClick={resetPeriodToCurrent}
                className="mt-0.5 rounded-full bg-teal-50 px-2 py-0.5 text-[10px] font-semibold text-teal-700 hover:bg-teal-100"
              >
                Kembali ke Sekarang
              </button>
            )}
            {periodMode === "Custom" && (
              <button
                type="button"
                onClick={openCustomModal}
                className="mt-0.5 rounded-full bg-teal-50 px-2 py-0.5 text-[10px] font-semibold text-teal-700 hover:bg-teal-100"
              >
                Ubah Tanggal
              </button>
            )}
          </div>

          {periodWindow.canStep && (
            <button
              type="button"
              onClick={() => stepPeriod(1)}
              aria-label="Periode berikutnya"
              className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100"
            >
              <ChevronRight className="h-4 w-4" />
            </button>
          )}
        </div>

        {/* Single Period Filter Button (Radio Menu) */}
        <div ref={periodMenuRef} className="relative shrink-0">
          <button
            type="button"
            aria-label="Pilih periode"
            aria-expanded={periodMenuOpen}
            onClick={() => setPeriodMenuOpen((v) => !v)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-slate-50 px-3 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-100"
          >
            <CalendarRange className="h-3.5 w-3.5 shrink-0 text-teal-700" />
            <span>{periodMode}</span>
            <ChevronDown className="h-3.5 w-3.5 shrink-0 text-slate-500" />
          </button>

          {periodMenuOpen && (
            <div
              role="radiogroup"
              aria-label="Mode periode"
              className="absolute right-0 top-full z-40 mt-1.5 w-56 rounded-xl border border-slate-200 bg-white p-1.5 shadow-xl"
            >
              {PERIOD_MODE_OPTIONS.map((opt) => {
                const selected = periodMode === opt.value;
                return (
                  <button
                    key={opt.value}
                    type="button"
                    role="radio"
                    aria-checked={selected}
                    onClick={() => {
                      if (opt.value === "Custom") {
                        openCustomModal();
                      } else {
                        setPeriodMode(opt.value);
                        setPeriodMenuOpen(false);
                      }
                    }}
                    className={`flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left transition ${
                      selected
                        ? "bg-teal-50 text-teal-900"
                        : "text-slate-700 hover:bg-slate-100"
                    }`}
                  >
                    <span
                      className={`flex h-4 w-4 shrink-0 items-center justify-center rounded-full border-2 ${
                        selected ? "border-teal-700" : "border-slate-300"
                      }`}
                    >
                      {selected && (
                        <span className="h-2 w-2 rounded-full bg-teal-700" />
                      )}
                    </span>
                    <span className="min-w-0 flex-1 leading-tight">
                      <span className="block text-xs font-bold">{opt.label}</span>
                      <span className="block text-[10px] text-slate-500">
                        {opt.desc}
                      </span>
                    </span>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {children}
    </div>
  );
};

export const PeriodCustomModal: React.FC<{ period: PeriodFilterController }> = ({
  period,
}) => {
  const {
    customModalOpen,
    setCustomModalOpen,
    draftStart,
    setDraftStart,
    draftEnd,
    setDraftEnd,
    customErr,
    handleApplyCustomRange,
  } = period;

  if (!customModalOpen) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4"
      onClick={() => setCustomModalOpen(false)}
    >
      <form
        onSubmit={handleApplyCustomRange}
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-sm space-y-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-2xl"
      >
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2 text-slate-900">
            <CalendarRange className="h-5 w-5 text-teal-700" />
            <h3 className="text-base font-bold">Rentang Waktu Custom</h3>
          </div>
          <button
            type="button"
            onClick={() => setCustomModalOpen(false)}
            aria-label="Tutup"
            className="rounded-lg p-1 text-slate-500 hover:bg-slate-100"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {customErr && (
          <div className="rounded-lg border border-red-300 bg-red-50 px-3 py-2 text-xs font-semibold text-red-800">
            {customErr}
          </div>
        )}

        <div className="space-y-3">
          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-700">
              Start Date
            </label>
            <input
              type="date"
              value={draftStart}
              onChange={(e) => setDraftStart(e.target.value)}
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              required
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-700">
              End Date
            </label>
            <input
              type="date"
              value={draftEnd}
              onChange={(e) => setDraftEnd(e.target.value)}
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              required
            />
          </div>
        </div>

        <div className="flex justify-end gap-2 pt-1">
          <button
            type="button"
            onClick={() => setCustomModalOpen(false)}
            className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
          >
            Batal
          </button>
          <button
            type="submit"
            className="rounded-lg bg-teal-700 px-4 py-2 text-xs font-semibold text-white hover:bg-teal-800"
          >
            Terapkan Rentang
          </button>
        </div>
      </form>
    </div>
  );
};
