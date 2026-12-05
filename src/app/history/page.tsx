import { Suspense } from "react";
import { listBatches } from "@/db/history";
import { listRestorePoints } from "@/profiles";
import { requireProfile } from "@/server/profile-context";
import { createRestorePointAction, deleteRestorePointAction, restoreRestorePointAction } from "@/app/actions/history";
import { Button, Card, Empty, Input, PageHeader } from "@/components/ui";
import { RevertButton } from "./revert-button";

export default function HistoryPage({ searchParams }: { searchParams: Promise<{ blocked?: string }> }) {
  return (
    <>
      <PageHeader
        title="History & restore"
        subtitle="Undo any change, or roll the whole profile back to a restore point. Undoing is itself recorded, so you can redo it."
      />
      <Suspense fallback={<p className="text-sm text-slate-500">Loading…</p>}>
        <HistoryContent searchParams={searchParams} />
      </Suspense>
    </>
  );
}

const when = (iso: string) => new Date(iso).toLocaleString();
const kb = (n: number) => `${Math.max(1, Math.round(n / 1024))} KB`;

async function HistoryContent({ searchParams }: { searchParams: Promise<{ blocked?: string }> }) {
  const { profile, db } = await requireProfile();
  const [batches, points] = [await listBatches(db, { limit: 100 }), listRestorePoints(profile.id)];
  const blockedId = Number((await searchParams).blocked) || null;
  const blocked = blockedId ? batches.find((b) => b.id === blockedId) : undefined;

  return (
    <div className="grid gap-6 lg:grid-cols-[1fr_22rem]">
      {blocked && !blocked.revertedByBatchId && (
        <p role="alert" className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-sm lg:col-span-2 dark:bg-amber-950">
          Couldn&apos;t {blocked.revertOfBatchId ? "redo" : "undo"} “{blocked.label}”: some of its records were changed again later. Use its button below to see
          what&apos;s in the way and undo it anyway, or leave it.
        </p>
      )}
      <Card title="Changes">
        {batches.length === 0 ? (
          <Empty>No changes yet. Everything you add or edit will show up here.</Empty>
        ) : (
          <ul className="divide-y divide-slate-200 dark:divide-slate-800">
            {batches.map((b) => (
              <li key={b.id} className="flex items-start gap-3 py-3">
                <div className="min-w-0 flex-1">
                  <p className={b.revertedByBatchId ? "text-slate-400 line-through" : "font-medium"}>{b.label}</p>
                  <p className="text-xs text-slate-500">
                    {when(b.createdAt)} · {b.changeCount} change{b.changeCount === 1 ? "" : "s"} · {b.tables.join(", ").replace(/_/g, " ")}
                  </p>
                </div>
                {!b.revertedByBatchId && <RevertButton batchId={b.id} label={b.revertOfBatchId ? "Redo" : "Undo"} />}
              </li>
            ))}
          </ul>
        )}
      </Card>

      <Card title="Restore points">
        <form action={createRestorePointAction} className="mb-4 flex gap-2">
          <Input name="label" placeholder="Label, e.g. before big update" className="min-w-0 flex-1" />
          <Button>Save</Button>
        </form>
        {points.length === 0 ? (
          <Empty>None yet. The app also makes them automatically before updates and restores.</Empty>
        ) : (
          <ul className="grid gap-3">
            {points.map((p) => (
              <li key={p.id} className="rounded-lg border border-slate-200 p-3 text-sm dark:border-slate-800">
                <p className="font-medium capitalize">{p.label}</p>
                <p className="text-xs text-slate-500">
                  {when(p.createdAt)} · {p.kind} · {kb(p.sizeBytes)}
                </p>
                <div className="mt-2 flex gap-2">
                  <form action={restoreRestorePointAction}>
                    <input type="hidden" name="id" value={p.id} />
                    <Button variant="secondary" title="Replaces current data; a restore point of the current state is saved first">
                      Restore
                    </Button>
                  </form>
                  <form action={deleteRestorePointAction}>
                    <input type="hidden" name="id" value={p.id} />
                    <Button variant="ghost">Delete</Button>
                  </form>
                </div>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}
