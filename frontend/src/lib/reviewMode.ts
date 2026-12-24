import { useEffect, useState } from "react";

const REVIEW_MODE_KEY = "lokafin_review_mode";
const REVIEW_EVENT = "lokafin-review-mode-updated";

export function readReviewMode(): boolean {
  try {
    return localStorage.getItem(REVIEW_MODE_KEY) === "true";
  } catch {
    return false;
  }
}

export function setReviewModeStored(enabled: boolean): void {
  try {
    localStorage.setItem(REVIEW_MODE_KEY, enabled ? "true" : "false");
  } catch {
    // ignore storage errors
  }
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent(REVIEW_EVENT));
  }
}

export function useReviewMode(): [boolean, (next: boolean) => void] {
  const [enabled, setEnabled] = useState<boolean>(readReviewMode);

  useEffect(() => {
    const handler = () => setEnabled(readReviewMode());
    window.addEventListener(REVIEW_EVENT, handler);
    return () => window.removeEventListener(REVIEW_EVENT, handler);
  }, []);

  const update = (next: boolean) => {
    setEnabled(next);
    setReviewModeStored(next);
  };

  return [enabled, update];
}
