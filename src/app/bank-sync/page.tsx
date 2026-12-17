import Link from "next/link";
import { Suspense } from "react";
import { requireProfile } from "@/server/profile-context";
import { ActionForm } from "@/components/action-form";
import { ConfirmButton } from "@/components/confirm-button";
import { Button, Card, Disclosure, PageHeader } from "@/components/ui";
import { PageSkeleton } from "@/components/page-skeleton";
import { formatDate } from "@/core/dates";
import { isConnected, lastRuns, linkableAccounts, loadLinks, loadRemote, remoteAccountViews } from "@/simplefin/setup";
import { connectAction, disconnectAction, syncNowAction } from "./actions";
import { LinkForm } from "./link-form";

export default function BankSyncPage({ searchParams }: PageProps<"/bank-sync">) {
  return (
    <>
      <PageHeader title="Bank sync" subtitle="Bring in balances and transactions from your banks once a day, through SimpleFIN Bridge. Optional: you can keep entering balances and importing CSV files instead." />
      <Disclosure summary="How this works" className="mb-6">
        <div className="grid gap-2 text-sm text-slate-600 dark:text-slate-300">
          <p>
            SimpleFIN Bridge (about $15 a year) connects to your banks through its data provider, MX, and gives this app read-only access. Your bank sign-ins go to SimpleFIN, never to this app. The app keeps
            SimpleFIN&apos;s access key in a file next to this profile&apos;s data, outside its history and backups.
          </p>
          <p>
            Each sync is one entry in History, so you can undo it there. Transactions a sync brought in never come back once undone or deleted. A balance you enter yourself after the bank&apos;s is kept.
          </p>
        </div>
      </Disclosure>
      <Suspense fallback={<PageSkeleton cards={2} />}>
        <BankSyncContent searchParams={searchParams} />
      </Suspense>
    </>
  );
}

const count = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
const timeFormat = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

async function BankSyncContent({ searchParams }: { searchParams: PageProps<"/bank-sync">["searchParams"] }) {
  const params = await searchParams;
  const { profile, db } = await requireProfile();

  if (!isConnected(profile.id)) {
    return (
      <Card title="Connect SimpleFIN Bridge">
        <ol className="mb-4 list-decimal space-y-1 pl-5 text-sm text-slate-700 dark:text-slate-300">
          <li>
            Sign up at <span className="font-medium">bridge.simplefin.org</span> and connect your banks there.
          </li>
          <li>Under Apps, create a new connection and copy its setup token.</li>
          <li>Paste it below. A setup token works once; if it fails, create a new one.</li>
        </ol>
        <ActionForm action={connectAction} className="grid gap-3">
          <label className="flex flex-col gap-1 text-sm">
            <span className="font-medium text-slate-800 dark:text-slate-200">Setup token</span>
            <textarea
              name="token"
              rows={3}
              required
              autoComplete="off"
              spellCheck={false}
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-sm text-slate-900 dark:border-slate-600 dark:bg-slate-900 dark:text-slate-100"
            />
          </label>
          <div>
            <Button type="submit">Connect</Button>
          </div>
        </ActionForm>
      </Card>
    );
  }

  const [links, runs, options] = await Promise.all([loadLinks(db), lastRuns(db, 1), linkableAccounts(db)]);
  const editing = links.length === 0 || params.edit === "1";
  const last = runs[0];
  const autoSync = process.env.SIMPLEFIN_AUTO_SYNC === "on";

  return (
    <div className="grid gap-6">
      {links.length > 0 && (
        <Card title="Sync">
          <div className="grid gap-2 text-sm text-slate-700 dark:text-slate-300">
            <p>
              {last
                ? `Last ${last.trigger === "preview" ? "checked" : "synced"} ${timeFormat.format(new Date(last.startedAt))}: ${last.ok ? (last.trigger === "preview" ? "account list loaded" : `${count(last.transactionsAdded, "transaction")} and ${count(last.balancesAdded, "balance")}`) : "failed"}.`
                : "Not synced yet."}{" "}
              {autoSync ? "Syncs by itself every morning at about 7:00." : "Daily sync is off on this computer (it runs on the home server)."}
            </p>
            {last?.messages?.length ? (
              <ul className="list-disc pl-5 text-amber-800 dark:text-amber-300">
                {last.messages.map((m) => (
                  <li key={m}>{m}</li>
                ))}
              </ul>
            ) : null}
            <ActionForm action={syncNowAction}>
              <Button type="submit">Sync now</Button>
            </ActionForm>
          </div>
        </Card>
      )}

      <Card
        title="Accounts"
        actions={
          !editing && (
            <Link href="/bank-sync?edit=1" className="inline-flex items-center rounded-md px-2 py-1.5 text-sm font-medium text-blue-800 pointer-coarse:min-h-11 underline hover:text-blue-950 dark:text-blue-300 dark:hover:text-blue-100">
              Change
            </Link>
          )
        }
      >
        {editing ? <Matching profileId={profile.id} refresh={params.refresh === "1"} options={options} links={links} /> : <LinkList links={links} />}
      </Card>

      <Card title="Disconnect">
        <p className="mb-3 text-sm text-slate-700 dark:text-slate-300">Stops syncing and forgets the access key. What was already synced stays.</p>
        <ActionForm action={disconnectAction}>
          <ConfirmButton type="submit" variant="danger-ghost" confirm="Disconnect bank sync? You'll need a new setup token to connect again.">
            Disconnect
          </ConfirmButton>
        </ActionForm>
      </Card>
    </div>
  );
}

function LinkList({ links }: { links: Awaited<ReturnType<typeof loadLinks>> }) {
  return (
    <ul className="divide-y divide-slate-100 text-sm dark:divide-slate-800">
      {links.map((l) => (
        <li key={l.id} className="flex flex-wrap justify-between gap-2 py-2">
          <span>
            <span className="font-medium text-slate-900 dark:text-slate-100">{l.account.name}</span>
            <span className="text-slate-600 dark:text-slate-400"> from {l.remoteName}</span>
          </span>
          <span className="text-slate-600 dark:text-slate-400">
            {l.syncTransactions ? `Balance and transactions from ${formatDate(l.transactionsFrom)}` : "Balance only"}
            {l.flipSign ? ", signs flipped" : ""}
          </span>
        </li>
      ))}
    </ul>
  );
}

async function Matching({ profileId, refresh, options, links }: { profileId: string; refresh: boolean; options: Awaited<ReturnType<typeof linkableAccounts>>; links: Awaited<ReturnType<typeof loadLinks>> }) {
  const { db } = await requireProfile();
  let remote;
  try {
    remote = await loadRemote(db, profileId, { refresh });
  } catch (err) {
    return (
      <p role="alert" className="text-sm text-rose-800 dark:text-rose-300">
        {err instanceof Error ? err.message : "Couldn't load your accounts from SimpleFIN."}{" "}
        <Link href="/bank-sync?edit=1&refresh=1" className="underline">
          Try again
        </Link>
      </p>
    );
  }
  if (remote.set.accounts.length === 0) {
    return <p className="text-sm text-slate-700 dark:text-slate-300">SimpleFIN has no accounts for this connection yet. Connect your banks at bridge.simplefin.org, then reload this page.</p>;
  }
  if (options.length === 0) {
    return (
      <p className="text-sm text-slate-700 dark:text-slate-300">
        Add your accounts in <Link href="/setup" className="underline">Setup</Link> first, then come back to match them.
      </p>
    );
  }
  return (
    <>
      {remote.set.errors.length > 0 && (
        <ul className="mb-3 list-disc pl-5 text-sm text-amber-800 dark:text-amber-300">
          {remote.set.errors.map((m) => (
            <li key={m}>{m}</li>
          ))}
        </ul>
      )}
      <LinkForm remote={remoteAccountViews(remote.set, links, options)} options={options} />
    </>
  );
}
