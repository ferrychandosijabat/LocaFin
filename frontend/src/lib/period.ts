import { formatMonthLabel } from "../components/MonthHeaderBar";
import { currentMonthKey } from "./api";

export type PeriodMode =
  | "Daily"
  | "Weekly"
  | "Monthly"
  | "Quarterly"
  | "Yearly"
  | "All"
  | "Custom";

export const PERIOD_MODE_OPTIONS: {
  value: PeriodMode;
  label: string;
  desc: string;
}[] = [
  { value: "Daily", label: "Daily", desc: "Per hari" },
  { value: "Weekly", label: "Weekly", desc: "Per minggu" },
  { value: "Monthly", label: "Monthly", desc: "Per bulan" },
  { value: "Quarterly", label: "Quarterly", desc: "Per kuartal (3 bulan)" },
  { value: "Yearly", label: "Yearly", desc: "Per tahun" },
  { value: "All", label: "All", desc: "Semua transaksi" },
  { value: "Custom", label: "Custom", desc: "Pilih Start & End date" },
];

const QUARTER_MONTH_LABELS: Record<number, string> = {
  1: "Jan – Mar",
  2: "Apr – Jun",
  3: "Jul – Sep",
  4: "Okt – Des",
};

export function toIsoDateLocal(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(
    d.getDate()
  ).padStart(2, "0")}`;
}

export function addDaysIso(isoDate: string, delta: number): string {
  const [y, m, d] = isoDate.split("-").map(Number);
  return toIsoDateLocal(new Date(y, m - 1, d + delta));
}

export function formatShortDate(isoDate: string, locale: string): string {
  const [y, m, d] = isoDate.split("-").map(Number);
  return new Date(y, m - 1, d).toLocaleDateString(locale, {
    day: "2-digit",
    month: "short",
    year: "numeric",
  });
}

export function formatShortDayMonth(isoDate: string, locale: string): string {
  const [y, m, d] = isoDate.split("-").map(Number);
  return new Date(y, m - 1, d).toLocaleDateString(locale, {
    day: "2-digit",
    month: "short",
  });
}

export function computeMonthBounds(
  mk: string,
  firstDayOfMonth = 1
): { startDt: string; endDt: string } {
  const [y, m] = mk.split("-").map(Number);
  const fdm = Math.min(28, Math.max(1, firstDayOfMonth || 1));
  if (fdm === 1) {
    const lastDay = new Date(y, m, 0).getDate();
    return {
      startDt: `${mk}-01 00:00:00`,
      endDt: `${mk}-${String(lastDay).padStart(2, "0")} 23:59:59`,
    };
  }
  const startDay = Math.min(fdm, new Date(y, m, 0).getDate());
  const nextY = m === 12 ? y + 1 : y;
  const nextM = m === 12 ? 1 : m + 1;
  const nextStartDay = Math.min(fdm, new Date(nextY, nextM, 0).getDate());
  const endObj = new Date(nextY, nextM - 1, nextStartDay - 1);
  const endIso = `${endObj.getFullYear()}-${String(endObj.getMonth() + 1).padStart(
    2,
    "0"
  )}-${String(endObj.getDate()).padStart(2, "0")}`;
  return {
    startDt: `${y}-${String(m).padStart(2, "0")}-${String(startDay).padStart(
      2,
      "0"
    )} 00:00:00`,
    endDt: `${endIso} 23:59:59`,
  };
}

export function resolvePeriodWindow(opts: {
  mode: PeriodMode;
  activeMonth: string;
  anchorDate: string;
  anchorQuarter: { year: number; q: number };
  anchorYear: number;
  customRange: { start: string; end: string };
  firstDayOfMonth: number;
  firstDayOfWeek: "Monday" | "Sunday";
  locale: string;
}): {
  startDt: string | null;
  endDt: string | null;
  label: string;
  canStep: boolean;
  isCurrent: boolean;
} {
  const today = new Date();
  const todayIso = toIsoDateLocal(today);
  const currentMk = currentMonthKey();
  const currentYear = today.getFullYear();
  const currentQ = Math.floor(today.getMonth() / 3) + 1;

  switch (opts.mode) {
    case "Daily":
      return {
        startDt: `${opts.anchorDate} 00:00:00`,
        endDt: `${opts.anchorDate} 23:59:59`,
        label: formatShortDate(opts.anchorDate, opts.locale),
        canStep: true,
        isCurrent: opts.anchorDate === todayIso,
      };
    case "Weekly": {
      const [y, m, d] = opts.anchorDate.split("-").map(Number);
      const dt = new Date(y, m - 1, d);
      const jsDay = dt.getDay();
      const diffToStart =
        opts.firstDayOfWeek === "Sunday" ? -jsDay : jsDay === 0 ? -6 : 1 - jsDay;
      const startObj = new Date(y, m - 1, d + diffToStart);
      const endObj = new Date(
        startObj.getFullYear(),
        startObj.getMonth(),
        startObj.getDate() + 6
      );
      const startIso = toIsoDateLocal(startObj);
      const endIso = toIsoDateLocal(endObj);
      return {
        startDt: `${startIso} 00:00:00`,
        endDt: `${endIso} 23:59:59`,
        label: `${formatShortDayMonth(startIso, opts.locale)} – ${formatShortDate(
          endIso,
          opts.locale
        )}`,
        canStep: true,
        isCurrent: todayIso >= startIso && todayIso <= endIso,
      };
    }
    case "Monthly": {
      const { startDt, endDt } = computeMonthBounds(
        opts.activeMonth,
        opts.firstDayOfMonth
      );
      return {
        startDt,
        endDt,
        label: formatMonthLabel(opts.activeMonth),
        canStep: true,
        isCurrent: opts.activeMonth === currentMk,
      };
    }
    case "Quarterly": {
      const { year, q } = opts.anchorQuarter;
      const startM = (q - 1) * 3 + 1;
      const endM = startM + 2;
      const lastDay = new Date(year, endM, 0).getDate();
      return {
        startDt: `${year}-${String(startM).padStart(2, "0")}-01 00:00:00`,
        endDt: `${year}-${String(endM).padStart(2, "0")}-${String(lastDay).padStart(
          2,
          "0"
        )} 23:59:59`,
        label: `Q${q} ${year} (${QUARTER_MONTH_LABELS[q]})`,
        canStep: true,
        isCurrent: year === currentYear && q === currentQ,
      };
    }
    case "Yearly":
      return {
        startDt: `${opts.anchorYear}-01-01 00:00:00`,
        endDt: `${opts.anchorYear}-12-31 23:59:59`,
        label: String(opts.anchorYear),
        canStep: true,
        isCurrent: opts.anchorYear === currentYear,
      };
    case "Custom": {
      const start = opts.customRange.start || todayIso;
      const end = opts.customRange.end || start;
      return {
        startDt: `${start} 00:00:00`,
        endDt: `${end} 23:59:59`,
        label: `${formatShortDayMonth(start, opts.locale)} – ${formatShortDate(
          end,
          opts.locale
        )}`,
        canStep: false,
        isCurrent: false,
      };
    }
    case "All":
    default:
      return {
        startDt: null,
        endDt: null,
        label: "Semua Periode",
        canStep: false,
        isCurrent: true,
      };
  }
}
