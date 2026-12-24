import { useEffect, useMemo, useRef, useState } from "react";

export const LAST_WALLET_KEY = "lokafin_last_wallet";
export const LAST_DST_WALLET_KEY = "lokafin_last_dst_wallet";

export function getLastWallet(fallback = "BCA"): string {
  try {
    const val = localStorage.getItem(LAST_WALLET_KEY);
    return val && val.trim() ? val.trim() : fallback;
  } catch {
    return fallback;
  }
}

export function setLastWallet(wallet: string): void {
  const clean = (wallet || "").trim();
  if (!clean) return;
  try {
    localStorage.setItem(LAST_WALLET_KEY, clean);
  } catch {
    // ignore storage quota errors
  }
}

export function getLastTransferTarget(fallback = "SeaBank"): string {
  try {
    const val = localStorage.getItem(LAST_DST_WALLET_KEY);
    return val && val.trim() ? val.trim() : fallback;
  } catch {
    return fallback;
  }
}

export function setLastTransferTarget(wallet: string): void {
  const clean = (wallet || "").trim();
  if (!clean) return;
  try {
    localStorage.setItem(LAST_DST_WALLET_KEY, clean);
  } catch {
    // ignore storage quota errors
  }
}

export function confirmIfDirty(
  isDirty: boolean,
  message = "Ada perubahan input yang belum disimpan. Yakin ingin membatalkan?"
): boolean {
  if (!isDirty) return true;
  if (typeof window === "undefined") return true;
  return window.confirm(message);
}

export function useFormDraft<T extends Record<string, any>>(
  storageKey: string,
  defaults: T,
  dirtyKeys?: (keyof T)[]
) {
  const defaultsRef = useRef<T>(defaults);

  const readStored = (): { value: T; found: boolean } => {
    try {
      const raw = localStorage.getItem(storageKey);
      if (!raw) return { value: defaults, found: false };
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === "object") {
        return { value: { ...defaults, ...parsed }, found: true };
      }
    } catch {
      // ignore corrupted draft
    }
    return { value: defaults, found: false };
  };

  const initial = useMemo(() => readStored(), []); // eslint-disable-line react-hooks/exhaustive-deps
  const [draft, setDraft] = useState<T>(initial.value);
  const [hasSavedDraft, setHasSavedDraft] = useState<boolean>(initial.found);

  const isDirty = useMemo(() => {
    const keys = dirtyKeys ?? (Object.keys(defaultsRef.current) as (keyof T)[]);
    return keys.some(
      (k) => String(draft[k] ?? "") !== String(defaultsRef.current[k] ?? "")
    );
  }, [draft, dirtyKeys]);

  useEffect(() => {
    if (!isDirty) {
      if (!hasSavedDraft) return;
      try {
        localStorage.removeItem(storageKey);
      } catch {
        // ignore
      }
      setHasSavedDraft(false);
      return;
    }
    try {
      localStorage.setItem(storageKey, JSON.stringify(draft));
      setHasSavedDraft(true);
    } catch {
      // ignore storage errors
    }
  }, [draft, isDirty, hasSavedDraft, storageKey]);

  useEffect(() => {
    if (!isDirty) return;
    const handler = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", handler);
    return () => window.removeEventListener("beforeunload", handler);
  }, [isDirty]);

  const setField = <K extends keyof T>(key: K, value: T[K]) => {
    setDraft((prev) => ({ ...prev, [key]: value }));
  };

  const patchDraft = (partial: Partial<T>) => {
    setDraft((prev) => ({ ...prev, ...partial }));
  };

  const clearDraft = (nextDefaults?: Partial<T>) => {
    const resetVal: T = { ...defaultsRef.current, ...(nextDefaults || {}) };
    defaultsRef.current = resetVal;
    try {
      localStorage.removeItem(storageKey);
    } catch {
      // ignore
    }
    setHasSavedDraft(false);
    setDraft(resetVal);
  };

  const confirmAndDiscard = (
    onDiscarded?: () => void,
    message = "Ada draf input yang belum disimpan. Yakin ingin membatalkan dan menghapus draf?"
  ): boolean => {
    if (!confirmIfDirty(isDirty, message)) return false;
    clearDraft();
    onDiscarded?.();
    return true;
  };

  return {
    draft,
    setDraft,
    setField,
    patchDraft,
    isDirty,
    hasSavedDraft,
    clearDraft,
    confirmAndDiscard,
  };
}
