import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { closeAllConnections } from "@/db/client";
import { accounts, syncLinks, syncRuns, transactions } from "@/db/schema";
import { createProfile, openProfileDb } from "@/profiles";
import { ALLOW_HOST_ENV, parseAccountSet } from "./client";
import { readSimplefinCredentials } from "./credentials";
import { startFakeSimplefin, type FakeSimplefin } from "./fake-server";
import { FIXTURE_IDS, fixtureAccounts } from "./fixtures";
import { checkChoices, connectSimplefin, disconnectSimplefin, linkableAccounts, loadRemote, previewChoices, remoteAccountViews, saveChoices } from "./setup";
import { loadLinks } from "./sync";

const dir = mkdtempSync(path.join(tmpdir(), "simplefin-setup-"));
let fake: FakeSimplefin;
let n = 0;

beforeAll(async () => {
  process.env.DATA_DIR = dir;
  fake = await startFakeSimplefin({ accounts: fixtureAccounts(), claimToken: "setup-claim" });
  process.env[ALLOW_HOST_ENV] = fake.allowHost;
});
afterAll(async () => {
  await fake.close();
  delete process.env[ALLOW_HOST_ENV];
  await closeAllConnections();
  rmSync(dir, { recursive: true, force: true });
});

async function profile() {
  const p = await createProfile({ name: `Setup test ${++n}`, birthYear: 1990 });
  const { db } = await openProfileDb(p.id);
  const [checking] = await db.insert(accounts).values({ name: "Everyday Checking", type: "checking" }).returning();
  const [card] = await db.insert(accounts).values({ name: "Rewards Card", type: "credit_card", isLiability: true }).returning();
  return { id: p.id, db, checking, card };
}

const set = () => parseAccountSet({ errors: [], accounts: fixtureAccounts() });

describe("bank sync setup", () => {
  it("connects with a setup token, loads the accounts once per 30 minutes, and disconnects", async () => {
    const { id, db } = await profile();
    fake.state.claimed = false;
    await connectSimplefin(id, fake.setupToken);
    expect(readSimplefinCredentials(id)?.accessUrl).toBe(fake.accessUrl);

    const before = fake.requests.length;
    const first = await loadRemote(db, id);
    await loadRemote(db, id);
    expect(fake.requests.length).toBe(before + 1);
    expect(first.set.accounts.map((a) => a.id)).toContain(FIXTURE_IDS.checking);
    expect((await db.select().from(syncRuns))[0]).toMatchObject({ trigger: "preview", ok: true });

    await disconnectSimplefin(db, id);
    expect(readSimplefinCredentials(id)).toBeNull();
  });

  it("guesses matches by name and suggests not flipping a card that owes money", async () => {
    const { db, checking, card } = await profile();
    const views = remoteAccountViews(set(), [], await linkableAccounts(db));
    expect(views.find((v) => v.id === FIXTURE_IDS.checking)!.choice).toMatchObject({ accountId: checking.id, syncTransactions: true, flipSign: false });
    expect(views.find((v) => v.id === FIXTURE_IDS.card)!.choice).toMatchObject({ accountId: card.id, flipSign: false });
    expect(views.find((v) => v.id === FIXTURE_IDS.retirement)!.choice.accountId).toBeNull();
  });

  it("refuses one account fed twice, or a currency that doesn't match", async () => {
    const { db, checking } = await profile();
    const options = await linkableAccounts(db);
    const base = { syncTransactions: true, flipSign: false, transactionsFrom: null };
    expect(
      checkChoices(
        [
          { remoteAccountId: FIXTURE_IDS.checking, accountId: checking.id, ...base },
          { remoteAccountId: FIXTURE_IDS.card, accountId: checking.id, ...base },
        ],
        set(),
        options,
      ),
    ).toMatch(/is chosen for both/);
    expect(checkChoices([{ remoteAccountId: FIXTURE_IDS.euro, accountId: checking.id, ...base }], set(), options)).toMatch(/is in EUR/);
  });

  it("previews signs and start dates without saving, then saves links that start after the last CSV import", async () => {
    const { db, checking, card } = await profile();
    await db.insert(transactions).values({ date: "2026-11-04", amountCents: 100, amountUsdCents: 100, currency: "USD", accountId: checking.id, source: "csv", externalId: "csv-1", category: "other" });
    const options = await linkableAccounts(db);
    const choices = [
      { remoteAccountId: FIXTURE_IDS.checking, accountId: checking.id, syncTransactions: true, flipSign: false, transactionsFrom: null },
      { remoteAccountId: FIXTURE_IDS.card, accountId: card.id, syncTransactions: true, flipSign: false, transactionsFrom: "2026-11-01" },
    ];
    const preview = await previewChoices(db, set(), choices, options, "2026-12-01");
    const p0 = preview.find((p) => p.accountId === checking.id)!;
    expect(p0).toMatchObject({ balanceCents: 245017, transactionsFrom: "2026-11-05" });
    expect(p0.sample.map((t) => t.merchant)).not.toContain("ACME WIDGETS PAYROLL"); // Nov 3, before the start
    expect(preview.find((p) => p.accountId === card.id)!.balanceCents).toBe(51234);
    expect(await db.select().from(syncLinks)).toHaveLength(0);

    const { linked } = await saveChoices(db, choices, options, set(), "2026-12-01");
    expect(linked).toBe(2);
    const links = await loadLinks(db);
    expect(links.find((l) => l.accountId === checking.id)!.transactionsFrom).toBe("2026-11-05");

    // Saving the same choices again keeps the links as they are.
    await db.update(syncLinks).set({ lastSyncedAt: "2026-12-01T12:00:00.000Z" });
    await saveChoices(db, choices, options, set(), "2026-12-01");
    expect((await loadLinks(db)).every((l) => l.lastSyncedAt === "2026-12-01T12:00:00.000Z")).toBe(true);
  });
});
