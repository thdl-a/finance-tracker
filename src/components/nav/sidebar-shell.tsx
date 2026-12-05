"use client";

import { useEffect, useRef, useState } from "react";
import { usePathname } from "next/navigation";
import { cx } from "../ui";
import { FOCUS_RING } from "../button-styles";

const NAV_ID = "site-nav";

/**
 * Desktop: the sidebar is always visible. Below `md`: a top bar with a Menu button; the sidebar opens as a drawer.
 * The drawer counts as "open" only for the page it was opened on, so navigating closes it.
 */
export function SidebarShell({ children }: { children: React.ReactNode }) {
  const path = usePathname();
  const [openPath, setOpenPath] = useState<string | null>(null);
  const open = openPath === path;
  const menuRef = useRef<HTMLButtonElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    closeRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setOpenPath(null);
        menuRef.current?.focus();
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open]);

  const close = () => {
    setOpenPath(null);
    menuRef.current?.focus();
  };

  return (
    <>
      <div className="sticky top-0 z-30 flex items-center justify-between border-b border-slate-200 bg-white px-4 py-2 md:hidden dark:border-slate-800 dark:bg-slate-950">
        <span className="text-lg font-semibold tracking-tight">Finance</span>
        <button
          ref={menuRef}
          type="button"
          aria-expanded={open}
          aria-controls={NAV_ID}
          onClick={() => setOpenPath(path)}
          className={cx(
            "rounded-lg border border-slate-300 px-3 py-1.5 text-sm font-medium hover:bg-slate-50 dark:border-slate-600 dark:hover:bg-slate-800",
            FOCUS_RING,
          )}
        >
          Menu
        </button>
      </div>
      {open && <div aria-hidden className="fixed inset-0 z-40 bg-slate-900/40 md:hidden" onClick={close} />}
      <aside
        id={NAV_ID}
        aria-label="Site navigation"
        className={cx(
          "w-60 shrink-0 flex-col gap-6 border-r border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-950",
          open
            ? "fixed inset-y-0 left-0 z-50 flex w-72 max-w-[85%] overflow-y-auto shadow-xl md:static md:w-60 md:max-w-none md:shadow-none"
            : "hidden md:flex",
        )}
      >
        <div className="flex items-center justify-between">
          <div className="text-lg font-semibold tracking-tight">Finance</div>
          <button
            ref={closeRef}
            type="button"
            onClick={close}
            className={cx(
              "rounded-lg border border-slate-300 px-3 py-1 text-sm font-medium hover:bg-slate-50 md:hidden dark:border-slate-600 dark:hover:bg-slate-800",
              FOCUS_RING,
            )}
          >
            Close
          </button>
        </div>
        {children}
      </aside>
    </>
  );
}
