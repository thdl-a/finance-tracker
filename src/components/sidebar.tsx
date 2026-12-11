import Link from "next/link";
import { listProfiles } from "@/profiles";
import { undoRedoTargets } from "@/db/history";
import { getActiveProfile } from "@/server/profile-context";
import { hasSession, passcodeIsSet } from "@/server/auth";
import { signOutAction } from "@/app/sign-in/actions";
import { openProfileDb } from "@/profiles";
import { switchProfileAction } from "@/app/actions/profiles";
import { redoLatestAction, undoLatestAction } from "@/app/actions/history";
import { Dot } from "./ui";
import { NavLinks, type NavGroup } from "./nav-links";
import { SidebarShell } from "./nav/sidebar-shell";

const NAV_GROUPS: NavGroup[] = [
  {
    items: [
      { href: "/", label: "Dashboard" },
      { href: "/balances", label: "Update balances" },
      { href: "/expenses", label: "Spending" },
      { href: "/bills", label: "Bills" },
      { href: "/overview", label: "Overview" },
    ],
  },
  {
    title: "Details",
    items: [
      { href: "/cards", label: "Cards & rewards" },
      { href: "/debt", label: "Debt payoff" },
      { href: "/retirement", label: "Retirement" },
    ],
  },
  {
    title: "Settings & tools",
    items: [
      { href: "/setup", label: "Setup" },
      { href: "/plan-settings", label: "Plan settings" },
      { href: "/import", label: "Import spending" },
      { href: "/bank-sync", label: "Bank sync" },
      { href: "/cards/lookup", label: "Card lookup" },
      { href: "/currency", label: "Currency" },
      { href: "/history", label: "History & saved copies" },
      { href: "/profiles", label: "Profiles" },
    ],
  },
];

export async function Sidebar() {
  // Signed out (the sign-in page): show the rail only, no profiles or navigation.
  if (!(await hasSession())) return <SidebarSkeleton />;
  const active = await getActiveProfile();
  const profiles = listProfiles();
  const { undo, redo } = active ? await undoRedoTargets((await openProfileDb(active.id)).db) : {};

  return (
    <SidebarShell>
      <div>
        {active ? (
          <details className="group">
            <summary className="flex cursor-pointer list-none items-center gap-2 rounded-lg border border-white/15 px-2 py-1.5 hover:bg-rail-hover">
              <Dot color={active.color} />
              <span className="truncate font-medium">{active.name}</span>
              <span className="ml-auto text-xs text-blue-200">switch</span>
            </summary>
            <div className="mt-1 flex flex-col">
              {profiles
                .filter((p) => p.id !== active.id)
                .map((p) => (
                  <form key={p.id} action={switchProfileAction}>
                    <input type="hidden" name="id" value={p.id} />
                    <button className="flex w-full items-center gap-2 rounded-lg px-2 py-1 text-left text-sm hover:bg-rail-hover">
                      <Dot color={p.color} /> {p.name}
                    </button>
                  </form>
                ))}
              <Link href="/profiles" className="rounded-lg px-2 py-1 text-sm text-blue-200 hover:bg-rail-hover">
                Manage profiles…
              </Link>
            </div>
          </details>
        ) : (
          <Link href="/profiles?welcome=1" className="text-sm underline">
            Create a profile
          </Link>
        )}
      </div>

      <NavLinks groups={NAV_GROUPS} />

      {(undo || redo || passcodeIsSet()) && (
        <div className="mt-auto grid gap-2">
          {undo && (
            <form action={undoLatestAction}>
              <button title={undo.title} className={HISTORY_BUTTON}>
                ↶ Undo <span className="text-blue-200">{undo.title}</span>
              </button>
            </form>
          )}
          {redo && (
            <form action={redoLatestAction}>
              <button title={redo.title} className={HISTORY_BUTTON}>
                ↷ Redo <span className="text-blue-200">{redo.title}</span>
              </button>
            </form>
          )}
          {passcodeIsSet() && (
            <form action={signOutAction}>
              <button className="w-full rounded-lg px-2 py-1.5 text-left text-sm text-blue-200 hover:bg-rail-hover">Sign out</button>
            </form>
          )}
        </div>
      )}
    </SidebarShell>
  );
}

const HISTORY_BUTTON =
  "w-full truncate rounded-lg border border-white/25 px-2 py-1.5 text-left text-sm hover:bg-rail-hover";

export function SidebarSkeleton() {
  return <aside className="hidden w-60 shrink-0 bg-rail md:block" />;
}
