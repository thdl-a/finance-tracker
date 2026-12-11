import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { closeAllConnections, type DB } from "@/db/client";
import { accounts, balanceSnapshots, changeBatches, syncLinks, syncRuns, syncSeen, transactions } from "@/db/schema";
import { revertBatch, undoRedoTargets } from "@/db/history";
import { createProfile, openProfileDb } from "@/profiles";
import { ALLOW_HOST_ENV } from "./client";
import { writeSimplefinCredentials } from "./credentials";
import { startFakeSimplefin, type FakeSimplefin } from "./fake-server";
import { FIXTURE_IDS, fixtureAccounts } from "./fixtures";
import { fetchWindow, MAX_REQUESTS_PER_DAY, syncProfile, SyncRefused, type LinkRow } from "./sync";

const dir = mkdtempSync(path.join(tmpdir(), "simplefin-sync-"));
let fake: FakeSimplefin;

// The fixtures' balances are dated 2026-11-30; their transactions fall in November 2026.
const T0 = new Date("2026-12-01T12:00:00Z");
const later = (hours: number) => new Date(T0.getTime() + hours * 3600_000);

beforeAll(async () => {
  process.env.DATA_DIR = dir;
  fake = await startFakeSimplefin({ accounts: fixtureAccounts(), claimToken: "test-claim" });
  process.env[ALLOW_HOST_ENV] = fake.allowHost;
});
afterAll(async () => {
  await fake.close();
  delete process.env[ALLOW_HOST_ENV];
  await closeAllConnections();
  rmSync(dir, { recursive: true, force: true });
});
beforeEach(() => {
  fake.state.accounts = fixtureAccounts();
  fake.state.accountsStatus = null;
  fake.state.errors = [];
});

/** A profile with a checking account, a card and a 401(k), each linked to its fixture account. */
let profiles = 0;
async function linkedProfile() {
  const p = await createProfile({ name: `Sync test ${++profiles}`, birthYear: 1990 });
  const { db } = await openProfileDb(p.id);
  writeSimplefinCredentials(p.id, { accessUrl: fake.accessUrl, claimedAt: T0.toISOString() });
  const [checking] = await db.insert(accounts).values({ name: "Checking", type: "checking" }).returning();
  const [card] = await db.insert(accounts).values({ name: "Rewards Card", type: "credit_card", isLiability: true }).returning();
  const [k401] = await db.insert(accounts).values({ name: "401(k)", type: "401k" }).returning();
  await db.insert(syncLinks).values([
    { accountId: checking.id, remoteAccountId: FIXTURE_IDS.checking, remoteName: "Everyday Checking", transactionsFrom: "2026-11-01" },
    { accountId: card.id, remoteAccountId: FIXTURE_IDS.card, remoteName: "Rewards Card", transactionsFrom: "2026-11-01" },
    { accountId: k401.id, remoteAccountId: FIXTURE_IDS.retirement, remoteName: "Workplace 401(k)", syncTransactions: false },
  ]);
  return { id: p.id, db, checking, card, k401 };
}

const balancesOf = (db: DB, accountId: number) => db.select().from(balanceSnapshots).where(eq(balanceSnapshots.accountId, accountId));

describe("syncProfile", () => {
  it("brings in balances and posted transactions as one sync batch", async () => {
    const { id, db, checking, card, k401 } = await linkedProfile();
    const out = await syncProfile(db, id, { trigger: "auto", now: T0 });
    expect(out.ok).toBe(true);
    expect(out.balancesAdded).toBe(3);
    expect(out.transactionsAdded).toBe(6); // 3 checking + 3 card; the pending one is skipped
    expect(out.label).toBe("Synced 6 transactions and 3 balances from SimpleFIN");

    expect((await balancesOf(db, checking.id)).map((s) => [s.balanceCents, s.source])).toEqual([[245017, "sync"]]);
    expect((await balancesOf(db, card.id))[0].balanceCents).toBe(51234); // owed, positive in the app
    expect((await balancesOf(db, k401.id))[0].balanceCents).toBe(4821055);

    const rows = await db.select().from(transactions);
    expect(rows.every((r) => r.source === "simplefin")).toBe(true);
    const pay = rows.find((r) => r.description === "ACME WIDGETS PAYROLL")!;
    expect(pay).toMatchObject({ amountCents: -185000, date: "2026-11-03", accountId: checking.id, externalId: `${FIXTURE_IDS.checking}:T1001` });
    expect(rows.find((r) => r.description === "AUTOMATIC PAYMENT - THANK YOU")!.isTransfer).toBe(true);
    expect(rows.filter((r) => r.accountId === k401.id)).toHaveLength(0);

    const [batch] = await db.select().from(changeBatches).where(eq(changeBatches.id, out.batchId!));
    expect(batch.origin).toBe("sync");
    expect(await db.select().from(syncSeen)).toHaveLength(6);
    const [run] = await db.select().from(syncRuns);
    expect(run).toMatchObject({ trigger: "auto", ok: true, transactionsAdded: 6, balancesAdded: 3, batchId: out.batchId });

    // The request asked for transactions from the day before the start date.
    const req = fake.requests.at(-1)!;
    expect(Number(req.query["start-date"][0])).toBe(Date.parse("2026-10-31T00:00:00Z") / 1000);
  });

  it("a second sync the same day changes nothing and makes no history entry", async () => {
    const { id, db } = await linkedProfile();
    await syncProfile(db, id, { trigger: "auto", now: T0 });
    const again = await syncProfile(db, id, { trigger: "auto", now: later(2) });
    expect(again).toMatchObject({ ok: true, transactionsAdded: 0, balancesAdded: 0, batchId: null });
    expect(await db.select().from(transactions)).toHaveLength(6);
    // Later syncs look back 10 days from the last one, not to the start date.
    expect(Number(fake.requests.at(-1)!.query["start-date"][0])).toBe(Date.parse("2026-11-20T00:00:00Z") / 1000);
  });

  it("replaces the day's sync balance when the bank's changes, keeping one per day", async () => {
    const { id, db, checking } = await linkedProfile();
    await syncProfile(db, id, { trigger: "auto", now: T0 });
    fake.state.accounts[0].balance = "2000.00";
    const out = await syncProfile(db, id, { trigger: "auto", now: later(2) });
    expect(out.balancesAdded).toBe(1);
    expect((await balancesOf(db, checking.id)).map((s) => s.balanceCents)).toEqual([200000]);
  });

  it("undoing a sync removes what it added, and the next sync doesn't bring the transactions back", async () => {
    const { id, db, checking } = await linkedProfile();
    const first = await syncProfile(db, id, { trigger: "auto", now: T0 });
    const r = await revertBatch(db, first.batchId!);
    expect(r.ok).toBe(true);
    expect(await db.select().from(transactions)).toHaveLength(0);
    expect(await balancesOf(db, checking.id)).toHaveLength(0);

    const again = await syncProfile(db, id, { trigger: "auto", now: later(2) });
    expect(again.transactionsAdded).toBe(0);
    expect(again.balancesAdded).toBe(3); // balances are today's facts, so they come back
    expect(await db.select().from(transactions)).toHaveLength(0);
  });

  it("the sidebar Undo skips the sync", async () => {
    const { id, db, checking } = await linkedProfile();
    await db.insert(balanceSnapshots).values({ accountId: checking.id, asOf: "2026-11-01", balanceCents: 1 });
    const out = await syncProfile(db, id, { trigger: "auto", now: T0 });
    const { undo } = await undoRedoTargets(db);
    expect(undo?.id ?? null).not.toBe(out.batchId);
  });

  it("keeps a balance you entered (or Mark paid wrote) after the bank's balance time", async () => {
    const { id, db, checking } = await linkedProfile();
    // Same day as the bank's balance (2026-11-30); created now, which is later than 15:00 UTC that day.
    await db.insert(balanceSnapshots).values({ accountId: checking.id, asOf: "2026-11-30", balanceCents: 999 });
    const out = await syncProfile(db, id, { trigger: "auto", now: T0 });
    expect(out.balancesAdded).toBe(2);
    expect(out.messages.some((m) => m.includes("kept the balance you entered today"))).toBe(true);
    expect((await balancesOf(db, checking.id)).map((s) => s.balanceCents)).toEqual([999]);
  });

  it("doesn't put a bank balance before a newer one you entered", async () => {
    const { id, db, checking } = await linkedProfile();
    await db.insert(balanceSnapshots).values({ accountId: checking.id, asOf: "2026-12-01", balanceCents: 777 });
    await syncProfile(db, id, { trigger: "auto", now: T0 });
    expect((await balancesOf(db, checking.id)).map((s) => s.balanceCents)).toEqual([777]);
  });

  it("refuses Sync now within an hour of the last sync", async () => {
    const { id, db } = await linkedProfile();
    await syncProfile(db, id, { trigger: "auto", now: T0 });
    await expect(syncProfile(db, id, { trigger: "manual", now: later(0.5) })).rejects.toMatchObject({ code: "cooldown" });
    await expect(syncProfile(db, id, { trigger: "manual", now: later(1.1) })).resolves.toMatchObject({ ok: true });
  });

  it("stops at the daily request limit", async () => {
    const { id, db } = await linkedProfile();
    const requests = fake.requests.length;
    await db.insert(syncRuns).values(Array.from({ length: MAX_REQUESTS_PER_DAY }, (_, i) => ({ trigger: "auto" as const, startedAt: new Date(T0.getTime() - i * 60_000).toISOString(), ok: false })));
    const err = await syncProfile(db, id, { trigger: "auto", now: T0 }).catch((e) => e);
    expect(err).toBeInstanceOf(SyncRefused);
    expect(err.code).toBe("daily_limit");
    expect(fake.requests.length).toBe(requests);
  });

  it("records a SimpleFIN failure without changing anything", async () => {
    const { id, db } = await linkedProfile();
    fake.state.accountsStatus = 403;
    const out = await syncProfile(db, id, { trigger: "auto", now: T0 });
    expect(out.ok).toBe(false);
    expect(out.messages[0]).toMatch(/./);
    expect(await db.select().from(transactions)).toHaveLength(0);
    const [run] = await db.select().from(syncRuns);
    expect(run.ok).toBe(false);
  });

  it("passes on SimpleFIN's own messages and notes a missing account", async () => {
    const { id, db } = await linkedProfile();
    fake.state.errors = ["Example Community Bank needs you to sign in again."];
    fake.state.accounts = fake.state.accounts.filter((a) => a.id !== FIXTURE_IDS.retirement);
    const out = await syncProfile(db, id, { trigger: "auto", now: T0 });
    expect(out.messages).toContain("Example Community Bank needs you to sign in again.");
    expect(out.messages.some((m) => m.includes(`didn't send "Workplace 401(k)"`))).toBe(true);
  });

  it("refuses when the profile isn't connected", async () => {
    const p = await createProfile({ name: "Not connected", birthYear: 1990 });
    const { db } = await openProfileDb(p.id);
    await expect(syncProfile(db, p.id, { trigger: "manual", now: T0 })).rejects.toMatchObject({ code: "not_connected" });
  });

  it("asks for balances only when no link brings in transactions", async () => {
    const { id, db } = await linkedProfile();
    await db.update(syncLinks).set({ syncTransactions: false });
    await syncProfile(db, id, { trigger: "auto", now: T0 });
    expect(fake.requests.at(-1)!.query["balances-only"]).toEqual(["1"]);
    expect(await db.select().from(transactions).where(and(eq(transactions.source, "simplefin")))).toHaveLength(0);
  });
});

describe("fetchWindow", () => {
  const link = (transactionsFrom: string | null, lastSyncedAt: string | null = null) =>
    ({ syncTransactions: true, transactionsFrom, lastSyncedAt, account: { id: 1, name: "Checking", type: "checking", isLiability: false, currency: "USD" } }) as LinkRow;

  it("stays within SimpleFIN's 90 days and says what it couldn't reach", () => {
    const w = fetchWindow([link("2026-06-01")], T0)!;
    expect(w.endDate - w.startDate).toBeLessThan(90 * 86400);
    expect(w.notes[0]).toMatch(/only goes back 90 days.*Import a CSV for the days from 2026-06-01/);
  });

  it("is null when no link brings in transactions", () => {
    expect(fetchWindow([{ ...link("2026-11-01"), syncTransactions: false }], T0)).toBeNull();
  });
});
