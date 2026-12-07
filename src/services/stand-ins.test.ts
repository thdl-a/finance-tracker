/**
 * A plan with values the user chose to add later (nullable columns): card APR and limit, loan rate and
 * payment, bill amount. The plan must still build, leave out what it can't know, and say so.
 */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { closeAllConnections, type DB } from "@/db/client";
import { creditCards, loans, recurringExpenses } from "@/db/schema";
import { STAND_IN_CARD_APR } from "@/core/stand-ins";
import { createProfile, openProfileDb } from "@/profiles";
import { loadDashboard } from "./dashboard";
import { buildDebts } from "./debt";
import { loadOverview } from "./overview";
import { loadPlan, loadPlanInput } from "./plan";
import { addAccount, addCreditCard, addIncome, addLoan, addRecurring } from "./setup";

const TODAY = "2026-12-07";
let dir: string;
let db: DB;

beforeAll(async () => {
  dir = mkdtempSync(path.join(tmpdir(), "finance-standins-"));
  process.env.DATA_DIR = dir;
  db = (await openProfileDb((await createProfile({ name: "Stand-ins" })).id)).db;

  const { result: checking } = await addAccount(db, { name: "Checking", type: "checking", balanceCents: 400_000, asOf: TODAY });
  await addIncome(db, { name: "Job", payFrequency: "biweekly", netPerPaycheckCents: 200_000, nextPayday: "2026-12-12", depositAccountId: checking.id });
  const { result: card } = await addCreditCard(db, { nickname: "Freedom", last4: "1234", balanceCents: 80_000, creditLimitCents: 500_000, apr: 0.2, dueDay: 20, asOf: TODAY });
  const { result: loan } = await addLoan(db, { name: "Car loan", loanType: "auto", balanceCents: 900_000, rate: 0.06, monthlyPaymentCents: 30_000, dueDay: 10, asOf: TODAY });
  const { result: bill } = await addRecurring(db, { name: "Phone", kind: "bill", amountCents: 6_000, nextChargeOn: "2026-12-15", paidWithAccountId: checking.id });
  await addRecurring(db, { name: "Internet", kind: "bill", amountCents: 7_000, nextChargeOn: "2026-12-18", paidWithAccountId: checking.id });

  // "Add later": the values are left empty.
  // Paying the minimum, so the card carries debt (Automatic would pay it in full: spending, not debt).
  await db.update(creditCards).set({ apr: null, creditLimitCents: null, payStrategy: "minimum" }).where(eq(creditCards.id, card.id));
  await db.update(loans).set({ rate: null, monthlyPaymentCents: null }).where(eq(loans.id, loan.id));
  await db.update(recurringExpenses).set({ amountCents: null }).where(eq(recurringExpenses.id, bill.id));
});

afterAll(async () => {
  await closeAllConnections();
  rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
});

describe("plan with values added later", () => {
  it("says what it leaves out or estimates", async () => {
    const input = await loadPlanInput(db, { today: TODAY });
    expect(input.notes).toEqual(
      expect.arrayContaining([
        "Add the monthly payment for Car loan. Until then it isn't in what you must pay.",
        "Add the amount for Phone. Until then it isn't counted.",
        expect.stringContaining("no interest rate yet for Freedom"),
        expect.stringContaining("No credit limit yet for Freedom"),
      ]),
    );
  });

  it("leaves the unpriced bill and the loan without a payment out of what you must pay", async () => {
    const input = await loadPlanInput(db, { today: TODAY });
    const names = input.scheduled.map((s) => s.name);
    expect(names).toContain("Internet");
    expect(names).not.toContain("Phone");
    expect(names).not.toContain("Car loan");
    expect(input.bills.map((b) => b.name)).toEqual(["Internet"]);
    // The card is still scheduled, with a minimum worked out from the stand-in APR.
    const card = input.scheduled.find((s) => s.kind === "card");
    expect(card?.minimumCents).toBeGreaterThan(0);
  });

  it("debts: the card uses the stand-in APR, the loan gets no extra and no minimum", async () => {
    const debts = buildDebts(await loadOverview(db, TODAY), TODAY);
    const card = debts.find((d) => d.kind === "card")!;
    expect(card.apr).toBe(STAND_IN_CARD_APR);
    expect(card.notes.join(" ")).toContain("Interest rate not added yet");
    const loan = debts.find((d) => d.kind === "loan")!;
    expect(loan).toMatchObject({ apr: 0, minPaymentCents: 0, extraPaymentCents: 0, noExtra: true });
    expect(loan.notes.join(" ")).toContain("Monthly payment not added yet");
  });

  it("the whole plan and the dashboard still build", async () => {
    const plan = await loadPlan(db, "paycheck", { today: TODAY });
    expect(plan).toBeTruthy();
    const d = await loadDashboard(db, TODAY);
    expect(d.utilization.cardsWithoutLimit).toBe(1);
    expect(d.utilization.totalLimitCents).toBe(0);
    expect(d.alerts.some((a) => a.kind === "utilization")).toBe(false);
    const card = d.cards[0];
    expect(card).toMatchObject({ apr: STAND_IN_CARD_APR, aprEstimated: true, creditLimitCents: null });
  });
});
