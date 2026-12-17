"use client";

import { useEffect, useRef, useState } from "react";
import { usePathname } from "next/navigation";
import { cx } from "../ui";
import { FOCUS_RING } from "../button-styles";
import { BottomBar } from "./bottom-bar";

const NAV_ID = "site-nav";

/**
 * Desktop: the sidebar is always visible. Below `md`: a top bar with a Menu button (and `phoneActions`, e.g. Undo);
 * the sidebar opens as a drawer.
 * The drawer counts as "open" only for the page it was opened on, so navigating closes it.
 */
export function SidebarShell({ children, phoneActions }: { children: React.ReactNode; phoneActions?: React.ReactNode }) {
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
      <div className="sticky top-0 z-30 flex items-center justify-between gap-3 bg-rail px-4 py-2 text-white md:hidden">
        <span className="figure text-xl font-bold tracking-tight">Finance</span>
        <div className="flex min-w-0 items-center gap-2">
          {phoneActions}
          <button
            ref={menuRef}
            type="button"
            aria-expanded={open}
            aria-controls={NAV_ID}
            onClick={() => setOpenPath(path)}
            className={cx(
              "shrink-0 rounded-lg border border-white/30 px-3 py-1.5 pointer-coarse:min-h-11 text-sm font-medium hover:bg-rail-hover",
              FOCUS_RING,
              "focus-visible:outline-white",
            )}
          >
            Menu
          </button>
        </div>
      </div>
      {open && <div aria-hidden className="fixed inset-0 z-40 bg-slate-900/40 md:hidden" onClick={close} />}
      <aside
        id={NAV_ID}
        aria-label="Site navigation"
        className={cx(
          "w-60 shrink-0 flex-col gap-6 bg-rail p-4 text-white",
          open
            ? "fixed inset-y-0 left-0 z-50 flex w-72 max-w-[85%] overflow-y-auto shadow-xl md:static md:w-60 md:max-w-none md:shadow-none"
            : "hidden md:flex",
        )}
      >
        <div className="flex items-center justify-between">
          <div className="figure px-2 text-2xl font-bold tracking-tight">Finance</div>
          <button
            ref={closeRef}
            type="button"
            onClick={close}
            className={cx(
              "rounded-lg border border-white/30 px-3 py-1 text-sm font-medium hover:bg-rail-hover pointer-coarse:min-h-11 md:hidden",
              FOCUS_RING,
            "focus-visible:outline-white",
            )}
          >
            Close
          </button>
        </div>
        {children}
      </aside>
      <BottomBar path={path} menuOpen={open} onMore={() => setOpenPath(path)} />
    </>
  );
}
