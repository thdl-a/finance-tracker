import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import type { DB } from "@/db/client";
import { closeAllConnections } from "@/db/client";
import { creditCards, incomeChanges, incomeSources } from "@/db/schema";
import { revertBatch } from "@/db/history";
import { createProfile, openProfileDb } from "@/profiles";
import { paycheckOn, regularNetOn, type PlanIncome } from "@/core/plan";
import { rewardsValueCents, scoreBand, scoreTrend } from "@/core/credit";
import { addCreditCard, addIncome, addRetirementAccount, updateCreditCard } from "./setup";
import { currentNetCents, loadPlanInput, removeIncomeChange, setIncomeChange, upcomingPaychecks } from "./plan";
import { loadRetirement } from "./retirement";
import { loadDashboard } from "./dashboard";
import { addCreditScore, deleteCreditScore, loadCreditScores, setRewardsBalance } from "./credit";

describe("raises in the plan", () => {
  const job: PlanIncome = {
    name: "Job",
    netPerPaycheckCents: 200_000,
    payFrequency: "biweekly",
    nextPayday: "2026-12-11",
    paydayShift: "none",
    changes: [
      { effectiveOn: "2027-01-08", netPerPaycheckCents: 210_000, note: "3% raise" },
      { effectiveOn: "2027-07-09", netPerPaycheckCents: 220_000 },
    ],
  };
  it("uses the latest change on or before each payday", () => {
    expect(regularNetOn(job, "2026-12-25")).toBe(200_000);
    expect(regularNetOn(job, "2027-01-08")).toBe(210_000);
    expect(regularNetOn(job, "2027-03-05")).toBe(210_000);
    expect(regularNetOn(job, "2027-07-09")).toBe(220_000);
  });
  it("labels the first paycheck with the new amount; one-time amounts still win", () => {
    expect(paycheckOn(job, "2027-01-08")).toMatchObject({ amountCents: 210_000, regularCents: 210_000, note: "new amount from this paycheck (3% raise)" });
    expect(paycheckOn(job, "2027-01-22").note).toBeUndefined();
    expect(paycheckOn({ ...job, adjustments: [{ payDate: "2027-01-08", netCents: 50_000 }] }, "2027-01-08").amountCents).toBe(50_000);
  });
});

describe("credit score and rewards math", () => {
  it("names the range", () => {
    expect(scoreBand(579).label).toBe("Poor");
    expect(scoreBand(580).label).toBe("Fair");
    expect(scoreBand(700).label).toBe("Good");
    expect(scoreBand(745).label).toBe("Very good");
    expect(scoreBand(812).label).toBe("Exceptional");
  });
  it("compares with the last score from the same bureau and model", () => {
    const t = scoreTrend([
      { id: 1, checkedOn: "2026-10-01", score: 700, bureau: "transunion", model: "vantage" },
      { id: 2, checkedOn: "2026-11-01", score: 690, bureau: "experian", model: "fico" },
      { id: 3, checkedOn: "2026-12-01", score: 712, bureau: "transunion", model: "vantage" },
    ]);
    expect(t).toMatchObject({ latest: { id: 3 }, previous: { id: 1 }, change: 12, label: "Good" });
    expect(scoreTrend([])).toBeNull();
  });
  it("values points", () => {
    expect(rewardsValueCents(12_345, 1)).toBe(12_345);
    expect(rewardsValueCents(50_000, 1.25)).toBe(62_500);
  });
});

let dir: string;
let db: DB;

beforeAll(async () => {
  dir = mkdtempSync(path.join(tmpdir(), "finance-phase3-"));
  process.env.DATA_DIR = dir;
  db = (await openProfileDb((await createProfile({ name: "Phase3" })).id)).db;
});
afterAll(async () => {
  await closeAllConnections();
  rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
});

describe("card open date, yearly fee and rewards balance", () => {
  it("saves on add and edit, alerts before the fee, and undoes", async () => {
    const { result: card } = await addCreditCard(db, {
      last4: "4321",
      nickname: "Travel card",
      balanceCents: 0,
      creditLimitCents: 500_000,
      apr: 0.24,
      openedOn: "2022-01-18",
      annualFeeCents: 9_500,
    });
    expect(card).toMatchObject({ openedOn: "2022-01-18", annualFeeCents: 9_500, annualFeeMonth: null });
    // Fee month defaults to January (the open month): within 45 days of Dec 5.
    let d = await loadDashboard(db, "2026-12-05");
    expect(d.alerts.find((a) => a.kind === "annual_fee")?.message).toContain("$95.00 yearly fee is charged in January 2027");

    await updateCreditCard(db, card.id, { last4: "4321", nickname: "Travel card", balanceCents: 0, creditLimitCents: 500_000, apr: 0.24, openedOn: "2022-01-18", annualFeeMonth: 6, annualFeeCents: 9_500 });
    d = await loadDashboard(db, "2026-12-05");
    expect(d.alerts.some((a) => a.kind === "annual_fee")).toBe(false);

    const { batchId } = await setRewardsBalance(db, card.id, 12_345, "2026-12-05");
    let [row] = await db.select().from(creditCards).where(eq(creditCards.id, card.id));
    expect(row).toMatchObject({ rewardsBalance: 12_345, rewardsAsOf: "2026-12-05", annualFeeMonth: 6 });
    await revertBatch(db, batchId);
    [row] = await db.select().from(creditCards).where(eq(creditCards.id, card.id));
    expect(row.rewardsBalance).toBeNull();
    await expect(setRewardsBalance(db, card.id, -5)).rejects.toThrow("0 or more");
  });
});

describe("401(k) vesting", () => {
  it("shows what's yours and alerts before the next step", async () => {
    await addRetirementAccount(db, {
      kind: "401k",
      name: "Vanguard 401(k)",
      balanceCents: 2_000_000,
      vestingSchedule: "graded",
      vestingYears: 5,
      vestingStartDate: "2024-01-15",
      employerBalanceCents: 500_000,
    });
    const r = await loadRetirement(db, String, "2026-12-05");
    expect(r.k401[0].vesting).toMatchObject({ vestedCents: 200_000, unvestedCents: 300_000, next: { on: "2027-01-15" }, manual: false });
    const d = await loadDashboard(db, "2026-12-05");
    expect(d.alerts.find((a) => a.kind === "vesting")?.message).toContain("on Jan 15, 2027 you'll own 60%");
    await expect(addRetirementAccount(db, { kind: "401k", name: "Old job", balanceCents: 0, vestingSchedule: "cliff" })).rejects.toThrow();
  });
});

describe("raises and irregular pay", () => {
  it("uses the new amount from its payday on, everywhere", async () => {
    const { result: inc } = await addIncome(db, { name: "Acme", payFrequency: "biweekly", netPerPaycheckCents: 200_000, grossAnnualCents: 7_000_000, nextPayday: "2026-12-11", paydayShift: "none", irregular: true });
    await setIncomeChange(db, { incomeSourceId: inc.id, effectiveOn: "2026-12-25", netPerPaycheckCents: 210_000, grossAnnualCents: 7_350_000, note: "raise" });
    const checks = await upcomingPaychecks(db, inc.id, "2026-12-05", 3);
    expect(checks.map((c) => c.amountCents)).toEqual([200_000, 210_000, 210_000]);

    const [row] = await db.select().from(incomeSources).where(eq(incomeSources.id, inc.id));
    const changes = await db.select().from(incomeChanges);
    expect(currentNetCents(row, changes, "2026-12-24")).toBe(200_000);
    expect(currentNetCents(row, changes, "2027-01-01")).toBe(210_000);

    // The 401(k) uses the raised pay before taxes once the raise has started.
    expect((await loadRetirement(db, String, "2026-12-05")).grossAnnualCents).toBe(7_000_000);
    expect((await loadRetirement(db, String, "2027-01-01")).grossAnnualCents).toBe(7_350_000);

    const plan = await loadPlanInput(db, { today: "2026-12-05" });
    expect(plan.notes?.some((n) => n.includes("Your pay from Acme changes from paycheck to paycheck"))).toBe(true);

    // Saving the same date again replaces it; removing it goes back to the usual amount.
    const { result: again } = await setIncomeChange(db, { incomeSourceId: inc.id, effectiveOn: "2026-12-25", netPerPaycheckCents: 215_000 });
    expect((await upcomingPaychecks(db, inc.id, "2026-12-05", 2))[1].amountCents).toBe(215_000);
    await removeIncomeChange(db, again.id);
    expect((await upcomingPaychecks(db, inc.id, "2026-12-05", 2))[1].amountCents).toBe(200_000);
  });
});

describe("credit scores", () => {
  it("adds, shows the change, removes", async () => {
    await addCreditScore(db, { checkedOn: "2026-10-01", score: 700, bureau: "transunion", model: "vantage" });
    const { result: latest } = await addCreditScore(db, { checkedOn: "2026-12-01", score: 712, bureau: "transunion", model: "vantage", source: "Card app" });
    let s = await loadCreditScores(db);
    expect(s.rows).toHaveLength(2);
    expect(s.trend).toMatchObject({ change: 12, label: "Good" });
    await deleteCreditScore(db, latest.id);
    s = await loadCreditScores(db);
    expect(s.trend).toMatchObject({ latest: { score: 700 }, change: null });
    await expect(addCreditScore(db, { checkedOn: "2026-12-01", score: 200 })).rejects.toThrow();
    await expect(addCreditScore(db, { checkedOn: "2999-01-01", score: 700 })).rejects.toThrow("future");
  });
});
