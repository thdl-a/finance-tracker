import path from "node:path";
import { Suspense } from "react";
import { backupSettings, readBackupStatus } from "@/backup/backup";
import { listBatches } from "@/db/history";
import { listRestorePoints } from "@/profiles";
import { requireProfile } from "@/server/profile-context";
import { createRestorePointAction, deleteRestorePointAction, restoreRestorePointAction } from "@/app/actions/history";
import { ConfirmButton } from "@/components/confirm-button";
import { Button, Card, Empty, Input, PageHeader } from "@/components/ui";
import { ChangeRow, type HistoryEntry } from "./change-row";
import { balanceHints } from "./details";
import { PageSkeleton } from "@/components/page-skeleton";
import { formatDateTime } from "@/core/dates";

export default function HistoryPage({ searchParams }: { searchParams: Promise<{ blocked?: string }> }) {
  return (
    <>
      <PageHeader
        title="History & saved copies"
        subtitle="Open a change to see what it did, or undo it. You can also go back to a saved copy of all your data (a restore point). Make a saved copy before big changes."
      />
      <Suspense fallback={<PageSkeleton />}>
        <HistoryContent searchParams={searchParams} />
      </Suspense>
    </>
  );
}

/** Entries by the day they were made, newest first. */
function byDay(entries: (HistoryEntry & { day: string })[]) {
  const days = new Map<string, HistoryEntry[]>();
  for (const { day, ...e } of entries) days.set(day, [...(days.get(day) ?? []), e]);
  return [...days];
}

const when = (iso: string) => formatDateTime(iso);
const kb = (n: number) => `${Math.max(1, Math.round(n / 1024))} KB`;

async function HistoryContent({ searchParams }: { searchParams: Promise<{ blocked?: string }> }) {
  const { profile, db } = await requireProfile();
  const [batches, points] = [await listBatches(db, { limit: 100 }), listRestorePoints(profile.id)];
  const onlyBalances = batches.filter((b) => b.tables.length === 1 && b.tables[0] === "balance_snapshots");
  const hints = await balanceHints(db, onlyBalances.map((b) => b.id));
  const days = byDay(
    batches.map((b) => {
      const [day, time] = when(b.createdAt).split(" · ");
      return { id: b.id, label: b.label, day, time, count: b.changeCount, hint: hints.get(b.id) ?? null, undone: b.revertedByBatchId != null };
    }),
  );
  const blockedId = Number((await searchParams).blocked) || null;
  const blocked = blockedId ? batches.find((b) => b.id === blockedId) : undefined;

  return (
    <div className="grid gap-6 lg:grid-cols-[1fr_22rem]">
      {blocked && !blocked.revertedByBatchId && (
        <p role="alert" className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-sm lg:col-span-2 dark:bg-amber-950">
          Couldn&apos;t {blocked.revertOfBatchId ? "redo" : "undo"} “{blocked.label}”: you changed some of it again later, so it can&apos;t be done on its own. Use its button below to see your options, or leave it as it is.
        </p>
      )}
      <Card title="Changes">
        {batches.length === 0 ? (
          <Empty>No changes yet. Everything you add or edit will show up here.</Empty>
        ) : (
          <div className="grid gap-5">
            {days.map(([day, entries]) => (
              <div key={day}>
                <h3 className="border-b border-slate-200 pb-1.5 text-sm font-semibold text-slate-700 dark:border-slate-800 dark:text-slate-300">
                  {day}
                  <span className="font-normal text-slate-600 dark:text-slate-400">
                    {" "}
                    · {entries.length} change{entries.length === 1 ? "" : "s"}
                  </span>
                </h3>
                <ul className="divide-y divide-slate-100 dark:divide-slate-800">
                  {entries.map((e) => (
                    <ChangeRow key={e.id} entry={e} />
                  ))}
                </ul>
              </div>
            ))}
          </div>
        )}
      </Card>

      <div className="grid content-start gap-6">
        <Card title="Saved copies">
          <form action={createRestorePointAction} className="mb-4 flex gap-2">
            <Input name="label" placeholder="Name it, e.g. before big update" aria-label="Name for saved copy" className="min-w-0 flex-1" />
            <Button>Save</Button>
          </form>
          {points.length === 0 ? (
            <Empty>None yet. We also save a copy automatically before big changes.</Empty>
          ) : (
            <ul className="grid gap-3">
              {points.map((p) => (
                <li key={p.id} className="rounded-lg border border-slate-200 p-3 text-sm dark:border-slate-800">
                  <p className="font-medium capitalize">{p.label}</p>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    {when(p.createdAt)} · {p.kind === "auto" ? "Made automatically" : "You saved this"} · {kb(p.sizeBytes)}
                  </p>
                  <div className="mt-2 flex gap-2">
                    <form action={restoreRestorePointAction}>
                      <input type="hidden" name="id" value={p.id} />
                      <ConfirmButton
                        variant="secondary"
                        title="Replaces your current data. We save a copy of it first, so you can come back."
                        confirm={`Go back to "${p.label}" from ${when(p.createdAt)}?\n\nThis replaces all your current data with that saved copy. We save a copy of your current data first, so you can switch back.`}
                      >
                        Restore
                      </ConfirmButton>
                    </form>
                    <form action={deleteRestorePointAction}>
                      <input type="hidden" name="id" value={p.id} />
                      <ConfirmButton variant="danger-ghost" confirm={`Delete the saved copy "${p.label}"? This can't be undone.`}>
                        Delete
                      </ConfirmButton>
                    </form>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </Card>
        <NightlyBackup />
      </div>
    </div>
  );
}

const STALE_MS = 2 * 24 * 60 * 60 * 1000;
const olderThan = (iso: string, ms: number) => Date.now() - Date.parse(iso) > ms; // request time: io() came first

/** The server's nightly encrypted backup (BACKUP_DIR, BACKUP_PASSPHRASE): set up?, last success, last failure. */
function NightlyBackup() {
  const settings = backupSettings();
  const status = readBackupStatus();
  const failed = Boolean(status.lastError && status.lastErrorAt && (!status.lastSuccessAt || status.lastErrorAt >= status.lastSuccessAt));
  const stale = Boolean(status.lastSuccessAt && olderThan(status.lastSuccessAt, STALE_MS));
  return (
    <Card title="Nightly backup">
      <div className="grid gap-1 text-sm">
        {settings.state === "off" ? (
          <p className="text-slate-600 dark:text-slate-400">
            Not set up yet: set BACKUP_DIR and BACKUP_PASSPHRASE in the server&apos;s settings file to save an encrypted copy of every profile each night.
          </p>
        ) : settings.state === "invalid" ? (
          <p className="text-amber-800 dark:text-amber-300">Not running: {settings.problem}</p>
        ) : status.lastSuccessAt ? (
          <>
            <p className={stale ? "text-amber-800 dark:text-amber-300" : undefined}>
              Last backup {when(status.lastSuccessAt)}
              {stale && " (over 2 days ago)"}
            </p>
            {status.lastFile && <p className="break-all text-xs text-slate-500 dark:text-slate-400">{path.basename(status.lastFile)}</p>}
          </>
        ) : (
          <p className="text-slate-600 dark:text-slate-400">Set up. The first backup runs after {String(settings.config.hour).padStart(2, "0")}:00.</p>
        )}
        {settings.state !== "off" && failed && (
          <p role="alert" className="text-rose-700 dark:text-rose-300">
            Last try failed {when(status.lastErrorAt!)}: {status.lastError}
          </p>
        )}
      </div>
    </Card>
  );
}
