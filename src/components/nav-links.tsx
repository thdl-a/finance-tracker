"use client";

import { useId } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { cx } from "./ui";
import { FOCUS_RING } from "./button-styles";
import { activeHref, type NavGroup, type NavItem } from "./nav/nav-items";

/** Sidebar links in groups, with the current page highlighted. */
export function NavLinks({ groups }: { groups: NavGroup[] }) {
  const path = usePathname();
  const id = useId();
  const active = activeHref(path, groups);
  const phoneTop = groups.flatMap((g) => g.items).filter((n) => n.phoneTop);
  const link = (n: NavItem, big: boolean) => (
    <Link
      href={n.href}
      aria-current={n.href === active ? "page" : undefined}
      className={cx(
        "flex items-center rounded-lg px-3 pointer-coarse:min-h-11",
        big ? "py-2.5 text-base" : "py-1.5 text-sm",
        FOCUS_RING,
        "focus-visible:outline-white",
        n.href === active ? "bg-white font-semibold text-blue-900" : "text-white/85 hover:bg-rail-hover hover:text-white",
      )}
    >
      {n.label}
    </Link>
  );
  return (
    <nav className="flex flex-col gap-5" aria-label="Main">
      {groups.map((g, gi) => (
        <div key={g.title ?? gi}>
          {/* A label, not a heading: the sidebar comes before the page's own h1. */}
          {g.title && (
            <p id={`${id}-${gi}`} className="figure mb-1 border-t border-white/15 px-3 pt-4 text-sm font-medium text-blue-200">
              {g.title}
            </p>
          )}
          <ul aria-labelledby={g.title ? `${id}-${gi}` : undefined} className="flex flex-col gap-0.5">
            {/* The phone's bottom bar has the everyday pages, so its menu opens with what isn't there. */}
            {gi === 0 &&
              phoneTop.map((n) => (
                <li key={`top-${n.href}`} className="md:hidden">
                  {link(n, true)}
                </li>
              ))}
            {g.items.map((n) => (
              <li key={n.href} className={n.phoneTop ? "max-md:hidden" : undefined}>
                {link(n, !g.title)}
              </li>
            ))}
          </ul>
        </div>
      ))}
    </nav>
  );
}
