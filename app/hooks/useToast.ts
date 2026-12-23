import { useCallback, useEffect, useRef, useState } from "react";
import type { ToastMessage } from "../components/Toast";

const TOAST_MS = 4000;

/** One message at a time, which goes away by itself. */
export function useToast() {
  const [toast, setToast] = useState<ToastMessage | null>(null);
  const timerRef = useRef<number | undefined>(undefined);

  useEffect(() => () => window.clearTimeout(timerRef.current), []);

  const showToast = useCallback((text: string, type: ToastMessage["type"] = "error") => {
    setToast({ type, text });
    window.clearTimeout(timerRef.current);
    timerRef.current = window.setTimeout(() => setToast(null), TOAST_MS);
  }, []);

  return { toast, showToast };
}
