"use client";

import Link from "next/link";
import { cx } from "../ui";
import { FOCUS_RING } from "../button-styles";
import { activeHref } from "./nav-items";

const ITEMS = [
  { href: "/", label: "Home", icon: "M3 11 12 4l9 7M5 10v10h5v-6h4v6h5V10" },
  { href: "/balances", label: "Accounts", icon: "M12 3 3 8l9 5 9-5-9-5Zm-9 9 9 5 9-5M3 16l9 5 9-5" },
  { href: "/bills", label: "Bills", icon: "M6 3h12v18l-3-2-3 2-3-2-3 2V3Zm3 5h6M9 12h6" },
  { href: "/expenses", label: "Spending", icon: "M11 4a8 8 0 1 0 9 9h-9V4Zm4-1v6h6a6 6 0 0 0-6-6Z" },
];

/** Phone only: the four most-used sections, and "More" for the rest (opens the menu). */
export function BottomBar({ path, menuOpen, onMore }: { path: string; menuOpen: boolean; onMore: () => void }) {
  const item = "flex min-h-14 flex-col items-center justify-center gap-0.5 text-xs font-medium";
  const tone = (on: boolean) => (on ? "text-white" : "text-white/75");
  const active = activeHref(path);
  // On a page that's only in the menu (Cards, Setup…), "More" is the one lit up.
  const inMore = active != null && !ITEMS.some((n) => n.href === active);
  return (
    <nav aria-label="Shortcuts" className="fixed inset-x-0 bottom-0 z-30 grid grid-cols-5 bg-rail pb-[env(safe-area-inset-bottom)] text-white md:hidden">
      {ITEMS.map((n) => {
        const current = n.href === active;
        return (
          <Link key={n.href} href={n.href} aria-current={current ? "page" : undefined} className={cx(item, FOCUS_RING, "focus-visible:outline-white", tone(current))}>
            <Icon d={n.icon} active={current} />
            {n.label}
          </Link>
        );
      })}
      <button type="button" aria-expanded={menuOpen} aria-current={inMore || undefined} onClick={onMore} className={cx(item, FOCUS_RING, "focus-visible:outline-white", tone(inMore))}>
        <Icon d="M5 12h.01M12 12h.01M19 12h.01" active={inMore} />
        More
      </button>
    </nav>
  );
}

function Icon({ d, active }: { d: string; active?: boolean }) {
  return (
    <span className={cx("rounded-full px-3 py-0.5", active && "bg-white/20")}>
      <svg aria-hidden viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <path d={d} />
      </svg>
    </span>
  );
}
