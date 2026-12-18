import Link from "next/link";
import { connection } from "next/server";
import { listProfiles, needsPin } from "@/profiles";
import { IDLE_SECONDS } from "@/auth/pin";
import { undoRedoTargets } from "@/db/history";
import { getActiveProfile, isUnlocked } from "@/server/profile-context";
import { hasSession, passcodeIsSet } from "@/server/auth";
import { signOutAction } from "@/app/sign-in/actions";
import { openProfileDb } from "@/profiles";
import { IdleLock } from "./idle-lock";
import { LockButton, SwitchProfileButton } from "./profile-buttons";
import { redoLatestAction, undoLatestAction } from "@/app/actions/history";
import { Dot } from "./ui";
import { NavLinks } from "./nav-links";
import { NAV_GROUPS } from "./nav/nav-items";
import { SidebarShell } from "./nav/sidebar-shell";

export async function Sidebar() {
  // Signed out (the sign-in page): show the rail only, no profiles or navigation.
  if (!(await hasSession())) return <SidebarSkeleton />;
  const active = await getActiveProfile();
  const profiles = listProfiles();
  // A locked profile shows only its name: nothing from its data (Undo would name a change).
  const unlocked = active ? await isUnlocked(active) : false;
  const lockable = !!active && unlocked && needsPin(active);
  const targets = active && unlocked ? await undoRedoTargets((await openProfileDb(active.id)).db) : {};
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
          <form action={undoLatestAction} className="min-w-0">
            <button title={`Undo ${undo.title}`} aria-label={`Undo ${undo.title}`} className={PHONE_UNDO}>
              <HistoryIcon />
              <span className="min-w-0 text-left leading-tight">
                <span className="block text-sm font-medium">Undo</span>
                <span className="block truncate text-xs text-blue-200">{undo.title}</span>
              </span>
            </button>
          </form>
        )
      }
    >
      {lockable && <IdleLock seconds={IDLE_SECONDS} />}
      <div>
        {active ? (
          <details className="group">
            <summary className="flex cursor-pointer list-none items-center gap-2 rounded-lg border border-white/15 px-2 py-1.5 hover:bg-rail-hover pointer-coarse:min-h-11">
              <span className="flex shrink-0">
                <Dot color={active.color} />
              </span>
              <span className="min-w-0 font-medium leading-snug [overflow-wrap:anywhere]">{active.name}</span>
              <span className="ml-auto shrink-0 text-xs text-blue-200">switch</span>
            </summary>
            <div className="mt-1 flex flex-col">
              {profiles
                .filter((p) => p.id !== active.id)
                .map((p) => (
                  <SwitchProfileButton key={p.id} id={p.id} className="flex w-full items-center gap-2 rounded-lg px-2 py-1 text-left text-sm hover:bg-rail-hover pointer-coarse:min-h-11">
                    <Dot color={p.color} /> {p.name}
                  </SwitchProfileButton>
                ))}
              <Link href="/profiles" className="flex items-center rounded-lg px-2 py-1 text-sm text-blue-200 hover:bg-rail-hover pointer-coarse:min-h-11">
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

      {(undo || redo || olderUndo || lockable || passcodeIsSet()) && (
        <div className="mt-auto grid grid-cols-1 gap-2">
          {olderUndo && (
            <Link href="/history" className="flex items-center rounded-lg px-2 py-1.5 text-sm text-blue-200 underline hover:bg-rail-hover pointer-coarse:min-h-11">
              Undo an older change in History
            </Link>
          )}
          {undo && (
            <form action={undoLatestAction}>
              <button title={undo.title} className={HISTORY_BUTTON}>
                <HistoryIcon />
                <span className="truncate">
                  Undo <span className="text-blue-200">{undo.title}</span>
                </span>
              </button>
            </form>
          )}
          {redo && (
            <form action={redoLatestAction}>
              <button title={redo.title} className={HISTORY_BUTTON}>
                <HistoryIcon redo />
                <span className="truncate">
                  Redo <span className="text-blue-200">{redo.title}</span>
                </span>
              </button>
            </form>
          )}
          {lockable && (
            <LockButton title="Lock this profile: its PIN is needed to open it again" className="w-full rounded-lg px-2 py-1.5 text-left text-sm text-blue-200 hover:bg-rail-hover pointer-coarse:min-h-11">
              Lock {active.name}
            </LockButton>
          )}
          {passcodeIsSet() && (
            <form action={signOutAction}>
              <button className="w-full rounded-lg px-2 py-1.5 text-left text-sm text-blue-200 hover:bg-rail-hover pointer-coarse:min-h-11">Sign out</button>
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

/** A curved arrow: back for Undo, forward for Redo. */
function HistoryIcon({ redo }: { redo?: boolean }) {
  return (
    <svg aria-hidden viewBox="0 0 24 24" className={redo ? "h-4 w-4 shrink-0 -scale-x-100" : "h-4 w-4 shrink-0"} fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M9 14 4 9l5-5M4 9h10a6 6 0 0 1 0 12h-3" />
    </svg>
  );
}

const PHONE_UNDO =
  "flex w-full max-w-64 items-center gap-2 rounded-lg border border-white/30 px-2.5 py-1 hover:bg-rail-hover pointer-coarse:min-h-11 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white";

const HISTORY_BUTTON =
  "flex w-full items-center gap-2 rounded-lg border border-white/25 px-2 py-1.5 text-left text-sm hover:bg-rail-hover pointer-coarse:min-h-11";

export function SidebarSkeleton() {
  return <aside className="hidden w-60 shrink-0 bg-rail md:block" />;
}
