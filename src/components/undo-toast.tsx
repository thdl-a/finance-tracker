"use client";

import Link from "next/link";
import { createContext, useCallback, useContext, useEffect, useRef, useState, useTransition, type ComponentProps, type FormEvent, type ReactNode } from "react";
import { revertAction } from "@/app/actions/history";
import { Button, FormPendingContext } from "./button";

/** What a delete action returns: the history entry to undo and a sentence for the toast, or an error. */
export type DeleteResult = { batchId: number; message: string } | { error: string } | undefined;

type Toast = { batchId?: number; message: string; tone: "info" | "ok" | "error"; historyLink?: boolean };

const ToastContext = createContext<(t: Toast) => void>(() => {});

/** How long the message stays up when the mouse and keyboard are elsewhere. */
const VISIBLE_MS = 15_000;

/**
 * Shows "Deleted X. [Undo]" at the bottom of the screen after a delete. It lives in the root layout
 * so it stays up after the deleted row disappears from the page.
 */
export function UndoToastProvider({ children }: { children: ReactNode }) {
  const [toast, setToast] = useState<Toast | null>(null);
  const [hold, setHold] = useState(false);
  const [undoing, startUndo] = useTransition();

  useEffect(() => {
    if (!toast || hold || undoing) return;
    const t = setTimeout(() => setToast(null), toast.tone === "info" ? VISIBLE_MS : VISIBLE_MS / 3);
    return () => clearTimeout(t);
  }, [toast, hold, undoing]);

  function undo(batchId: number) {
    startUndo(async () => {
      const fd = new FormData();
      fd.set("batchId", String(batchId));
      const res = await revertAction(undefined, fd);
      if (res?.ok) setToast({ message: "Undone. It's back.", tone: "ok" });
      else if (res?.error) setToast({ message: res.error, tone: "error" });
      else setToast({ message: "You changed this again after deleting it, so it can't be undone on its own.", tone: "error", historyLink: true });
    });
  }

  const tones = {
    info: "border-slate-300 bg-white text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100",
    ok: "border-green-300 bg-green-50 text-green-900 dark:border-green-800 dark:bg-green-950 dark:text-green-100",
    error: "border-rose-300 bg-rose-50 text-rose-900 dark:border-rose-800 dark:bg-rose-950 dark:text-rose-100",
  };

  return (
    <ToastContext.Provider value={setToast}>
      {children}
      <div aria-live="polite" role="status" className="pointer-events-none fixed inset-x-0 bottom-[calc(4.5rem+env(safe-area-inset-bottom))] z-50 md:bottom-4 flex justify-center px-4">
        {toast && (
          <div
            className={`pointer-events-auto flex max-w-xl flex-wrap items-center gap-x-3 gap-y-2 rounded-xl border px-4 py-3 text-base shadow-lg ${tones[toast.tone]}`}
            onMouseEnter={() => setHold(true)}
            onMouseLeave={() => setHold(false)}
            onFocus={() => setHold(true)}
            onBlur={() => setHold(false)}
          >
            <span>{toast.message}</span>
            {toast.batchId != null && (
              <Button type="button" variant="secondary" size="sm" disabled={undoing} onClick={() => undo(toast.batchId!)}>
                {undoing ? "Undoing…" : "Undo"}
              </Button>
            )}
            {toast.historyLink && (
              <Link href="/history" className="font-medium underline">
                Open History
              </Link>
            )}
            <button type="button" onClick={() => setToast(null)} aria-label="Dismiss" className="ml-auto rounded px-1 text-lg leading-none opacity-70 hover:opacity-100">
              ×
            </button>
          </div>
        )}
      </div>
    </ToastContext.Provider>
  );
}

/** Show a message (with Undo when it has a history entry) from any client component. */
export function useToast() {
  return useContext(ToastContext);
}

/**
 * A delete (or remove) button with its hidden fields. It asks first when `confirm` is set, runs the
 * action, then shows "Deleted X. [Undo]".
 */
export function DeleteForm({
  action,
  fields,
  confirm,
  children,
  className,
  ...button
}: {
  action: (fd: FormData) => Promise<DeleteResult>;
  fields: Record<string, string | number>;
  confirm?: string;
  children: ReactNode;
  className?: string;
} & Omit<ComponentProps<typeof Button>, "onClick" | "type" | "children">) {
  const show = useContext(ToastContext);
  const [pending, start] = useTransition();
  const busy = useRef(false);

  const onSubmit = useCallback(
    (e: FormEvent<HTMLFormElement>) => {
      e.preventDefault();
      if (busy.current || (confirm && !window.confirm(confirm))) return;
      const fd = new FormData(e.currentTarget);
      busy.current = true;
      start(async () => {
        try {
          const res = await action(fd);
          if (res && "error" in res) show({ message: res.error, tone: "error" });
          else if (res?.batchId) show({ batchId: res.batchId, message: res.message, tone: "info" });
        } catch {
          show({ message: "Something went wrong. Please try again.", tone: "error" });
        } finally {
          busy.current = false;
        }
      });
    },
    [action, confirm, show],
  );

  return (
    <form onSubmit={onSubmit} className={className}>
      {Object.entries(fields).map(([k, v]) => (
        <input key={k} type="hidden" name={k} value={v} />
      ))}
      <FormPendingContext.Provider value={pending}>
        <Button variant="danger-ghost" size="sm" {...button}>
          {children}
        </Button>
      </FormPendingContext.Provider>
    </form>
  );
}
