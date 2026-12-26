import React, { createContext, useContext, useEffect, useState } from "react";
import { AccentKey, applyAccentToDocument, normalizeAccentKey } from "./accent";

export type ThemeMode = "light" | "dark";

interface ThemeContextValue {
  theme: ThemeMode;
  isDark: boolean;
  toggleTheme: () => void;
  setTheme: (next: ThemeMode) => void;
  accent: AccentKey;
  setAccent: (next: AccentKey | string) => void;
}

const STORAGE_KEY = "lokafin_theme";
const ACCENT_STORAGE_KEY = "money_compass_accent";

const ThemeContext = createContext<ThemeContextValue>({
  theme: "light",
  isDark: false,
  toggleTheme: () => {},
  setTheme: () => {},
  accent: "teal",
  setAccent: () => {},
});

function readInitialTheme(): ThemeMode {
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (saved === "dark" || saved === "light") return saved;
  } catch {
    // ignore storage errors
  }
  return "light";
}

function readInitialAccent(): AccentKey {
  try {
    const saved = localStorage.getItem(ACCENT_STORAGE_KEY);
    if (saved) return normalizeAccentKey(saved);
  } catch {
    // ignore storage errors
  }
  return "teal";
}

export const ThemeProvider: React.FC<{ children: React.ReactNode }> = ({
  children,
}) => {
  const [theme, setTheme] = useState<ThemeMode>(readInitialTheme);
  const [accent, setAccentState] = useState<AccentKey>(readInitialAccent);
  const isDark = theme === "dark";

  useEffect(() => {
    document.documentElement.classList.toggle("dark", isDark);
    try {
      localStorage.setItem(STORAGE_KEY, theme);
    } catch {
      // ignore storage errors
    }
  }, [theme, isDark]);

  useEffect(() => {
    applyAccentToDocument(accent);
    try {
      localStorage.setItem(ACCENT_STORAGE_KEY, accent);
    } catch {
      // ignore storage errors
    }
  }, [accent]);

  const toggleTheme = () => setTheme((prev) => (prev === "dark" ? "light" : "dark"));
  const setAccent = (next: AccentKey | string) => setAccentState(normalizeAccentKey(next));

  return (
    <ThemeContext.Provider value={{ theme, isDark, toggleTheme, setTheme, accent, setAccent }}>
      {children}
    </ThemeContext.Provider>
  );
};

export function useTheme(): ThemeContextValue {
  return useContext(ThemeContext);
}
