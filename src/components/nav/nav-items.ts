/** The app's sections, shared by the sidebar (the phone's "More" menu) and the phone's bottom bar. */
export interface NavItem {
  href: string;
  label: string;
  /** Other pages that belong to this one (e.g. Import under Spending): they highlight it too. */
  match?: string[];
  /** On a phone, listed at the very top of the menu instead of in its group. */
  phoneTop?: boolean;
}
export interface NavGroup {
  /** Heading for the group; the first group has none and uses bigger links. */
  title?: string;
  items: NavItem[];
}

export const NAV_GROUPS: NavGroup[] = [
  {
    items: [
      { href: "/", label: "Dashboard" },
      { href: "/balances", label: "Accounts" },
      // Import and Currency live inside Spending now, so they light it up.
      { href: "/expenses", label: "Spending", match: ["/import", "/currency"] },
      { href: "/bills", label: "Bills" },
    ],
  },
  {
    title: "Details",
    items: [
      { href: "/cards", label: "Cards & rewards", phoneTop: true },
      { href: "/debt", label: "Debt payoff" },
      { href: "/retirement", label: "Retirement" },
    ],
  },
  {
    title: "Settings",
    items: [
      { href: "/setup", label: "Setup" },
      { href: "/bank-sync", label: "Bank sync" },
      { href: "/plan-settings", label: "Plan settings" },
      { href: "/history", label: "History & saved copies" },
      { href: "/profiles", label: "Profiles" },
    ],
  },
];

/** The section a page belongs to: the most specific match wins, and "/" matches only exactly. */
export function activeHref(path: string, groups: NavGroup[] = NAV_GROUPS): string | undefined {
  return groups
    .flatMap((g) => g.items)
    .filter((n) => (n.href === "/" ? path === "/" : [n.href, ...(n.match ?? [])].some((h) => path === h || path.startsWith(`${h}/`))))
    .sort((a, b) => b.href.length - a.href.length)[0]?.href;
}
