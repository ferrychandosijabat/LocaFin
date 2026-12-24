import React, { useEffect, useState } from "react";
import { Check, Hash } from "lucide-react";

export interface ColorPreset {
  hex: string;
  label: string;
}

export const COLOR_PALETTE_28: ColorPreset[] = [
  // Row 1: Warm & Reds
  { hex: "#DC2626", label: "Merah" },
  { hex: "#E11D48", label: "Rose" },
  { hex: "#DB2777", label: "Pink" },
  { hex: "#C026D3", label: "Fuchsia" },
  { hex: "#F97316", label: "Coral Oranye" },
  { hex: "#EA580C", label: "Oranye" },
  { hex: "#D97706", label: "Amber" },
  // Row 2: Gold, Greens & Teals
  { hex: "#CA8A04", label: "Emas" },
  { hex: "#65A30D", label: "Lime" },
  { hex: "#16A34A", label: "Hijau" },
  { hex: "#059669", label: "Emerald" },
  { hex: "#0D9488", label: "Teal Cerah" },
  { hex: "#0F766E", label: "Teal LokaFin" },
  { hex: "#0891B2", label: "Cyan" },
  // Row 3: Blues, Indigos & Purples
  { hex: "#0284C7", label: "Biru Langit" },
  { hex: "#2563EB", label: "Biru Cerah" },
  { hex: "#1D4ED8", label: "Biru Bank" },
  { hex: "#4F46E5", label: "Indigo Cerah" },
  { hex: "#4338CA", label: "Indigo" },
  { hex: "#7C3AED", label: "Violet" },
  { hex: "#9333EA", label: "Ungu" },
  // Row 4: Deep & Earthy Neutrals
  { hex: "#A21CAF", label: "Magenta" },
  { hex: "#9F1239", label: "Maroon" },
  { hex: "#9A3412", label: "Terakota" },
  { hex: "#78350F", label: "Cokelat Kopi" },
  { hex: "#3F6212", label: "Zaitun" },
  { hex: "#475569", label: "Slate" },
  { hex: "#1E293B", label: "Charcoal" },
];

export function parseHexColor(input: string | null | undefined): string | null {
  if (!input) return null;
  let raw = input.trim();
  if (raw.startsWith("#")) raw = raw.slice(1);
  if (/^[0-9A-Fa-f]{3}$/.test(raw)) {
    raw = raw
      .split("")
      .map((c) => c + c)
      .join("");
  }
  if (/^[0-9A-Fa-f]{6}$/.test(raw)) {
    return `#${raw.toUpperCase()}`;
  }
  return null;
}

export function hexToRgba(hex: string | null | undefined, alpha: number): string {
  const parsed = parseHexColor(hex) || "#0F766E";
  const r = parseInt(parsed.slice(1, 3), 16);
  const g = parseInt(parsed.slice(3, 5), 16);
  const b = parseInt(parsed.slice(5, 7), 16);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

export function cardSurfaceStyle(
  accentHex: string,
  isSelected = false,
  isDark?: boolean
): React.CSSProperties {
  const valid = parseHexColor(accentHex) || "#0F766E";
  const darkActive =
    typeof isDark === "boolean"
      ? isDark
      : typeof document !== "undefined" &&
        document.documentElement.classList.contains("dark");
  if (darkActive) {
    return {
      background: `linear-gradient(135deg, ${hexToRgba(valid, 0.34)} 0%, ${hexToRgba(
        valid,
        0.15
      )} 58%, #111827 100%)`,
      borderColor: isSelected ? valid : hexToRgba(valid, 0.58),
      borderTopWidth: "6px",
      borderTopColor: valid,
      ...(isSelected ? { boxShadow: `0 0 0 2px ${valid}` } : {}),
    };
  }
  return {
    background: `linear-gradient(135deg, ${hexToRgba(valid, 0.2)} 0%, ${hexToRgba(
      valid,
      0.07
    )} 58%, #FFFFFF 100%)`,
    borderColor: isSelected ? valid : hexToRgba(valid, 0.48),
    borderTopWidth: "6px",
    borderTopColor: valid,
    ...(isSelected ? { boxShadow: `0 0 0 2px ${valid}` } : {}),
  };
}

interface ColorPickerPanelProps {
  label: string;
  value: string;
  onChange: (hex: string) => void;
}

export const ColorPickerPanel: React.FC<ColorPickerPanelProps> = ({
  label,
  value,
  onChange,
}) => {
  const safeHex = parseHexColor(value) || "#0F766E";
  const [hexDraft, setHexDraft] = useState(safeHex);
  const [hexInvalid, setHexInvalid] = useState(false);

  useEffect(() => {
    setHexDraft(safeHex);
    setHexInvalid(false);
  }, [safeHex]);

  const handleHexTextChange = (rawText: string) => {
    const cleaned = rawText.toUpperCase();
    setHexDraft(cleaned);

    // Only auto-apply live on 6-digit hex (or # + 6 hex) so 3-digit typing doesn't jump mid-input
    const trimmed = cleaned.trim().replace(/^#/, "");
    if (/^[0-9A-F]{6}$/.test(trimmed)) {
      const normalized = `#${trimmed}`;
      setHexInvalid(false);
      onChange(normalized);
    } else if (/^[0-9A-F]{0,6}$/.test(trimmed)) {
      setHexInvalid(false);
    } else {
      setHexInvalid(true);
    }
  };

  const handleHexBlur = () => {
    const parsed = parseHexColor(hexDraft);
    if (parsed) {
      setHexDraft(parsed);
      setHexInvalid(false);
      onChange(parsed);
    } else {
      setHexInvalid(true);
    }
  };

  return (
    <div className="space-y-2.5">
      <div className="flex items-center justify-between gap-2">
        <label className="text-xs font-semibold text-slate-700">{label}</label>
        <span className="text-[11px] font-medium text-slate-500">
          {COLOR_PALETTE_28.length} preset + Hex
        </span>
      </div>

      {/* 28 Preset Color Swatches */}
      <div className="grid grid-cols-7 gap-1.5">
        {COLOR_PALETTE_28.map((preset) => {
          const selected = safeHex === preset.hex;
          return (
            <button
              key={preset.hex}
              type="button"
              onClick={() => {
                setHexInvalid(false);
                onChange(preset.hex);
              }}
              title={`${preset.label} (${preset.hex})`}
              className={`flex h-9 w-full items-center justify-center rounded-lg border-2 shadow-sm transition ${
                selected
                  ? "scale-105 border-slate-900 ring-2 ring-slate-300"
                  : "border-white/60 hover:scale-105"
              }`}
              style={{ backgroundColor: preset.hex }}
            >
              {selected && <Check className="h-4 w-4 text-white drop-shadow" />}
            </button>
          );
        })}
      </div>

      {/* Native Color Wheel + Direct Editable Hex Code Input */}
      <div
        className="flex flex-wrap items-center gap-2.5 rounded-xl border p-2.5"
        style={{
          backgroundColor: hexToRgba(safeHex, 0.08),
          borderColor: hexToRgba(safeHex, 0.35),
        }}
      >
        <label
          title="Pilih warna bebas lewat color picker"
          className="flex cursor-pointer items-center gap-2"
        >
          <input
            type="color"
            value={safeHex}
            onChange={(e) => {
              const up = e.target.value.toUpperCase();
              setHexInvalid(false);
              setHexDraft(up);
              onChange(up);
            }}
            className="h-9 w-11 cursor-pointer rounded-lg border border-slate-300 bg-white p-0.5"
          />
        </label>

        <div className="min-w-0 flex-1">
          <div className="mb-0.5 text-[11px] font-semibold text-slate-600">
            Input Kode Hex Warna (mis. #FF5733)
          </div>
          <div className="relative flex items-center">
            <Hash className="pointer-events-none absolute left-2.5 h-3.5 w-3.5 text-slate-400" />
            <input
              type="text"
              value={hexDraft}
              onChange={(e) => handleHexTextChange(e.target.value)}
              onBlur={handleHexBlur}
              placeholder="#FF5733"
              maxLength={7}
              spellCheck={false}
              aria-label="Kode Hex Warna"
              className={`w-full rounded-lg border bg-white py-1.5 pl-7 pr-3 font-mono text-xs font-bold tracking-wider text-slate-900 focus:outline-none ${
                hexInvalid
                  ? "border-red-500 ring-1 ring-red-400"
                  : "border-slate-300 focus:border-slate-900"
              }`}
            />
          </div>
        </div>
      </div>

      {hexInvalid && (
        <p className="text-[11px] font-semibold text-red-700">
          Format Hex tidak valid. Gunakan 6 digit seperti <code className="font-mono">#FF5733</code>.
        </p>
      )}
    </div>
  );
};
