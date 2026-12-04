import Link from "next/link";
import { listProfiles } from "@/profiles";
import { latestUndoable } from "@/db/history";
import { getActiveProfile } from "@/server/profile-context";
import { openProfileDb } from "@/profiles";
import { switchProfileAction } from "@/app/actions/profiles";
import { undoLatestAction } from "@/app/actions/history";
import { Dot } from "./ui";

const NAV = [
  { href: "/", label: "Dashboard" },
  { href: "/balances", label: "Update balances" },
  { href: "/expenses", label: "Expenses" },
  { href: "/cards", label: "Cards & rewards" },
  { href: "/debt", label: "Debt payoff" },
  { href: "/retirement", label: "Retirement" },
  { href: "/import", label: "Import transactions" },
  { href: "/cards/lookup", label: "Card lookup" },
  { href: "/currency", label: "Currency converter" },
  { href: "/setup", label: "Setup" },
  { href: "/history", label: "History & restore" },
  { href: "/profiles", label: "Profiles" },
];

export async function Sidebar() {
  const active = await getActiveProfile();
  const profiles = listProfiles();
  const undoable = active ? await latestUndoable((await openProfileDb(active.id)).db) : undefined;

  return (
    <aside className="flex w-60 shrink-0 flex-col gap-6 border-r border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-950">
      <div className="text-lg font-semibold tracking-tight">Finance</div>

      <div>
        <div className="mb-1 text-xs font-medium uppercase text-slate-500">Profile</div>
        {active ? (
          <details className="group">
            <summary className="flex cursor-pointer list-none items-center gap-2 rounded-lg px-2 py-1.5 hover:bg-slate-100 dark:hover:bg-slate-800">
              <Dot color={active.color} />
              <span className="truncate font-medium">{active.name}</span>
              <span className="ml-auto text-xs text-slate-400">switch</span>
            </summary>
            <div className="mt-1 flex flex-col">
              {profiles
                .filter((p) => p.id !== active.id)
                .map((p) => (
                  <form key={p.id} action={switchProfileAction}>
                    <input type="hidden" name="id" value={p.id} />
                    <button className="flex w-full items-center gap-2 rounded-lg px-2 py-1 text-left text-sm hover:bg-slate-100 dark:hover:bg-slate-800">
                      <Dot color={p.color} /> {p.name}
                    </button>
                  </form>
                ))}
              <Link href="/profiles" className="rounded-lg px-2 py-1 text-sm text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800">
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

      <nav className="flex flex-col gap-0.5">
        {NAV.map((n) => (
          <Link key={n.href} href={n.href} className="rounded-lg px-2 py-1.5 text-sm hover:bg-slate-100 dark:hover:bg-slate-800">
            {n.label}
          </Link>
        ))}
      </nav>

      {undoable && (
        <form action={undoLatestAction} className="mt-auto">
          <button
            title={undoable.label}
            className="w-full truncate rounded-lg border border-slate-300 px-2 py-1.5 text-left text-sm hover:bg-slate-50 dark:border-slate-700 dark:hover:bg-slate-900"
          >
            {undoable.revertOfBatchId ? "↷ Redo" : "↶ Undo"}{" "}
            <span className="text-slate-500">{undoable.label.replace(/^(Undo|Redo): /, "")}</span>
          </button>
        </form>
      )}
    </aside>
  );
}

export function SidebarSkeleton() {
  return <aside className="w-60 shrink-0 border-r border-slate-200 dark:border-slate-800" />;
}
