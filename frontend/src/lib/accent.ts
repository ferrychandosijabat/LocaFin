export type AccentKey =
  | "teal"
  | "blue"
  | "indigo"
  | "emerald"
  | "violet"
  | "rose"
  | "amber";

export interface AccentPreset {
  key: AccentKey;
  label: string;
  swatch: string;
  s50: string;
  s100: string;
  s200: string;
  s300: string;
  s400: string;
  s500: string;
  s600: string;
  s700: string;
  s800: string;
  s900: string;
  darkText: string;
  darkBg50: string;
  darkBg100: string;
  darkBorder: string;
  darkHover50: string;
}

export const ACCENT_PRESETS: AccentPreset[] = [
  {
    key: "teal",
    label: "Teal",
    swatch: "#0F766E",
    s50: "#F0FDFA",
    s100: "#CCFBF1",
    s200: "#99F6E4",
    s300: "#5EEAD4",
    s400: "#2DD4BF",
    s500: "#14B8A6",
    s600: "#0D9488",
    s700: "#0F766E",
    s800: "#115E59",
    s900: "#134E4A",
    darkText: "#5EEAD4",
    darkBg50: "rgba(15, 118, 110, 0.2)",
    darkBg100: "rgba(15, 118, 110, 0.3)",
    darkBorder: "rgba(45, 212, 191, 0.35)",
    darkHover50: "rgba(15, 118, 110, 0.28)",
  },
  {
    key: "blue",
    label: "Biru",
    swatch: "#1D4ED8",
    s50: "#EFF6FF",
    s100: "#DBEAFE",
    s200: "#BFDBFE",
    s300: "#93C5FD",
    s400: "#60A5FA",
    s500: "#3B82F6",
    s600: "#2563EB",
    s700: "#1D4ED8",
    s800: "#1E40AF",
    s900: "#1E3A8A",
    darkText: "#93C5FD",
    darkBg50: "rgba(29, 78, 216, 0.22)",
    darkBg100: "rgba(29, 78, 216, 0.32)",
    darkBorder: "rgba(96, 165, 250, 0.35)",
    darkHover50: "rgba(29, 78, 216, 0.28)",
  },
  {
    key: "indigo",
    label: "Indigo",
    swatch: "#4338CA",
    s50: "#EEF2FF",
    s100: "#E0E7FF",
    s200: "#C7D2FE",
    s300: "#A5B4FC",
    s400: "#818CF8",
    s500: "#6366F1",
    s600: "#4F46E5",
    s700: "#4338CA",
    s800: "#3730A3",
    s900: "#312E81",
    darkText: "#A5B4FC",
    darkBg50: "rgba(67, 56, 202, 0.22)",
    darkBg100: "rgba(67, 56, 202, 0.32)",
    darkBorder: "rgba(129, 140, 248, 0.35)",
    darkHover50: "rgba(67, 56, 202, 0.28)",
  },
  {
    key: "emerald",
    label: "Hijau",
    swatch: "#047857",
    s50: "#ECFDF5",
    s100: "#D1FAE5",
    s200: "#A7F3D0",
    s300: "#6EE7B7",
    s400: "#34D399",
    s500: "#10B981",
    s600: "#059669",
    s700: "#047857",
    s800: "#065F46",
    s900: "#064E3B",
    darkText: "#6EE7B7",
    darkBg50: "rgba(4, 120, 87, 0.22)",
    darkBg100: "rgba(4, 120, 87, 0.32)",
    darkBorder: "rgba(52, 211, 153, 0.35)",
    darkHover50: "rgba(4, 120, 87, 0.28)",
  },
  {
    key: "violet",
    label: "Ungu",
    swatch: "#6D28D9",
    s50: "#F5F3FF",
    s100: "#EDE9FE",
    s200: "#DDD6FE",
    s300: "#C4B5FD",
    s400: "#A78BFA",
    s500: "#8B5CF6",
    s600: "#7C3AED",
    s700: "#6D28D9",
    s800: "#5B21B6",
    s900: "#4C1D95",
    darkText: "#C4B5FD",
    darkBg50: "rgba(109, 40, 217, 0.22)",
    darkBg100: "rgba(109, 40, 217, 0.32)",
    darkBorder: "rgba(167, 139, 250, 0.35)",
    darkHover50: "rgba(109, 40, 217, 0.28)",
  },
  {
    key: "rose",
    label: "Rose",
    swatch: "#BE123C",
    s50: "#FFF1F2",
    s100: "#FFE4E6",
    s200: "#FECDD3",
    s300: "#FDA4AF",
    s400: "#FB7185",
    s500: "#F43F5E",
    s600: "#E11D48",
    s700: "#BE123C",
    s800: "#9F1239",
    s900: "#881337",
    darkText: "#FDA4AF",
    darkBg50: "rgba(190, 18, 60, 0.22)",
    darkBg100: "rgba(190, 18, 60, 0.32)",
    darkBorder: "rgba(251, 113, 133, 0.35)",
    darkHover50: "rgba(190, 18, 60, 0.28)",
  },
  {
    key: "amber",
    label: "Amber",
    swatch: "#B45309",
    s50: "#FFFBEB",
    s100: "#FEF3C7",
    s200: "#FDE68A",
    s300: "#FCD34D",
    s400: "#FBBF24",
    s500: "#F59E0B",
    s600: "#D97706",
    s700: "#B45309",
    s800: "#92400E",
    s900: "#78350F",
    darkText: "#FCD34D",
    darkBg50: "rgba(180, 83, 9, 0.22)",
    darkBg100: "rgba(180, 83, 9, 0.32)",
    darkBorder: "rgba(251, 191, 36, 0.35)",
    darkHover50: "rgba(180, 83, 9, 0.28)",
  },
];

export function normalizeAccentKey(raw: string | undefined | null): AccentKey {
  const found = ACCENT_PRESETS.find((p) => p.key === raw);
  return found ? found.key : "teal";
}

export function applyAccentToDocument(key: AccentKey): void {
  if (typeof document === "undefined") return;
  const preset = ACCENT_PRESETS.find((p) => p.key === key) || ACCENT_PRESETS[0];
  const root = document.documentElement;
  root.style.setProperty("--accent-50", preset.s50);
  root.style.setProperty("--accent-100", preset.s100);
  root.style.setProperty("--accent-200", preset.s200);
  root.style.setProperty("--accent-300", preset.s300);
  root.style.setProperty("--accent-400", preset.s400);
  root.style.setProperty("--accent-500", preset.s500);
  root.style.setProperty("--accent-600", preset.s600);
  root.style.setProperty("--accent-700", preset.s700);
  root.style.setProperty("--accent-800", preset.s800);
  root.style.setProperty("--accent-900", preset.s900);
  root.style.setProperty("--accent-dark-text", preset.darkText);
  root.style.setProperty("--accent-dark-bg50", preset.darkBg50);
  root.style.setProperty("--accent-dark-bg100", preset.darkBg100);
  root.style.setProperty("--accent-dark-border", preset.darkBorder);
  root.style.setProperty("--accent-dark-hover50", preset.darkHover50);
}
