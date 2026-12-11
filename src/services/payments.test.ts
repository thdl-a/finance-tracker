import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import { closeAllConnections, type DB } from "@/db/client";
import { balanceSnapshots, creditCards, loans, payments } from "@/db/schema";
import { revertBatch } from "@/db/history";
import { createProfile, openProfileDb } from "@/profiles";
import type { PlanDue } from "@/core/plan";
import { addAccount, addCreditCard, addIncome, addLoan, addRecurring, updateBalances, updateCardSettings } from "./setup";
import { loadPlan } from "./plan";
import { loadDashboard } from "./dashboard";
import { recordPayment } from "./payments";

let dir: string;
let n = 0;
async function freshDb(): Promise<DB> {
  const p = await createProfile({ name: `Payments test ${++n}` });
  return (await openProfileDb(p.id)).db;
}
beforeAll(() => {
  dir = mkdtempSync(path.join(tmpdir(), "finance-payments-"));
  process.env.DATA_DIR = dir;
});
afterAll(async () => {
  await closeAllConnections();
  rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
});

const TODAY = "2026-12-05";
const latest = async (db: DB, accountId: number) =>
  (await db.select().from(balanceSnapshots).where(eq(balanceSnapshots.accountId, accountId))).sort((a, b) => b.asOf.localeCompare(a.asOf) || b.id - a.id)[0].balanceCents;

/** Checking with $3,000, pay on Dec 19, and a card: $500 owed, $400 statement (closed Nov 20, due Dec 15). */
async function setup() {
  const db = await freshDb();
  const checking = (await addAccount(db, { name: "Checking", type: "checking", balanceCents: 300_000, asOf: "2026-12-01" })).result;
  await addIncome(db, { name: "Job", payFrequency: "biweekly", netPerPaycheckCents: 200_000, nextPayday: "2026-12-19" });
  await addCreditCard(db, { nickname: "Visa", last4: "1111", balanceCents: 50_000, statementBalanceCents: 40_000, creditLimitCents: 500_000, apr: 0.25, statementDay: 20, dueDay: 15, asOf: "2026-12-01" });
  const [card] = await db.select().from(creditCards);
  return { db, checking, card };
}

async function dues(db: DB): Promise<PlanDue[]> {
  const plan = await loadPlan(db, "paycheck", { today: TODAY });
  return [...plan.beforeNextPay.dues, ...plan.periods.flatMap((p) => p.dues)];
}

describe("Mark paid", () => {
  it("a card statement paid in full: checking and the card go down, the due date shows paid, Undo puts it all back", async () => {
    const { db, checking, card } = await setup();
    const before = (await dues(db)).find((d) => d.name === "Visa" && d.date === "2026-12-15")!;
    expect(before.amountCents).toBe(40_000);

    const { batchId, message } = await recordPayment(db, { kind: "card", id: card.id, dueOn: "2026-12-15", paidOn: TODAY, amountCents: 40_000, fromAccountId: checking.id });
    expect(message).toContain("Checking now has $2,600.00");
    expect(await latest(db, checking.id)).toBe(260_000);
    expect(await latest(db, card.accountId)).toBe(10_000);

    const plan = await loadPlan(db, "paycheck", { today: TODAY });
    const due = plan.beforeNextPay.dues.find((d) => d.name === "Visa")!;
    expect(due).toMatchObject({ date: "2026-12-15", amountCents: 0, paidCents: 40_000, ref: `card:${card.id}` });
    // Nothing left to pay before payday; checking is what's left after the payment.
    expect(plan.beforeNextPay.knownCents).toBe(0);
    expect(plan.beforeNextPay.checkingCents).toBe(260_000);

    // The Overview page: no reminder, and the statement shows as paid.
    const d = await loadDashboard(db, "2026-12-12");
    expect(d.alerts.some((a) => a.kind === "statement_due" || a.kind === "payment_due")).toBe(false);
    expect(d.cards[0].statementPayment).toMatchObject({ plannedCents: 40_000, paidCents: 40_000 });

    await revertBatch(db, batchId);
    expect(await db.select().from(payments)).toHaveLength(0);
    expect(await latest(db, checking.id)).toBe(300_000);
    expect(await latest(db, card.accountId)).toBe(50_000);
    expect((await dues(db)).find((x) => x.name === "Visa" && x.date === "2026-12-15")!.amountCents).toBe(40_000);
  });

  it("a partial payment leaves the rest due, and new charges after it don't count as paid", async () => {
    const { db, checking, card } = await setup();
    await recordPayment(db, { kind: "card", id: card.id, dueOn: "2026-12-15", paidOn: TODAY, amountCents: 15_000, fromAccountId: checking.id });
    expect((await dues(db)).find((d) => d.name === "Visa" && d.date === "2026-12-15")).toMatchObject({ amountCents: 25_000, paidCents: 15_000 });
    const d = await loadDashboard(db, "2026-12-12");
    expect(d.alerts.find((a) => a.kind === "statement_due")?.message).toContain("$250.00 left to pay");
  });

  it("an early payment, before the statement closed, is already in that statement: it isn't taken off twice", async () => {
    const { db, checking, card } = await setup();
    // Paid on Nov 15 toward Dec 15 (before the Nov 20 statement closed): the $400 statement already reflects it.
    await recordPayment(db, { kind: "card", id: card.id, dueOn: "2026-12-15", paidOn: "2026-11-15", amountCents: 10_000, fromAccountId: null });
    expect((await dues(db)).find((d) => d.name === "Visa" && d.date === "2026-12-15")!.amountCents).toBe(40_000);
    // A newer balance was entered after that day, so the card wasn't lowered again.
    expect(await latest(db, card.accountId)).toBe(50_000);
    expect(await latest(db, checking.id)).toBe(300_000);
  });

  it("a bank-synced balance after the day paid already includes the payment, and the message says so", async () => {
    const { db, checking, card } = await setup();
    await db.insert(balanceSnapshots).values({ accountId: checking.id, asOf: "2026-12-04", balanceCents: 260_000, source: "sync" });
    // Same-day sync: it predates a payment marked that day, so the payment still comes off it.
    await db.insert(balanceSnapshots).values({ accountId: card.accountId, asOf: TODAY, balanceCents: 50_000, source: "sync" });
    const { message } = await recordPayment(db, { kind: "card", id: card.id, dueOn: "2026-12-15", paidOn: "2026-12-03", amountCents: 40_000, fromAccountId: checking.id });
    expect(message).toContain("Checking wasn't changed: it uses your bank's newer balance from");
    expect(await latest(db, checking.id)).toBe(260_000);
    expect(await latest(db, card.accountId)).toBe(50_000); // the Dec 5 sync is after Dec 3, so kept

    const today = await recordPayment(db, { kind: "card", id: card.id, dueOn: "2027-01-15", paidOn: TODAY, amountCents: 5_000, fromAccountId: null });
    expect(today.message).not.toContain("wasn't changed");
    expect(await latest(db, card.accountId)).toBe(45_000);
  });

  it("paying next month's bill early marks that later date paid", async () => {
    const { db, checking } = await setup();
    const bill = (await addRecurring(db, { name: "Phone", kind: "bill", amountCents: 6_000, frequency: "monthly", nextChargeOn: "2026-12-10", paidWithAccountId: checking.id })).result;
    await recordPayment(db, { kind: "bill", id: bill.id, dueOn: "2026-12-10", paidOn: TODAY, amountCents: 6_000, fromAccountId: checking.id });
    await recordPayment(db, { kind: "bill", id: bill.id, dueOn: "2027-01-10", paidOn: TODAY, amountCents: 6_000, fromAccountId: checking.id });
    const phone = (await dues(db)).filter((d) => d.name === "Phone");
    expect(phone.find((d) => d.date === "2026-12-10")).toMatchObject({ amountCents: 0, paidCents: 6_000 });
    expect(phone.find((d) => d.date === "2027-01-10")).toMatchObject({ amountCents: 0, paidCents: 6_000 });
    expect(phone.find((d) => d.date === "2027-02-10")).toMatchObject({ amountCents: 6_000 });
    expect(await latest(db, checking.id)).toBe(288_000);
  });

  it("a loan payment pays the month's interest first; only the rest comes off what's owed", async () => {
    const { db, checking } = await setup();
    await addLoan(db, { name: "Car loan", loanType: "auto", balanceCents: 500_000, rate: 0.06, monthlyPaymentCents: 10_000, dueDay: 10, asOf: "2026-12-01" });
    const [loan] = await db.select().from(loans);
    await recordPayment(db, { kind: "loan", id: loan.id, dueOn: "2026-12-10", paidOn: TODAY, amountCents: 10_000, fromAccountId: checking.id });
    // $25.00 interest (6% / 12 on $5,000), so $75.00 of principal.
    expect(await latest(db, loan.accountId)).toBe(492_500);
    expect((await dues(db)).find((d) => d.name === "Car loan" && d.date === "2026-12-10")).toMatchObject({ amountCents: 0, paidCents: 10_000 });
  });

  it("leaves an account alone when its balance was entered after the day paid", async () => {
    const { db, checking, card } = await setup();
    await updateBalances(db, [{ accountId: checking.id, balanceCents: 250_000, asOf: "2026-12-06" }]);
    const { message } = await recordPayment(db, { kind: "card", id: card.id, dueOn: "2026-12-15", paidOn: TODAY, amountCents: 40_000, fromAccountId: checking.id });
    expect(await latest(db, checking.id)).toBe(250_000);
    expect(message).toContain("Checking wasn't changed");
    expect(await latest(db, card.accountId)).toBe(10_000);
  });

  it("a whole card at 0% paying its minimum: paying the minimum leaves nothing due that date", async () => {
    const db = await freshDb();
    const checking = (await addAccount(db, { name: "Checking", type: "checking", balanceCents: 300_000, asOf: "2026-12-01" })).result;
    await addIncome(db, { name: "Job", payFrequency: "biweekly", netPerPaycheckCents: 200_000, nextPayday: "2026-12-19" });
    await addCreditCard(db, {
      nickname: "Slate",
      last4: "2222",
      balanceCents: 300_000,
      statementBalanceCents: 300_000,
      creditLimitCents: 500_000,
      apr: 0.25,
      statementDay: 20,
      dueDay: 15,
      asOf: "2026-12-01",
      promotions: [{ kind: "intro_apr", endsOn: "2027-10-01", promoApr: 0 }],
    });
    const [card] = await db.select().from(creditCards);
    const due = (await dues(db)).find((d) => d.name === "Slate" && d.date === "2026-12-15")!;
    expect(due.amountCents).toBe(3_000); // 1% of $3,000, no interest at 0%
    await recordPayment(db, { kind: "card", id: card.id, dueOn: "2026-12-15", paidOn: TODAY, amountCents: 3_000, fromAccountId: checking.id });
    expect((await dues(db)).find((d) => d.name === "Slate" && d.date === "2026-12-15")).toMatchObject({ amountCents: 0, paidCents: 3_000 });
  });

  it("payments marked out of date order all come off checking", async () => {
    const { db, checking, card } = await setup();
    const bill = (await addRecurring(db, { name: "Phone", kind: "bill", amountCents: 6_000, frequency: "monthly", nextChargeOn: "2026-12-10", paidWithAccountId: checking.id })).result;
    await recordPayment(db, { kind: "card", id: card.id, dueOn: "2026-12-15", paidOn: TODAY, amountCents: 40_000, fromAccountId: checking.id });
    // Marked afterwards, but paid the day before: the app's own Dec 5 balance isn't one you entered.
    const { message } = await recordPayment(db, { kind: "bill", id: bill.id, dueOn: "2026-12-10", paidOn: "2026-12-04", amountCents: 6_000, fromAccountId: checking.id });
    expect(message).not.toContain("wasn't changed");
    expect(await latest(db, checking.id)).toBe(254_000);
  });

  it("paying a later card due date early doesn't lower the one before it", async () => {
    const { db, checking, card } = await setup();
    // $400 statement due Dec 15; $300 paid toward Jan 15 (balance $500 → $200).
    await recordPayment(db, { kind: "card", id: card.id, dueOn: "2027-01-15", paidOn: TODAY, amountCents: 30_000, fromAccountId: checking.id });
    const visa = (await dues(db)).filter((d) => d.name === "Visa");
    expect(visa.find((d) => d.date === "2026-12-15")!.amountCents).toBe(40_000);
    expect(visa.find((d) => d.date === "2027-01-15")!.paidCents).toBe(30_000);
  });

  it("a loan paid off by its last payment has nothing due after it", async () => {
    const { db, checking } = await setup();
    await addLoan(db, { name: "Small loan", loanType: "personal", balanceCents: 10_000, rate: 0, monthlyPaymentCents: 10_000, dueDay: 10, asOf: "2026-12-01" });
    const [loan] = await db.select().from(loans);
    await recordPayment(db, { kind: "loan", id: loan.id, dueOn: "2026-12-10", paidOn: TODAY, amountCents: 10_000, fromAccountId: checking.id });
    const rows = (await dues(db)).filter((d) => d.name === "Small loan");
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ date: "2026-12-10", amountCents: 0, paidCents: 10_000 });
  });

  it("a card with no statement: part of the minimum paid still leaves the reminder", async () => {
    const db = await freshDb();
    const checking = (await addAccount(db, { name: "Checking", type: "checking", balanceCents: 300_000, asOf: "2026-12-01" })).result;
    await addCreditCard(db, { nickname: "Store", last4: "3333", balanceCents: 200_000, creditLimitCents: 500_000, apr: 0.25, dueDay: 15, payStrategy: "minimum", asOf: "2026-12-01" });
    const [card] = await db.select().from(creditCards);
    await recordPayment(db, { kind: "card", id: card.id, dueOn: "2026-12-15", paidOn: TODAY, amountCents: 1_000, fromAccountId: checking.id });
    expect((await loadDashboard(db, "2026-12-12")).alerts.some((a) => a.kind === "payment_due")).toBe(true);
    await recordPayment(db, { kind: "card", id: card.id, dueOn: "2026-12-15", paidOn: TODAY, amountCents: 10_000, fromAccountId: checking.id });
    expect((await loadDashboard(db, "2026-12-12")).alerts.some((a) => a.kind === "payment_due")).toBe(false);
  });

  it("only takes payments from checking or savings", async () => {
    const { db, card } = await setup();
    await expect(recordPayment(db, { kind: "card", id: card.id, dueOn: "2026-12-15", paidOn: TODAY, amountCents: 1_000, fromAccountId: card.accountId })).rejects.toThrow("Paid from");
  });
});

describe("an extra payment added after the due date was paid", () => {
  // The extra's start date is worked out from the real "today": pin it to the plan's day.
  afterEach(() => vi.useRealTimers());
  const settings = (cardId: number, extra: number | null, recurring = true) => ({ cardId, statementDay: 20, dueDay: 15, payStrategy: "minimum" as const, extraPaymentCents: extra, extraRecurring: recurring });

  it("an every-month extra starts with the next due date; the one already paid stays paid", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: new Date(`${TODAY}T12:00:00`) });
    const { db, checking, card } = await setup();
    await updateCardSettings(db, settings(card.id, null));
    const min = (await dues(db)).find((d) => d.name === "Visa" && d.date === "2026-12-15")!.amountCents!;
    await recordPayment(db, { kind: "card", id: card.id, dueOn: "2026-12-15", paidOn: TODAY, amountCents: min, fromAccountId: checking.id });
    await updateCardSettings(db, settings(card.id, 6_000));
    const visa = (await dues(db)).filter((d) => d.name === "Visa");
    expect(visa.find((d) => d.date === "2026-12-15")).toMatchObject({ amountCents: 0, paidCents: min });
    expect(visa.find((d) => d.date === "2027-01-15")!.extraCents).toBe(6_000);
    // Saving the card again without changing the extra doesn't move it.
    await updateCardSettings(db, { ...settings(card.id, 6_000), autopay: true });
    expect((await db.select().from(creditCards))[0].extraPaymentFrom).toBe("2027-01-15");
  });

  it("a one-time extra goes with the next payment that isn't paid yet", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: new Date(`${TODAY}T12:00:00`) });
    const { db, checking, card } = await setup();
    await updateCardSettings(db, settings(card.id, null));
    const min = (await dues(db)).find((d) => d.name === "Visa" && d.date === "2026-12-15")!.amountCents!;
    await recordPayment(db, { kind: "card", id: card.id, dueOn: "2026-12-15", paidOn: TODAY, amountCents: min, fromAccountId: checking.id });
    await updateCardSettings(db, settings(card.id, 5_000, false));
    const visa = (await dues(db)).filter((d) => d.name === "Visa");
    expect(visa.find((d) => d.date === "2026-12-15")!.amountCents).toBe(0);
    expect(visa.find((d) => d.date === "2027-01-15")!.extraCents).toBe(5_000);
    expect(visa.find((d) => d.date === "2027-02-15")!.extraCents).toBeUndefined();
  });

  it("an extra set before paying is still part of that payment", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: new Date(`${TODAY}T12:00:00`) });
    const { db, card } = await setup();
    await updateCardSettings(db, settings(card.id, 6_000));
    expect((await dues(db)).find((d) => d.name === "Visa" && d.date === "2026-12-15")!.extraCents).toBe(6_000);
  });
});
