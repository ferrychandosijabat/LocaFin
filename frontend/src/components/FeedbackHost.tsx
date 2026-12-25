import React, { useEffect, useRef, useState } from "react";
import { AlertCircle, CheckCircle2, Info, Loader2, X } from "lucide-react";
import {
  FeedbackKind,
  subscribeFeedbackToast,
  subscribeGlobalLoading,
} from "../lib/feedback";

export const FeedbackHost: React.FC = () => {
  const [loading, setLoading] = useState<{ active: boolean; label: string }>({
    active: false,
    label: "Menyimpan data...",
  });
  const [toast, setToast] = useState<{
    id: number;
    kind: FeedbackKind;
    message: string;
  } | null>(null);
  const timerRef = useRef<number | null>(null);

  useEffect(() => {
    const unsubLoad = subscribeGlobalLoading((state) => {
      setLoading(state);
    });
    const unsubToast = subscribeFeedbackToast(({ kind, message }) => {
      if (timerRef.current) {
        window.clearTimeout(timerRef.current);
      }
      const id = Date.now();
      setToast({ id, kind, message });
      timerRef.current = window.setTimeout(
        () => {
          setToast((prev) => (prev?.id === id ? null : prev));
        },
        kind === "error" ? 5000 : 3500
      );
    });
    return () => {
      unsubLoad();
      unsubToast();
      if (timerRef.current) window.clearTimeout(timerRef.current);
    };
  }, []);

  return (
    <>
      {loading.active && (
        <div
          role="status"
          aria-live="polite"
          className="pointer-events-none fixed left-1/2 top-16 z-[80] -translate-x-1/2"
        >
          <div className="inline-flex items-center gap-2 rounded-full border border-teal-300 bg-white/95 px-4 py-2 text-xs font-bold text-teal-800 shadow-lg backdrop-blur">
            <Loader2 className="h-4 w-4 animate-spin text-teal-700" />
            <span>{loading.label}</span>
          </div>
        </div>
      )}

      {toast && (
        <div
          role="alert"
          aria-live="assertive"
          className="fixed left-1/2 top-16 z-[85] w-[calc(100%-2rem)] max-w-md -translate-x-1/2"
        >
          <div
            className={`flex items-center justify-between gap-2.5 rounded-xl border px-3.5 py-2.5 text-xs font-semibold shadow-xl ${
              toast.kind === "success"
                ? "border-emerald-300 bg-emerald-50 text-emerald-900"
                : toast.kind === "error"
                ? "border-red-300 bg-red-50 text-red-900"
                : "border-teal-300 bg-teal-50 text-teal-900"
            }`}
          >
            <div className="flex min-w-0 items-center gap-2">
              {toast.kind === "success" ? (
                <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" />
              ) : toast.kind === "error" ? (
                <AlertCircle className="h-4 w-4 shrink-0 text-red-600" />
              ) : (
                <Info className="h-4 w-4 shrink-0 text-teal-600" />
              )}
              <span className="break-words">{toast.message}</span>
            </div>
            <button
              type="button"
              onClick={() => setToast(null)}
              aria-label="Tutup notifikasi"
              className="shrink-0 rounded p-0.5 opacity-70 hover:opacity-100"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      )}
    </>
  );
};
