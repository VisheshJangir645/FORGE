import { useCallback, useRef, useState } from "react";

export type ToastSeverity = "info" | "success" | "warning" | "error";

export interface ToastAction {
  label: string;
  onClick: () => void;
}

export interface ToastItem {
  id: string;
  key?: string;
  severity: ToastSeverity;
  message: string;
  action?: ToastAction;
}

export function useToast() {
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const timersRef = useRef<Map<string, number>>(new Map());

  const dismissToast = useCallback((id: string) => {
    const timer = timersRef.current.get(id);
    if (timer !== undefined) {
      window.clearTimeout(timer);
      timersRef.current.delete(id);
    }
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const pushToast = useCallback(
    (
      message: string,
      options?: {
        severity?: ToastSeverity;
        key?: string;
        durationMs?: number;
        action?: ToastAction;
      },
    ) => {
      const severity = options?.severity ?? "info";
      const key = options?.key;
      const durationMs = options?.durationMs ?? (severity === "error" ? 7000 : 4500);
      const id = key
        ? `toast-${key}`
        : `toast-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;

      const existingTimer = timersRef.current.get(id);
      if (existingTimer !== undefined) {
        window.clearTimeout(existingTimer);
        timersRef.current.delete(id);
      }

      setToasts((prev) => {
        const filtered = key ? prev.filter((t) => t.key !== key) : prev;
        return [...filtered.slice(-3), { id, key, severity, message, action: options?.action }];
      });

      if (durationMs > 0 && typeof window !== "undefined") {
        const timer = window.setTimeout(() => {
          timersRef.current.delete(id);
          setToasts((prev) => prev.filter((t) => t.id !== id));
        }, durationMs);
        timersRef.current.set(id, timer);
      }
    },
    [],
  );

  return { toasts, pushToast, dismissToast };
}
