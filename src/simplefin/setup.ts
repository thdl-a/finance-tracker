/**
 * The Bank sync page's work: connect (claim a setup token), list SimpleFIN's accounts, preview what
 * linking them would bring in, save the links, and disconnect. Syncing itself is in sync.ts.
 */
import { and, desc, eq } from "drizzle-orm";
import { z } from "zod";
import type { DB } from "@/db/client";
import { recordChanges } from "@/db/history";
import { accounts, balanceSnapshots, syncLinks, syncRuns, transactions } from "@/db/schema";
import { today as todayFn } from "@/core/dates";
import { claimAccessUrl, fetchAccounts, parseAccessUrl, SimplefinError, type AccountSet, type RequestOptions } from "./client";
import { readSimplefinCredentials, removeSimplefinCredentials, writeSimplefinCredentials } from "./credentials";
import { balanceCentsFor, suggestedFlipSign, syncsTransactions, transactionsFor, parseAmountCents } from "./mapping";
import { loadLinks, startRun, suggestedTransactionsFrom, syncBlocker, type LinkRow } from "./sync";

type FetchOpts = Pick<RequestOptions, "fetch" | "timeoutMs">;

// ---------------------------------------------------------------- connect / disconnect

export async function connectSimplefin(profileId: string, setupToken: string, opts: FetchOpts = {}): Promise<void> {
  const accessUrl = await claimAccessUrl(setupToken.trim(), opts);
  writeSimplefinCredentials(profileId, { accessUrl, claimedAt: new Date().toISOString() });
  forgetRemote(profileId);
}

/** Forget the connection: the saved key and the account links. What was already synced stays. */
export async function disconnectSimplefin(db: DB, profileId: string): Promise<void> {
  removeSimplefinCredentials(profileId);
  forgetRemote(profileId);
  await recordChanges(db, "Disconnected bank sync", async (rec) => {
    for (const l of await rec.db.select({ id: syncLinks.id }).from(syncLinks)) await rec.delete(syncLinks, l.id);
  });
}

export const isConnected = (profileId: string) => readSimplefinCredentials(profileId) !== null;

// ---------------------------------------------------------------- SimpleFIN's account list (cached)

/** How long one answer is reused while you match accounts, so the page doesn't spend a request per visit. */
const REMOTE_TTL_MS = 30 * 60 * 1000;
/** The preview shows this many days of transactions. */
const PREVIEW_DAYS = 30;

type Cached = { set: AccountSet; fetchedAt: number };
const cache = ((globalThis as unknown as { __simplefinRemote?: Map<string, Cached> }).__simplefinRemote ??= new Map());
const forgetRemote = (profileId: string) => cache.delete(profileId);

/** SimpleFIN's accounts with the last 30 days of transactions; fetched at most every 30 minutes (each fetch is one request). */
export async function loadRemote(db: DB, profileId: string, opts: FetchOpts & { refresh?: boolean; now?: Date } = {}): Promise<Cached> {
  const now = opts.now ?? new Date();
  const hit = cache.get(profileId);
  if (hit && !opts.refresh && now.getTime() - hit.fetchedAt < REMOTE_TTL_MS) return hit;
  const creds = readSimplefinCredentials(profileId);
  if (!creds) throw new SimplefinError("invalid_access_url", "Bank sync isn't connected for this profile.");
  const blocked = await syncBlocker(db, "preview", now);
  if (blocked) throw blocked;
  const runId = await startRun(db, "preview", now);
  const nowSec = Math.floor(now.getTime() / 1000);
  try {
    const set = await fetchAccounts(parseAccessUrl(creds.accessUrl), { ...opts, startDate: nowSec - PREVIEW_DAYS * 86400, endDate: nowSec + 3600 });
    await db.update(syncRuns).set({ finishedAt: new Date().toISOString(), ok: true, messages: set.errors }).where(eq(syncRuns.id, runId));
    const entry = { set, fetchedAt: now.getTime() };
    cache.set(profileId, entry);
    return entry;
  } catch (e) {
    await db.update(syncRuns).set({ finishedAt: new Date().toISOString(), ok: false, messages: [e instanceof Error ? e.message : String(e)] }).where(eq(syncRuns.id, runId));
    throw e;
  }
}

// ---------------------------------------------------------------- matching accounts

export const LinkChoice = z.object({
  remoteAccountId: z.string().min(1).max(200),
  /** null = don't sync this one. */
  accountId: z.number().int().positive().nullable(),
  syncTransactions: z.boolean(),
  flipSign: z.boolean(),
  /** YYYY-MM-DD; null = the day after the last CSV import (or 30 days ago). */
  transactionsFrom: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .nullable(),
});
export type LinkChoice = z.infer<typeof LinkChoice>;

export interface RemoteAccountView {
  id: string;
  name: string;
  org: string | null;
  currency: string;
  /** As SimpleFIN sent it, in cents (positive = money in the account). */
  remoteBalanceCents: number | null;
  /** The current link, or a suggestion. */
  choice: LinkChoice;
}

export interface AppAccountOption {
  id: number;
  name: string;
  type: string;
  isLiability: boolean;
  currency: string;
  syncsTransactions: boolean;
}

/** The app accounts you can link (not archived). */
export async function linkableAccounts(db: DB): Promise<AppAccountOption[]> {
  const rows = await db.select().from(accounts).where(eq(accounts.archived, false));
  return rows
    .map((a) => ({ id: a.id, name: a.name, type: a.type, isLiability: a.isLiability, currency: a.currency, syncsTransactions: syncsTransactions(a.type) }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

const normal = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

/** Each SimpleFIN account with its current link, or a guess by name for one not linked yet. */
export function remoteAccountViews(set: AccountSet, links: LinkRow[], options: AppAccountOption[]): RemoteAccountView[] {
  const taken = new Set(links.map((l) => l.accountId));
  return set.accounts.map((a) => {
    let balance: number | null = null;
    try {
      balance = parseAmountCents(a.balance);
    } catch {
      /* shown as unknown */
    }
    const link = links.find((l) => l.remoteAccountId === a.id);
    if (link) {
      return {
        id: a.id,
        name: a.name,
        org: a.org.name ?? a.org.domain ?? null,
        currency: a.currency,
        remoteBalanceCents: balance,
        choice: { remoteAccountId: a.id, accountId: link.accountId, syncTransactions: link.syncTransactions, flipSign: link.flipSign, transactionsFrom: link.transactionsFrom },
      };
    }
    const guess = options.find((o) => !taken.has(o.id) && (normal(o.name) === normal(a.name) || normal(o.name).includes(normal(a.name)) || normal(a.name).includes(normal(o.name))));
    if (guess) taken.add(guess.id);
    return {
      id: a.id,
      name: a.name,
      org: a.org.name ?? a.org.domain ?? null,
      currency: a.currency,
      remoteBalanceCents: balance,
      choice: {
        remoteAccountId: a.id,
        accountId: guess?.id ?? null,
        syncTransactions: guess ? guess.syncsTransactions : true,
        flipSign: guess && balance != null ? suggestedFlipSign(balance, guess.isLiability) : false,
        transactionsFrom: null,
      },
    };
  });
}

/** Check a set of choices against the accounts: each app account used once, in a matching currency. */
export function checkChoices(choices: LinkChoice[], set: AccountSet, options: AppAccountOption[]): string | null {
  const used = new Map<number, string>();
  for (const c of choices) {
    if (c.accountId == null) continue;
    const remote = set.accounts.find((a) => a.id === c.remoteAccountId);
    const app = options.find((o) => o.id === c.accountId);
    if (!remote) return "SimpleFIN's account list changed. Reload the page and match them again.";
    if (!app) return "One of the chosen accounts isn't there anymore. Reload the page.";
    if (used.has(app.id)) return `"${app.name}" is chosen for both "${used.get(app.id)}" and "${remote.name}". Each account can be fed by one bank account.`;
    used.set(app.id, remote.name);
    if (remote.currency.trim().toUpperCase() !== app.currency) return `"${remote.name}" is in ${remote.currency || "an unknown currency"}, but "${app.name}" is in ${app.currency}.`;
  }
  return null;
}

// ---------------------------------------------------------------- preview

export interface LinkPreview {
  remoteName: string;
  accountId: number;
  accountName: string;
  /** What the app would record, in its own terms (liabilities: positive = owed). */
  balanceCents: number | null;
  balanceProblem: string | null;
  currentBalanceCents: number | null;
  syncTransactions: boolean;
  transactionsFrom: string | null;
  /** In the last 30 days, from the start date on. */
  transactionCount: number;
  sample: { date: string; merchant: string; amountCents: number; isTransfer: boolean }[];
  notes: string[];
}

/** What linking these would bring in, from the cached answer (no request). Writes nothing. */
export async function previewChoices(db: DB, set: AccountSet, choices: LinkChoice[], options: AppAccountOption[], today = todayFn()): Promise<LinkPreview[]> {
  const out: LinkPreview[] = [];
  for (const c of choices) {
    if (c.accountId == null) continue;
    const remote = set.accounts.find((a) => a.id === c.remoteAccountId)!;
    const app = options.find((o) => o.id === c.accountId)!;
    const [current] = await db
      .select({ balanceCents: balanceSnapshots.balanceCents })
      .from(balanceSnapshots)
      .where(eq(balanceSnapshots.accountId, app.id))
      .orderBy(desc(balanceSnapshots.asOf), desc(balanceSnapshots.id))
      .limit(1);
    let balanceCents: number | null = null;
    let balanceProblem: string | null = null;
    try {
      balanceCents = balanceCentsFor(remote, { isLiability: app.isLiability, flipSign: c.flipSign }).balanceCents;
    } catch (e) {
      balanceProblem = e instanceof Error ? e.message : String(e);
    }
    const preview: LinkPreview = {
      remoteName: remote.name,
      accountId: app.id,
      accountName: app.name,
      balanceCents,
      balanceProblem,
      currentBalanceCents: current?.balanceCents ?? null,
      syncTransactions: c.syncTransactions && app.syncsTransactions,
      transactionsFrom: null,
      transactionCount: 0,
      sample: [],
      notes: [],
    };
    if (preview.syncTransactions) {
      const from = c.transactionsFrom ?? (await suggestedTransactionsFrom(db, app.id, today));
      preview.transactionsFrom = from;
      const mapped = transactionsFor(remote, { remoteAccountId: remote.id, accountType: app.type as LinkRow["account"]["type"], flipSign: c.flipSign, transactionsFrom: from });
      if (mapped.accountError) preview.notes.push(mapped.accountError);
      preview.transactionCount = mapped.transactions.length;
      preview.sample = mapped.transactions
        .slice()
        .sort((a, b) => b.date.localeCompare(a.date))
        .slice(0, 5)
        .map((t) => ({ date: t.date, merchant: t.merchant, amountCents: t.amountCents, isTransfer: t.isTransfer }));
      const [csv] = await db
        .select({ date: transactions.date })
        .from(transactions)
        .where(and(eq(transactions.accountId, app.id), eq(transactions.source, "csv")))
        .orderBy(desc(transactions.date))
        .limit(1);
      if (csv && from <= csv.date) preview.notes.push(`Your CSV import for this account runs to ${csv.date}. Starting on or before that day can count the same spending twice.`);
    }
    out.push(preview);
  }
  return out;
}

// ---------------------------------------------------------------- save

/** Replace the links with these choices (one history entry). Start dates left blank are filled in now. */
export async function saveChoices(db: DB, choices: LinkChoice[], options: AppAccountOption[], set: AccountSet, today = todayFn()): Promise<{ batchId: number; linked: number }> {
  const picked = choices.filter((c) => c.accountId != null);
  const rows: (typeof syncLinks.$inferInsert)[] = [];
  for (const c of picked) {
    const remote = set.accounts.find((a) => a.id === c.remoteAccountId)!;
    const app = options.find((o) => o.id === c.accountId)!;
    const syncTxns = c.syncTransactions && app.syncsTransactions;
    rows.push({
      accountId: app.id,
      remoteAccountId: remote.id,
      remoteName: remote.name,
      remoteOrg: remote.org.name ?? remote.org.domain ?? null,
      flipSign: c.flipSign,
      syncTransactions: syncTxns,
      transactionsFrom: syncTxns ? (c.transactionsFrom ?? (await suggestedTransactionsFrom(db, app.id, today))) : null,
    });
  }
  const label = picked.length === 1 ? "Linked 1 account to SimpleFIN" : `Linked ${picked.length} accounts to SimpleFIN`;
  const { batchId } = await recordChanges(db, label, async (rec) => {
    const existing = await rec.db.select().from(syncLinks);
    for (const old of existing) {
      const same = rows.find((r) => r.remoteAccountId === old.remoteAccountId && r.accountId === old.accountId);
      // Keep an unchanged link as it is (its last-sync time decides how far back the next sync looks).
      if (same && same.flipSign === old.flipSign && same.syncTransactions === old.syncTransactions && same.transactionsFrom === old.transactionsFrom) {
        rows.splice(rows.indexOf(same), 1);
        continue;
      }
      await rec.delete(syncLinks, old.id);
    }
    for (const r of rows) await rec.insert(syncLinks, r);
  });
  return { batchId, linked: picked.length };
}

// ---------------------------------------------------------------- status

export async function lastRuns(db: DB, limit = 5) {
  return db.select().from(syncRuns).orderBy(desc(syncRuns.id)).limit(limit);
}

export { loadLinks };
