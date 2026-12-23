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
    timersRef.current[type] = window.setTimeout(() => {
      timersRef.current[type] = undefined;
      setToasts((prev) => ({ ...prev, [type]: undefined }));
    }, TOAST_MS);
  }, []);

  /** Show an error that matters less than any other still on screen. */
  const showMinorError = useCallback(
    (text: string) => {
      if (timersRef.current.error === undefined) showToast(text);
    },
    [showToast],
  );

  return { toasts, showToast, showMinorError };
}
