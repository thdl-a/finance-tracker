/**
 * Bank sync: bring a profile's SimpleFIN balances and transactions into its database.
 *
 * - One request to SimpleFIN per sync (all linked accounts at once), counted in `sync_runs`.
 * - Everything a sync changes is one history batch with origin "sync": it can be undone from History,
 *   and the sidebar Undo skips it. Ids already brought in are kept in `sync_seen` (outside history),
 *   so undoing a sync, or deleting a synced transaction, never makes the next sync bring it back.
 * - Balances: at most one sync snapshot per account per day. A balance you entered, or Mark paid
 *   wrote, later than the bank's own balance time is kept. Statement fields are never written.
 * - Transactions: posted ones only, from each link's start date (the day after the last CSV import),
 *   re-fetching the last 10 days on each sync so late-posting ones aren't missed.
 */
import { and, desc, eq, gt, inArray } from "drizzle-orm";
import type { DB } from "@/db/client";
import { recordChanges, type Recorder } from "@/db/history";
import { accounts, balanceSnapshots, changeBatches, syncLinks, syncRuns, syncSeen, transactions } from "@/db/schema";
import { addDays, today as todayFn } from "@/core/dates";
import { categorizer } from "@/services/import";
import { loadMerchantRules } from "@/services/spending-analysis";
import { fetchAccounts, parseAccessUrl, SimplefinError, type AccountSet, type RequestOptions, type SimplefinAccount } from "./client";
import { readSimplefinCredentials } from "./credentials";
import { balanceCentsFor, syncsTransactions, transactionsFor } from "./mapping";

/** SimpleFIN Bridge allows about 24 requests a day; stay under it, leaving room for a retry or two. */
export const MAX_REQUESTS_PER_DAY = 20;
/** "Sync now" can run once an hour (the bank data only changes about once a day anyway). */
export const MANUAL_COOLDOWN_MINUTES = 60;
/** Each sync looks this far back again, for transactions that posted late. */
export const REFETCH_DAYS = 10;
/** SimpleFIN returns at most 90 days per request; keep a margin. */
export const MAX_LOOKBACK_DAYS = 89;
/** A first sync with no CSV history starts this far back. */
export const DEFAULT_FIRST_SYNC_DAYS = 30;

const DAY = 24 * 60 * 60;

export class SyncRefused extends Error {
  constructor(
    readonly code: "not_connected" | "busy" | "cooldown" | "daily_limit" | "no_links",
    message: string,
  ) {
    super(message);
  }
}

export interface SyncOutcome {
  ok: boolean;
  runId: number;
  /** The history entry, or null when nothing changed. */
  batchId: number | null;
  transactionsAdded: number;
  balancesAdded: number;
  /** SimpleFIN's own messages and anything this sync skipped, to show as they are. */
  messages: string[];
  label: string;
}

export interface SyncOptions extends Pick<RequestOptions, "fetch" | "timeoutMs"> {
  trigger: "auto" | "manual";
  /** Injectable clock for tests. */
  now?: Date;
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
export const syncLabel = (txns: number, balances: number) =>
  `Synced ${plural(txns, "transaction")} and ${plural(balances, "balance")} from SimpleFIN`;

/** The date (YYYY-MM-DD, this computer's time zone) of a Date. */
function localDate(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

/** Midnight UTC of a YYYY-MM-DD date, in Unix seconds. */
const dateSeconds = (iso: string) => Date.parse(`${iso}T00:00:00Z`) / 1000;

// ---------------------------------------------------------------- limits

type Store = { inFlight: Set<string> };
const store = ((globalThis as unknown as { __simplefinSync?: Store }).__simplefinSync ??= { inFlight: new Set() });

/** Why a sync can't start now, or null when it can. Reads `sync_runs`. */
export async function syncBlocker(db: DB, trigger: "auto" | "manual" | "preview", now = new Date()): Promise<SyncRefused | null> {
  const dayAgo = new Date(now.getTime() - DAY * 1000).toISOString();
  const recent = await db.select({ startedAt: syncRuns.startedAt, ok: syncRuns.ok, trigger: syncRuns.trigger }).from(syncRuns).where(gt(syncRuns.startedAt, dayAgo));
  if (recent.length >= MAX_REQUESTS_PER_DAY) {
    return new SyncRefused("daily_limit", `SimpleFIN allows about ${MAX_REQUESTS_PER_DAY} requests a day and this profile has used them. Try again tomorrow.`);
  }
  if (trigger === "manual") {
    const hourAgo = new Date(now.getTime() - MANUAL_COOLDOWN_MINUTES * 60 * 1000).toISOString();
    const last = recent.filter((r) => r.ok && r.trigger !== "preview" && r.startedAt > hourAgo).sort((a, b) => b.startedAt.localeCompare(a.startedAt))[0];
    if (last) {
      const wait = Math.ceil((Date.parse(last.startedAt) + MANUAL_COOLDOWN_MINUTES * 60 * 1000 - now.getTime()) / 60000);
      return new SyncRefused("cooldown", `Synced less than an hour ago. Your bank's data changes about once a day; try again in ${plural(Math.max(1, wait), "minute")}.`);
    }
  }
  return null;
}

/** Start a `sync_runs` row (counts as a request even if it then fails). */
export async function startRun(db: DB, trigger: "auto" | "manual" | "preview", now: Date): Promise<number> {
  const [row] = await db.insert(syncRuns).values({ trigger, startedAt: now.toISOString() }).returning({ id: syncRuns.id });
  return row.id;
}

async function finishRun(db: DB, runId: number, v: { ok: boolean; transactionsAdded?: number; balancesAdded?: number; messages: string[]; batchId?: number | null }) {
  await db
    .update(syncRuns)
    .set({
      finishedAt: new Date().toISOString(),
      ok: v.ok,
      transactionsAdded: v.transactionsAdded ?? 0,
      balancesAdded: v.balancesAdded ?? 0,
      messages: v.messages,
      batchId: v.batchId ?? null,
    })
    .where(eq(syncRuns.id, runId));
}

// ---------------------------------------------------------------- planning

export type LinkRow = typeof syncLinks.$inferSelect & {
  account: { id: number; name: string; type: (typeof accounts.$inferSelect)["type"]; isLiability: boolean; currency: string };
};

export async function loadLinks(db: Pick<DB, "select">): Promise<LinkRow[]> {
  const rows = await db
    .select({ link: syncLinks, account: { id: accounts.id, name: accounts.name, type: accounts.type, isLiability: accounts.isLiability, currency: accounts.currency } })
    .from(syncLinks)
    .innerJoin(accounts, eq(accounts.id, syncLinks.accountId));
  return rows.map((r) => ({ ...r.link, account: r.account }));
}

/** Whether this link brings in transactions (its setting, and only for account types that have them). */
export const linkSyncsTransactions = (l: Pick<LinkRow, "syncTransactions" | "account">) => l.syncTransactions && syncsTransactions(l.account.type);

/**
 * The first day of transactions to ask for, for one link: its start date on the first sync, then
 * REFETCH_DAYS before the last sync (never before its start date).
 */
export function linkFetchFrom(l: Pick<LinkRow, "transactionsFrom" | "lastSyncedAt">, today: string): string {
  const from = l.transactionsFrom ?? addDays(today, -DEFAULT_FIRST_SYNC_DAYS);
  if (!l.lastSyncedAt) return from;
  const again = addDays(l.lastSyncedAt.slice(0, 10), -REFETCH_DAYS);
  return again > from ? again : from;
}

/**
 * The request window for a set of links, plus a note for each link whose start is out of SimpleFIN's
 * reach. Null when no link brings in transactions (a balances-only request).
 */
export function fetchWindow(links: LinkRow[], now: Date): { startDate: number; endDate: number; notes: string[] } | null {
  const today = localDate(now);
  const withTxns = links.filter(linkSyncsTransactions);
  if (withTxns.length === 0) return null;
  const nowSec = Math.floor(now.getTime() / 1000);
  const floorSec = nowSec - MAX_LOOKBACK_DAYS * DAY;
  const notes: string[] = [];
  let startSec = nowSec;
  for (const l of withTxns) {
    const from = linkFetchFrom(l, today);
    // A day early: SimpleFIN's times are UTC, and the mapping drops anything before the start date anyway.
    const want = dateSeconds(from) - DAY;
    if (want < floorSec && !l.lastSyncedAt) {
      notes.push(`${l.account.name}: SimpleFIN only goes back 90 days, so transactions before ${localDate(new Date(floorSec * 1000))} weren't synced. Import a CSV for the days from ${from}.`);
    }
    startSec = Math.min(startSec, Math.max(want, floorSec));
  }
  return { startDate: startSec, endDate: nowSec + 60 * 60, notes };
}

/** The suggested start for a new link: the day after the last CSV-imported transaction, else 30 days ago. */
export async function suggestedTransactionsFrom(db: Pick<DB, "select">, accountId: number, today = todayFn()): Promise<string> {
  const [last] = await db
    .select({ date: transactions.date })
    .from(transactions)
    .where(and(eq(transactions.accountId, accountId), eq(transactions.source, "csv")))
    .orderBy(desc(transactions.date))
    .limit(1);
  return last ? addDays(last.date, 1) : addDays(today, -DEFAULT_FIRST_SYNC_DAYS);
}

// ---------------------------------------------------------------- applying

type Applied = { transactionsAdded: number; balancesAdded: number; messages: string[] };

/** One account's balance: insert, replace today's sync balance, or keep what's there. Returns whether it wrote. */
async function applyBalance(rec: Recorder, link: LinkRow, remote: SimplefinAccount, now: Date, messages: string[]): Promise<boolean> {
  let mapped;
  try {
    mapped = balanceCentsFor(remote, { isLiability: link.account.isLiability, flipSign: link.flipSign });
  } catch (e) {
    messages.push(`${link.account.name}: the balance couldn't be read (${e instanceof Error ? e.message : String(e)}).`);
    return false;
  }
  if (mapped.currency !== link.account.currency) {
    messages.push(`${link.account.name}: SimpleFIN reports it in ${mapped.currency || "an unknown currency"}, but the account is in ${link.account.currency}, so its balance wasn't synced.`);
    return false;
  }
  const asOf = mapped.asOf ?? localDate(now);
  const bankAt = remote.balanceDate > 0 ? new Date(remote.balanceDate * 1000).toISOString() : now.toISOString();
  const accountId = link.account.id;

  const [latest] = await rec.db
    .select()
    .from(balanceSnapshots)
    .where(eq(balanceSnapshots.accountId, accountId))
    .orderBy(desc(balanceSnapshots.asOf), desc(balanceSnapshots.id))
    .limit(1);
  // A balance dated after the bank's (e.g. one you entered for tomorrow) stays the latest.
  if (latest && latest.asOf > asOf) return false;

  const sameDay = await rec.db
    .select()
    .from(balanceSnapshots)
    .where(and(eq(balanceSnapshots.accountId, accountId), eq(balanceSnapshots.asOf, asOf)))
    .orderBy(desc(balanceSnapshots.id));
  // You entered a balance (or Mark paid wrote one) after the bank's balance time: yours is newer.
  const newerOwn = sameDay.find((s) => s.source !== "sync" && s.createdAt > bankAt);
  if (newerOwn) {
    messages.push(
      newerOwn.paymentId != null
        ? `${link.account.name}: kept today's balance from Mark paid; the bank's figure is from before that payment.`
        : `${link.account.name}: kept the balance you entered today; it's newer than the bank's.`,
    );
    return false;
  }
  const previousSync = sameDay.find((s) => s.source === "sync");
  if (previousSync) {
    // Already today's latest with the same amount: nothing to do.
    if (previousSync.id === sameDay[0].id && previousSync.balanceCents === mapped.balanceCents) return false;
    await rec.delete(balanceSnapshots, previousSync.id);
  }
  await rec.insert(balanceSnapshots, { accountId, asOf, balanceCents: mapped.balanceCents, source: "sync" });
  return true;
}

const CHUNK = 500;

/** Which of these ids were brought in before (by any sync, or already in the table). */
async function knownIds(rec: Recorder, ids: string[]): Promise<Set<string>> {
  const known = new Set<string>();
  for (let i = 0; i < ids.length; i += CHUNK) {
    const part = ids.slice(i, i + CHUNK);
    for (const r of await rec.db.select({ id: syncSeen.externalId }).from(syncSeen).where(and(eq(syncSeen.provider, "simplefin"), inArray(syncSeen.externalId, part)))) known.add(r.id);
    for (const r of await rec.db.select({ id: transactions.externalId }).from(transactions).where(and(eq(transactions.source, "simplefin"), inArray(transactions.externalId, part)))) if (r.id) known.add(r.id);
  }
  return known;
}

async function applyTransactions(
  rec: Recorder,
  link: LinkRow,
  remote: SimplefinAccount,
  categoryOf: ReturnType<typeof categorizer>,
  seenAt: string,
  messages: string[],
): Promise<number> {
  const mapped = transactionsFor(remote, {
    remoteAccountId: link.remoteAccountId,
    accountType: link.account.type,
    flipSign: link.flipSign,
    transactionsFrom: link.transactionsFrom,
  });
  if (mapped.accountError) {
    messages.push(mapped.accountError);
    return 0;
  }
  if (link.account.currency !== "USD") {
    messages.push(`${link.account.name}: transactions are synced into US-dollar accounts only.`);
    return 0;
  }
  if (mapped.errors.length) messages.push(`${link.account.name}: ${plural(mapped.errors.length, "transaction")} couldn't be read and ${mapped.errors.length === 1 ? "was" : "were"} skipped.`);
  const known = await knownIds(rec, mapped.transactions.map((t) => t.externalId));
  let added = 0;
  for (const t of mapped.transactions) {
    if (known.has(t.externalId)) continue;
    await rec.insert(transactions, {
      date: t.date,
      amountCents: t.amountCents,
      currency: "USD",
      amountUsdCents: t.amountCents,
      fxRate: null,
      merchant: t.merchant,
      description: t.description,
      category: categoryOf(t),
      rawCategory: null,
      isTransfer: t.isTransfer,
      accountId: link.account.id,
      source: "simplefin",
      externalId: t.externalId,
    });
    // Outside history (rec.tx, UNTRACKED table): undoing this sync leaves the id here.
    await rec.tx.insert(syncSeen).values({ provider: "simplefin", externalId: t.externalId, seenAt }).onConflictDoNothing();
    added++;
  }
  return added;
}

/** Write one SimpleFIN answer into the database as one history batch (origin "sync"). */
export async function applyAccountSet(db: DB, links: LinkRow[], set: AccountSet, now: Date): Promise<Applied & { batchId: number | null }> {
  const byId = new Map(set.accounts.map((a) => [a.id, a]));
  const categoryOf = categorizer(await loadMerchantRules(db));
  const messages: string[] = [];
  const seenAt = now.toISOString();

  const { result, batchId } = await recordChanges(
    db,
    syncLabel(0, 0),
    async (rec) => {
      let transactionsAdded = 0;
      let balancesAdded = 0;
      for (const link of links) {
        const remote = byId.get(link.remoteAccountId);
        if (!remote) {
          messages.push(`${link.account.name}: SimpleFIN didn't send "${link.remoteName}" this time. If you removed it at SimpleFIN, link the account again.`);
          continue;
        }
        if (await applyBalance(rec, link, remote, now, messages)) balancesAdded++;
        if (linkSyncsTransactions(link)) transactionsAdded += await applyTransactions(rec, link, remote, categoryOf, seenAt, messages);
        // Not part of history: undoing the sync keeps the refetch window where it is (sync_seen prevents repeats).
        await rec.tx.update(syncLinks).set({ lastSyncedAt: seenAt }).where(eq(syncLinks.id, link.id));
      }
      if (transactionsAdded + balancesAdded > 0) {
        await rec.db.update(changeBatches).set({ label: syncLabel(transactionsAdded, balancesAdded) }).where(eq(changeBatches.id, rec.batchId));
      }
      return { transactionsAdded, balancesAdded };
    },
    { origin: "sync" },
  );
  return { ...result, messages, batchId: batchId || null };
}

// ---------------------------------------------------------------- the whole sync

/**
 * Sync one profile now. Throws SyncRefused when it can't start (not connected, already running,
 * too soon, over the daily limit). A SimpleFIN failure doesn't throw: it's recorded in `sync_runs`
 * and returned with ok = false.
 */
export async function syncProfile(db: DB, profileId: string, opts: SyncOptions): Promise<SyncOutcome> {
  const now = opts.now ?? new Date();
  const creds = readSimplefinCredentials(profileId);
  if (!creds) throw new SyncRefused("not_connected", "Bank sync isn't connected for this profile.");
  const links = await loadLinks(db);
  if (links.length === 0) throw new SyncRefused("no_links", "No accounts are linked to SimpleFIN yet.");
  if (store.inFlight.has(profileId)) throw new SyncRefused("busy", "A sync is already running for this profile.");
  store.inFlight.add(profileId);
  try {
    const blocked = await syncBlocker(db, opts.trigger, now);
    if (blocked) throw blocked;
    const window = fetchWindow(links, now);
    const runId = await startRun(db, opts.trigger, now);
    let set: AccountSet;
    try {
      set = await fetchAccounts(parseAccessUrl(creds.accessUrl), {
        fetch: opts.fetch,
        timeoutMs: opts.timeoutMs,
        ...(window ? { startDate: window.startDate, endDate: window.endDate } : { balancesOnly: true }),
      });
    } catch (e) {
      const message = e instanceof SimplefinError ? e.message : "Something went wrong talking to SimpleFIN.";
      await finishRun(db, runId, { ok: false, messages: [message] });
      return { ok: false, runId, batchId: null, transactionsAdded: 0, balancesAdded: 0, messages: [message], label: syncLabel(0, 0) };
    }
    try {
      const applied = await applyAccountSet(db, links, set, now);
      const messages = [...set.errors, ...(window?.notes ?? []), ...applied.messages];
      await finishRun(db, runId, { ok: true, ...applied, messages });
      return { ok: true, runId, ...applied, messages, label: syncLabel(applied.transactionsAdded, applied.balancesAdded) };
    } catch (e) {
      const message = `The sync couldn't be saved: ${e instanceof Error ? e.message : String(e)}`;
      await finishRun(db, runId, { ok: false, messages: [...set.errors, message] });
      throw e;
    }
  } finally {
    store.inFlight.delete(profileId);
  }
}
