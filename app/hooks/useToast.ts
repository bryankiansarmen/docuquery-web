import { useCallback, useEffect, useRef, useState } from "react";
import type { Toasts, ToastType } from "../components/Toast";

export const TOAST_MS = 4000;

/** One message of each type at a time, which goes away by itself. */
export function useToast() {
  const [toasts, setToasts] = useState<Toasts>({});
  const timersRef = useRef<Partial<Record<ToastType, number>>>({});
  const lastIdRef = useRef(0);

  useEffect(() => () => Object.values(timersRef.current).forEach((timer) => window.clearTimeout(timer)), []);

  const showToast = useCallback((text: string, type: ToastType = "error") => {
    const id = ++lastIdRef.current;
    setToasts((prev) => ({ ...prev, [type]: { id, text } }));
    window.clearTimeout(timersRef.current[type]);
    timersRef.current[type] = window.setTimeout(() => setToasts((prev) => ({ ...prev, [type]: undefined })), TOAST_MS);
  }, []);

  return { toasts, showToast };
}
