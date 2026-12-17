import Link from "next/link";
import { connection } from "next/server";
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
      // Import and Currency live inside Spending now, so they light it up.
      { href: "/expenses", label: "Spending", match: ["/import", "/currency"] },
      { href: "/bills", label: "Bills" },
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

export async function Sidebar() {
  // Signed out (the sign-in page): show the rail only, no profiles or navigation.
  if (!(await hasSession())) return <SidebarSkeleton />;
  const active = await getActiveProfile();
  const profiles = listProfiles();
  const targets = active ? await undoRedoTargets((await openProfileDb(active.id)).db) : {};
  // The Undo button depends on the time now, so this part renders per request.
  await connection();
  // Only a recent change gets a one-click button here; older ones are undone from History, where you can see them.
  // After a bank sync, the change under it is undone from History, where you can see what the sync added.
  const undo = recent(targets.undo?.createdAt) && !targets.syncAfterUndo ? targets.undo : undefined;
  const redo = recent(targets.redo?.createdAt) ? targets.redo : undefined;
  const olderUndo = !undo && !!targets.undo;

  return (
    <SidebarShell
      phoneActions={
        undo && (
          <form action={undoLatestAction}>
            <button title={`Undo ${undo.title}`} aria-label={`Undo ${undo.title}`} className={PHONE_UNDO}>
              <span aria-hidden>↶</span> Undo
            </button>
          </form>
        )
      }
    >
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

      {(undo || redo || olderUndo || passcodeIsSet()) && (
        <div className="mt-auto grid gap-2">
          {olderUndo && (
            <Link href="/history" className="rounded-lg px-2 py-1.5 text-sm text-blue-200 underline hover:bg-rail-hover">
              Undo an older change in History
            </Link>
          )}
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

/** A change from the last hour: still fresh enough to undo with one click without looking at it first. */
const RECENT_MS = 60 * 60 * 1000;
function recent(createdAt: string | undefined) {
  return !!createdAt && Date.now() - Date.parse(createdAt) < RECENT_MS;
}

const PHONE_UNDO =
  "rounded-lg border border-white/30 px-3 py-1.5 text-sm font-medium hover:bg-rail-hover pointer-coarse:min-h-11 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white";

const HISTORY_BUTTON =
  "w-full truncate rounded-lg border border-white/25 px-2 py-1.5 text-left text-sm hover:bg-rail-hover";

export function SidebarSkeleton() {
  return <aside className="hidden w-60 shrink-0 bg-rail md:block" />;
}
