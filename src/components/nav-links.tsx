"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { cx } from "./ui";
import { FOCUS_RING } from "./button-styles";

export interface NavItem {
  href: string;
  label: string;
}
export interface NavGroup {
  /** Heading for the group; the first group has none and uses bigger links. */
  title?: string;
  items: NavItem[];
}

/** Sidebar links in groups, with the current page highlighted. */
export function NavLinks({ groups }: { groups: NavGroup[] }) {
  const path = usePathname();
  // The most specific matching link wins (so /cards/lookup doesn't also light up /cards). "/" matches only exactly.
  const active = groups
    .flatMap((g) => g.items)
    .filter((n) => (n.href === "/" ? path === "/" : path === n.href || path.startsWith(`${n.href}/`)))
    .sort((a, b) => b.href.length - a.href.length)[0]?.href;
  return (
    <nav className="flex flex-col gap-5" aria-label="Main">
      {groups.map((g, gi) => (
        <div key={g.title ?? gi}>
          {g.title && <h2 className="mb-1 px-3 text-xs font-semibold uppercase tracking-wide text-slate-600 dark:text-slate-400">{g.title}</h2>}
          <ul className="flex flex-col gap-0.5">
            {g.items.map((n) => (
              <li key={n.href}>
                <Link
                  href={n.href}
                  aria-current={n.href === active ? "page" : undefined}
                  className={cx(
                    "block rounded-lg px-3",
                    g.title ? "py-1.5 text-sm" : "py-2.5 text-base",
                    FOCUS_RING,
                    n.href === active
                      ? "bg-blue-50 font-semibold text-blue-800 dark:bg-blue-950 dark:text-blue-200"
                      : "text-slate-700 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800",
                  )}
                >
                  {n.label}
                </Link>
              </li>
            ))}
          </ul>
        </div>
      ))}
    </nav>
  );
}
