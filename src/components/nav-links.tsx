"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { cx } from "./ui";
import { FOCUS_RING } from "./button-styles";

/** Sidebar links, with the current page highlighted. */
export function NavLinks({ items }: { items: { href: string; label: string }[] }) {
  const path = usePathname();
  // The most specific matching link wins (so /cards/lookup doesn't also light up /cards).
  const active = items
    .filter((n) => (n.href === "/" ? path === "/" : path === n.href || path.startsWith(`${n.href}/`)))
    .sort((a, b) => b.href.length - a.href.length)[0]?.href;
  return (
    <nav className="flex flex-col gap-0.5" aria-label="Main">
      {items.map((n) => (
        <Link
          key={n.href}
          href={n.href}
          aria-current={n.href === active ? "page" : undefined}
          className={cx(
            "rounded-lg px-3 py-2 text-sm",
            FOCUS_RING,
            n.href === active
              ? "bg-blue-50 font-semibold text-blue-800 dark:bg-blue-950 dark:text-blue-200"
              : "text-slate-700 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800",
          )}
        >
          {n.label}
        </Link>
      ))}
    </nav>
  );
}
