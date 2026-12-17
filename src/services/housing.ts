/**
 * Housing (rent or own). One optional row per profile; saving it also keeps the matching recurring
 * bills and (for owners) a home-value asset account in sync. Idempotent: re-saving updates rows
 * (found by name) instead of duplicating them. Writes go through change history.
 */
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import type { DB } from "@/db/client";
import { recordChanges, type Recorder } from "@/db/history";
import { accounts, balanceSnapshots, housing, incomeChanges, incomeSources, loans, recurringExpenses } from "@/db/schema";
import { regularNetOn } from "@/core/plan";
import { monthlyCashFlow } from "@/core/cashflow";
import { daysBetween, monthlyEquivalent, today as todayFn, type ISODate } from "@/core/dates";
import { latestBalances } from "@/core/networth";
import { addLoan, dropFilledSkips } from "./setup";

const nonNeg = z.number().int().min(0);
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const opt = <T extends z.ZodType>(t: T) => t.nullish().transform((v) => v ?? null);

export const NewMortgage = z.object({
  name: z.string().trim().min(1).max(80).default("Mortgage"),
  institution: opt(z.string().trim().max(80)),
  balanceCents: nonNeg,
  /** null = add later, on the loan (as for any loan). */
  rate: z.number().min(0).max(1).nullable(),
  monthlyPaymentCents: nonNeg.nullable(),
  termMonths: opt(z.number().int().positive()),
});

export const HousingInput = z.discriminatedUnion("mode", [
  z.object({
    mode: z.literal("rent"),
    /** null = add later (no Rent bill until it's known). */
    monthlyRentCents: nonNeg.nullable(),
    rentersInsuranceMonthlyCents: opt(nonNeg),
    leaseEndsOn: opt(isoDate),
    paidWithAccountId: opt(z.number().int()),
  }),
  z.object({
    mode: z.literal("own"),
    /** Link an existing mortgage loan, or give `newMortgage` to create one (only if none is linked yet). */
    mortgageLoanId: opt(z.number().int()),
    newMortgage: opt(NewMortgage),
    escrowMonthlyCents: opt(nonNeg),
    propertyTaxAnnualCents: opt(nonNeg),
    homeInsuranceAnnualCents: opt(nonNeg),
    hoaMonthlyCents: opt(nonNeg),
    /** Estimated home value: creates/updates an asset account with a balance snapshot. */
    homeValueCents: opt(nonNeg),
    homeValueAccountId: opt(z.number().int()),
    paidWithAccountId: opt(z.number().int()),
  }),
]);
export type HousingInput = z.input<typeof HousingInput>;

type Frequency = "monthly" | "annual";
const BILL_NAMES = {
  rent: "Rent",
  rentersInsurance: "Renter's insurance",
  escrow: "Mortgage escrow",
  hoa: "HOA dues",
  propertyTax: "Property tax",
  homeInsurance: "Home insurance",
} as const;

async function syncBills(
  rec: Recorder,
  existing: (typeof recurringExpenses.$inferSelect)[],
  desired: Map<string, { amountCents: number; frequency: Frequency; category: string }>,
  paidWithAccountId: number | null,
  /** Bills the saved housing answers made or took over. Only these are removed when their field is cleared. */
  owned: ReadonlySet<string>,
) {
  for (const name of Object.values(BILL_NAMES)) {
    const row = existing.find((r) => r.name === name);
    const want = desired.get(name);
    if (want && want.amountCents > 0) {
      // Same cost a month as before: a bill paid twice a month (say) stays that way.
      const same = row?.amountCents != null && monthlyEquivalent(row.amountCents, row.frequency) === monthlyEquivalent(want.amountCents, want.frequency);
      const values = { ...want, ...(same ? { amountCents: row!.amountCents, frequency: row!.frequency } : {}), kind: "bill" as const, paidWithAccountId, active: true };
      if (row) await rec.update(recurringExpenses, row.id, values);
      else await rec.insert(recurringExpenses, { name, ...values });
    } else if (row && owned.has(name)) {
      await rec.delete(recurringExpenses, row.id); // no longer applies (e.g. switched rent → own)
    }
  }
}

export async function saveHousing(db: DB, input: HousingInput) {
  const v = HousingInput.parse(input);
  const [current] = await db.select().from(housing).limit(1);
  const todayIso = todayFn();

  // Mortgage: only created when none is linked, so re-saving never duplicates the loan.
  let mortgageLoanId: number | null = null;
  if (v.mode === "own") {
    mortgageLoanId = v.mortgageLoanId ?? current?.mortgageLoanId ?? null;
    if (v.mortgageLoanId == null && !current?.mortgageLoanId && v.newMortgage) {
      const m = v.newMortgage;
      const { result } = await addLoan(db, {
        name: m.name,
        institution: m.institution,
        loanType: "mortgage",
        balanceCents: m.balanceCents,
        rate: m.rate,
        monthlyPaymentCents: m.monthlyPaymentCents,
        termMonths: m.termMonths,
        dueDay: 1,
      });
      mortgageLoanId = result.id;
    }
  }

  // Read everything before the write transaction opens.
  const existingBills = await db.select().from(recurringExpenses).where(eq(recurringExpenses.kind, "bill"));
  const homeAccountId = v.mode === "own" ? (v.homeValueAccountId ?? current?.homeValueAccountId ?? null) : null;
  const homeSnaps = homeAccountId ? await db.select().from(balanceSnapshots).where(eq(balanceSnapshots.accountId, homeAccountId)) : [];

  const owned = new Set<string>(
    (
      [
        [current?.monthlyRentCents, BILL_NAMES.rent],
        [current?.rentersInsuranceMonthlyCents, BILL_NAMES.rentersInsurance],
        [current?.escrowMonthlyCents, BILL_NAMES.escrow],
        [current?.hoaMonthlyCents, BILL_NAMES.hoa],
        [current?.propertyTaxAnnualCents, BILL_NAMES.propertyTax],
        [current?.homeInsuranceAnnualCents, BILL_NAMES.homeInsurance],
      ] as const
    ).flatMap(([cents, name]) => (cents != null ? [name] : [])),
  );

  const label = v.mode === "rent" ? "Saved housing: renting" : "Saved housing: own";
  return recordChanges(db, label, async (rec) => {
    const bills = new Map<string, { amountCents: number; frequency: Frequency; category: string }>();
    let row: Omit<typeof housing.$inferInsert, "id" | "createdAt">;

    if (v.mode === "rent") {
      if (v.monthlyRentCents != null) bills.set(BILL_NAMES.rent, { amountCents: v.monthlyRentCents, frequency: "monthly", category: "housing" });
      if (v.rentersInsuranceMonthlyCents) bills.set(BILL_NAMES.rentersInsurance, { amountCents: v.rentersInsuranceMonthlyCents, frequency: "monthly", category: "insurance" });
      row = {
        mode: "rent",
        monthlyRentCents: v.monthlyRentCents,
        rentersInsuranceMonthlyCents: v.rentersInsuranceMonthlyCents,
        leaseEndsOn: v.leaseEndsOn,
        paidWithAccountId: v.paidWithAccountId,
        mortgageLoanId: null,
        escrowMonthlyCents: null,
        propertyTaxAnnualCents: null,
        homeInsuranceAnnualCents: null,
        hoaMonthlyCents: null,
        homeValueAccountId: null,
      };
      await syncBills(rec, existingBills, bills, v.paidWithAccountId, owned);
    } else {
      const inEscrow = (v.escrowMonthlyCents ?? 0) > 0;
      if (v.escrowMonthlyCents) bills.set(BILL_NAMES.escrow, { amountCents: v.escrowMonthlyCents, frequency: "monthly", category: "housing" });
      if (v.hoaMonthlyCents) bills.set(BILL_NAMES.hoa, { amountCents: v.hoaMonthlyCents, frequency: "monthly", category: "housing" });
      // Tax and insurance are separate bills only when not paid through escrow (stored annually).
      if (!inEscrow && v.propertyTaxAnnualCents) bills.set(BILL_NAMES.propertyTax, { amountCents: v.propertyTaxAnnualCents, frequency: "annual", category: "housing" });
      if (!inEscrow && v.homeInsuranceAnnualCents) bills.set(BILL_NAMES.homeInsurance, { amountCents: v.homeInsuranceAnnualCents, frequency: "annual", category: "insurance" });
      await syncBills(rec, existingBills, bills, v.paidWithAccountId, owned);

      // Home value asset account (append-only snapshots).
      let homeValueAccountId = homeAccountId;
      if (v.homeValueCents != null) {
        if (homeValueAccountId == null) {
          const a = await rec.insert(accounts, { name: "Home", type: "asset" });
          homeValueAccountId = a.id;
        }
        if (latestBalances(homeSnaps).get(homeValueAccountId)?.balanceCents !== v.homeValueCents) {
          await rec.insert(balanceSnapshots, { accountId: homeValueAccountId, asOf: todayIso, balanceCents: v.homeValueCents });
        }
      }
      row = {
        mode: "own",
        monthlyRentCents: null,
        rentersInsuranceMonthlyCents: null,
        leaseEndsOn: null,
        paidWithAccountId: v.paidWithAccountId ?? null,
        mortgageLoanId,
        escrowMonthlyCents: v.escrowMonthlyCents,
        propertyTaxAnnualCents: v.propertyTaxAnnualCents,
        homeInsuranceAnnualCents: v.homeInsuranceAnnualCents,
        hoaMonthlyCents: v.hoaMonthlyCents,
        homeValueAccountId,
      };
    }
    const saved = current ? await rec.update(housing, current.id, row) : await rec.insert(housing, row);
    // A skipped field that now has a value is reminded again if it's ever cleared.
    await dropFilledSkips(rec, "housing", saved.id);
    return saved;
  });
}

/** Housing row plus monthly cost and share of take-home pay. `null` when housing isn't set up. */
export async function loadHousing(db: DB, today: ISODate = todayFn()) {
  const [row] = await db.select().from(housing).limit(1);
  if (!row) return null;
  const [income, loan, changes] = await Promise.all([
    db.select().from(incomeSources).where(eq(incomeSources.active, true)),
    row.mortgageLoanId ? db.select().from(loans).where(eq(loans.id, row.mortgageLoanId)) : Promise.resolve([]),
    db.select().from(incomeChanges),
  ]);

  let monthlyCostCents: number;
  if (row.mode === "rent") {
    monthlyCostCents = (row.monthlyRentCents ?? 0) + (row.rentersInsuranceMonthlyCents ?? 0);
  } else {
    const escrow = row.escrowMonthlyCents ?? 0;
    monthlyCostCents =
      (loan[0]?.monthlyPaymentCents ?? 0) +
      escrow +
      (row.hoaMonthlyCents ?? 0) +
      (escrow > 0 ? 0 : monthlyEquivalent(row.propertyTaxAnnualCents ?? 0, "annual") + monthlyEquivalent(row.homeInsuranceAnnualCents ?? 0, "annual"));
  }

  const takeHomeMonthlyCents = monthlyCashFlow({
    income: income
      .filter((i) => i.netPerPaycheckCents != null)
      .map((i) => ({
        // After any raise that has already started.
        netPerPaycheckCents: regularNetOn({ netPerPaycheckCents: i.netPerPaycheckCents!, changes: changes.filter((c) => c.incomeSourceId === i.id) }, today),
        payFrequency: i.payFrequency,
      })),
    recurring: [],
    debtPaymentsCents: 0,
  }).incomeCents;

  return {
    row,
    monthlyCostCents,
    takeHomeMonthlyCents,
    pctOfTakeHome: takeHomeMonthlyCents > 0 ? monthlyCostCents / takeHomeMonthlyCents : null,
    /** Days until the lease ends (negative = already ended); null when owning / not set. */
    leaseDaysLeft: row.mode === "rent" && row.leaseEndsOn ? daysBetween(today, row.leaseEndsOn) : null,
  };
}
export type HousingData = NonNullable<Awaited<ReturnType<typeof loadHousing>>>;

/** Mortgage-type loans available to link. */
export async function mortgageLoans(db: DB) {
  const rows = await db
    .select({ id: loans.id, name: accounts.name })
    .from(loans)
    .innerJoin(accounts, eq(accounts.id, loans.accountId))
    .where(and(eq(loans.loanType, "mortgage"), eq(accounts.archived, false)));
  return rows;
}
