/** Retirement: 401(k) match/limits, Roth IRA goal feasibility, and IRA contributions by tax year. */
import { eq } from "drizzle-orm";
import { z } from "zod";
import type { DB } from "@/db/client";
import { recordChanges } from "@/db/history";
import { accounts, FILING_STATUSES, incomeChanges, iraContributions, retirementSettings, rothEligibility as rothEligibilityTable, rothPhaseouts, yearlyLimits } from "@/db/schema";
import { catchUpEligibility, openIraTaxYears, contributionRoom, employerMatchAnnualCents, matchGap, rothEligibility, rothGoalCheck, vestingStatus, type VestingStatus } from "@/core/retirement";
import { monthsBetween, PERIODS_PER_YEAR, today, type Frequency } from "@/core/dates";
import { loadOverview } from "./overview";

export type LimitKind = "401k_employee" | "401k_catchup" | "401k_catchup_60_63" | "ira" | "ira_catchup" | "hsa_self" | "hsa_family";
export interface LimitRow {
  year: number;
  kind: string;
  amountCents: number;
}

export interface ResolvedLimit {
  amountCents: number | null;
  /** Year the amount actually comes from (may be older than requested). */
  year: number | null;
  /** Visible note when the requested year isn't entered yet. */
  note: string | null;
}

/** Limit for `kind` in `year`; falls back to the latest earlier known year (else latest overall) with a note. */
export function resolveLimit(rows: LimitRow[], kind: LimitKind, year: number): ResolvedLimit {
  const ofKind = rows.filter((r) => r.kind === kind);
  const exact = ofKind.find((r) => r.year === year);
  if (exact) return { amountCents: exact.amountCents, year, note: null };
  if (ofKind.length === 0) return { amountCents: null, year: null, note: `No ${kind} limit entered yet` };
  const earlier = ofKind.filter((r) => r.year < year);
  const pool = earlier.length ? earlier : ofKind;
  const best = pool.reduce((a, b) => (b.year > a.year ? b : a));
  return { amountCents: best.amountCents, year: best.year, note: `${year} limits not entered yet, using ${best.year}` };
}

export function annualFromPct(grossAnnualCents: number, pct: number | null | undefined): number {
  return Math.round(grossAnnualCents * (pct ?? 0));
}

export interface Plan401k {
  employeePct: number;
  employeeAnnualCents: number;
  employerMatchCents: number;
  missedMatchCents: number;
  fullMatch: boolean;
  pctForFullMatch: number;
  roomLeftCents: number | null;
  overLimit: boolean;
  /** Match-gap sentence, or null when there's no match configured / nothing missed. */
  message: string | null;
}

export function plan401k(input: {
  grossAnnualCents: number;
  traditionalPct: number | null;
  rothPct: number | null;
  matchRate: number | null;
  matchUpToPct: number | null;
  limitCents: number | null;
  fmt: (cents: number) => string;
}): Plan401k {
  const pct = (input.traditionalPct ?? 0) + (input.rothPct ?? 0);
  const employeeAnnualCents = annualFromPct(input.grossAnnualCents, pct);
  const rate = input.matchRate ?? 0;
  const upTo = input.matchUpToPct ?? 0;
  const employerMatchCents = employerMatchAnnualCents(input.grossAnnualCents, pct, rate, upTo);
  const gap = matchGap(input.grossAnnualCents, pct, rate, upTo);
  const hasMatch = rate > 0 && upTo > 0;
  const message =
    hasMatch && !gap.fullMatch
      ? `You're missing free employer money: ${input.fmt(gap.missedMatchCents)}/yr. Put in ${+(upTo * 100).toFixed(2)}% to get it all.`
      : null;
  return {
    employeePct: pct,
    employeeAnnualCents,
    employerMatchCents,
    missedMatchCents: hasMatch ? gap.missedMatchCents : 0,
    fullMatch: !hasMatch || gap.fullMatch,
    pctForFullMatch: upTo,
    roomLeftCents: input.limitCents == null ? null : contributionRoom(input.limitCents, employeeAnnualCents),
    overLimit: input.limitCents != null && employeeAnnualCents > input.limitCents,
    message,
  };
}

export interface RothPlan {
  limitCents: number | null;
  contributedCents: number;
  roomLeftCents: number | null;
  goal: null | (ReturnType<typeof rothGoalCheck> & { monthsToGoal: number; progress: number });
}

export function planRoth(input: {
  balanceCents: number;
  contributedThisYearCents: number | null;
  limitCents: number | null;
  goalCents: number | null;
  goalDate: string | null;
  expectedReturn: number;
  now: string;
}): RothPlan {
  const contributed = input.contributedThisYearCents ?? 0;
  const roomLeftCents = input.limitCents == null ? null : contributionRoom(input.limitCents, contributed);
  let goal: RothPlan["goal"] = null;
  if (input.goalCents && input.goalDate && input.limitCents != null) {
    const monthsToGoal = Math.max(0, monthsBetween(input.now, input.goalDate));
    const monthsLeftThisYear = 12 - Number(input.now.slice(5, 7)) + 1;
    const check = rothGoalCheck({
      startCents: input.balanceCents,
      goalCents: input.goalCents,
      annualReturn: input.expectedReturn,
      months: monthsToGoal,
      annualLimitCents: input.limitCents,
      contributedThisYearCents: contributed,
      monthsLeftThisYear,
    });
    goal = { ...check, monthsToGoal, progress: Math.min(1, input.balanceCents / input.goalCents) };
  }
  return { limitCents: input.limitCents, contributedCents: contributed, roomLeftCents, goal };
}

type SettingsRow = typeof retirementSettings.$inferSelect;

/**
 * How much of a 401(k)'s employer money is yours: from the vesting schedule, else from the vested %
 * entered by hand. null when neither is set.
 */
export function vestingFor(r: SettingsRow, now: string): (VestingStatus & { manual: boolean }) | null {
  if (r.vestingSchedule) {
    const st = vestingStatus({ schedule: r.vestingSchedule, years: r.vestingYears, startDate: r.vestingStartDate, employerBalanceCents: r.employerBalanceCents, today: now });
    return st ? { ...st, manual: false } : null;
  }
  if (r.vestedPct == null) return null;
  const bal = r.employerBalanceCents;
  const vested = bal == null ? null : Math.round(bal * r.vestedPct);
  return { vestedPct: r.vestedPct, years: 0, next: null, fullOn: null, vestedCents: vested, unvestedCents: bal == null ? null : bal - vested!, manual: true };
}

/** Base limit plus the catch-up the person qualifies for this year (if that limit is known). */
function withCatchUp(base: ResolvedLimit, catchUp: ResolvedLimit | null): ResolvedLimit & { baseCents: number | null; catchUpCents: number } {
  const extra = catchUp?.amountCents ?? 0;
  return {
    ...base,
    baseCents: base.amountCents,
    catchUpCents: base.amountCents == null ? 0 : extra,
    amountCents: base.amountCents == null ? null : base.amountCents + extra,
  };
}

export async function loadRetirement(
  db: DB,
  fmt: (cents: number) => string,
  now = today(),
  opts: { birthYear?: number | null } = {},
) {
  const [ov, limitRows, contribRows, eligRows, phaseoutRows, payChanges] = await Promise.all([
    loadOverview(db),
    db.select().from(yearlyLimits),
    db.select().from(iraContributions),
    db.select().from(rothEligibilityTable),
    db.select().from(rothPhaseouts),
    db.select().from(incomeChanges),
  ]);
  const year = Number(now.slice(0, 4));
  const catchUp = catchUpEligibility(opts.birthYear, year);
  const k401CatchUpKind = catchUp.k401 === "super" ? "401k_catchup_60_63" : catchUp.k401 === "standard" ? "401k_catchup" : null;
  const limit401k = withCatchUp(resolveLimit(limitRows, "401k_employee", year), k401CatchUpKind ? resolveLimit(limitRows, k401CatchUpKind, year) : null);
  const limitIra = withCatchUp(resolveLimit(limitRows, "ira", year), catchUp.ira ? resolveLimit(limitRows, "ira_catchup", year) : null);
  const activeIncome = ov.income.filter((i) => i.active);
  // Pay before taxes after the latest raise that has started (when the raise included it).
  const grossNow = (i: (typeof activeIncome)[number]) =>
    payChanges
      .filter((c) => c.incomeSourceId === i.id && c.effectiveOn <= now && c.grossAnnualCents != null)
      .sort((a, b) => b.effectiveOn.localeCompare(a.effectiveOn))[0]?.grossAnnualCents ?? i.grossAnnualCents ?? 0;
  const grossAnnualCents = activeIncome.reduce((s, i) => s + grossNow(i), 0);
  // If pct isn't set, derive from per-paycheck payroll deductions.
  const paycheckPct = (kind: "pretax401kCents" | "roth401kCents") =>
    grossAnnualCents > 0
      ? activeIncome.reduce((s, i) => s + (i[kind] ?? 0) * PERIODS_PER_YEAR[i.payFrequency as Frequency], 0) / grossAnnualCents
      : 0;

  const k401 = ov.retirement
    .filter((r) => r.account.type === "401k")
    .map((r) => {
      const traditionalPct = r.traditionalPct ?? (r.rothPct == null ? paycheckPct("pretax401kCents") : null);
      const rothPct = r.rothPct ?? (r.traditionalPct == null ? paycheckPct("roth401kCents") : null);
      return {
        account: r.account,
        traditionalPct,
        rothPct,
        vesting: vestingFor(r, now),
        plan: plan401k({
          grossAnnualCents,
          traditionalPct,
          rothPct,
          matchRate: r.matchRate,
          matchUpToPct: r.matchUpToPct,
          limitCents: limit401k.amountCents,
          fmt,
        }),
        monthlyTotalCents: 0,
      };
    });
  for (const k of k401) {
    const r = ov.retirement.find((x) => x.account.id === k.account.id)!;
    // Contributions stop at the IRS limit, and so does the match on them.
    const employee = limit401k.amountCents != null ? Math.min(k.plan.employeeAnnualCents, limit401k.amountCents) : k.plan.employeeAnnualCents;
    const effectivePct = grossAnnualCents > 0 ? Math.min(k.plan.employeePct, employee / grossAnnualCents) : 0;
    k.monthlyTotalCents = Math.round((employee + employerMatchAnnualCents(grossAnnualCents, effectivePct, r.matchRate ?? 0, r.matchUpToPct ?? 0)) / 12);
  }
  const iraLimitFor = (taxYear: number) =>
    withCatchUp(
      resolveLimit(limitRows, "ira", taxYear),
      catchUpEligibility(opts.birthYear, taxYear).ira ? resolveLimit(limitRows, "ira_catchup", taxYear) : null,
    ).amountCents;
  const openYears = openIraTaxYears(now);
  /** Eligibility for a tax year from the saved filing status + MAGI (null until both it and the IRS range are known). */
  const eligibilityFor = (taxYear: number, fullLimitCents: number | null) => {
    const input = eligRows.find((e) => e.year === taxYear) ?? null;
    const range = input ? (phaseoutRows.find((p) => p.year === taxYear && p.filingStatus === input.filingStatus) ?? null) : null;
    const result =
      input && range && fullLimitCents != null
        ? rothEligibility({ magiCents: input.magiCents, lowerCents: range.lowerCents, upperCents: range.upperCents, limitCents: fullLimitCents })
        : null;
    return { input, range, result };
  };
  const eligibility = {
    ...eligibilityFor(year, limitIra.amountCents),
    /** Years that have IRS ranges entered, for the "not entered yet" message. */
    rangesEntered: phaseoutRows.some((p) => p.year === year),
  };
  const effectiveLimit = (taxYear: number, full: number | null) => eligibilityFor(taxYear, full).result?.limitCents ?? full;
  const roth = ov.retirement
    .filter((r) => r.account.type === "roth_ira")
    .map((r) => {
      const mine = contribRows.filter((c) => c.accountId === r.account.id);
      const sumFor = (ty: number) => mine.filter((c) => c.taxYear === ty).reduce((s, c) => s + c.amountCents, 0);
      const taxYears = openYears.map(({ taxYear, deadline }) => {
        const limitCents = effectiveLimit(taxYear, taxYear === year ? limitIra.amountCents : iraLimitFor(taxYear));
        const contributedCents = sumFor(taxYear);
        // Until filing status and income are saved, the limit is the full one, which income may lower.
        const confirmed = eligibilityFor(taxYear, limitCents).result != null;
        return { taxYear, deadline, confirmed, contributedCents, limitCents, roomLeftCents: limitCents == null ? null : contributionRoom(limitCents, contributedCents) };
      });
      const recent = mine
        .filter((c) => openYears.some((y) => y.taxYear === c.taxYear))
        .sort((a, b) => b.date.localeCompare(a.date) || b.id - a.id);
      return { r, taxYears, recent, contributedThisYear: sumFor(year) };
    })
    .map(({ r, taxYears, recent, contributedThisYear }) => ({
      account: r.account,
      taxYears,
      contributions: recent,
      plan: planRoth({
        balanceCents: r.account.balanceCents,
        contributedThisYearCents: contributedThisYear,
        limitCents: eligibility.result?.limitCents ?? limitIra.amountCents,
        goalCents: r.goalCents,
        goalDate: r.goalDate,
        expectedReturn: r.expectedReturn,
        now,
      }),
      goalCents: r.goalCents,
      goalDate: r.goalDate,
      expectedReturn: r.expectedReturn,
      annualContributionCents: r.annualContributionCents,
    }));
  const seeds = [
    ...k401.map((k) => {
      const r = ov.retirement.find((x) => x.account.id === k.account.id)!;
      return { id: k.account.id, name: k.account.name, balanceCents: k.account.balanceCents, expectedReturn: r.expectedReturn, monthlyContributionCents: k.monthlyTotalCents, goalCents: r.goalCents, goalDate: r.goalDate };
    }),
    ...roth.map((r) => ({
      id: r.account.id,
      name: r.account.name,
      balanceCents: r.account.balanceCents,
      expectedReturn: r.expectedReturn,
      monthlyContributionCents: Math.round((r.annualContributionCents ?? 0) / 12),
      goalCents: r.goalCents,
      goalDate: r.goalDate,
    })),
  ];
  return {
    year,
    now,
    catchUp,
    grossAnnualCents,
    limit401k,
    limitIra,
    eligibility,
    limitNotes: [...new Set([limit401k.note, limitIra.note].filter((n): n is string => !!n))],
    k401,
    roth,
    isEmpty: seeds.length === 0,
    projectionSeeds: seeds,
  };
}
export type RetirementView = Awaited<ReturnType<typeof loadRetirement>>;
export type ProjectionSeed = RetirementView["projectionSeeds"][number];

// ---------------------------------------------------------------- writes

export const IraContributionInput = z.object({
  accountId: z.number().int(),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  taxYear: z.number().int(),
  amountCents: z.number().int().positive(),
  note: z.string().trim().max(200).optional(),
});

/** Record an IRA contribution; the tax year must be open on the contribution date. */
export async function addIraContribution(db: DB, input: z.input<typeof IraContributionInput>) {
  const v = IraContributionInput.parse(input);
  const open = openIraTaxYears(v.date);
  if (!open.some((y) => y.taxYear === v.taxYear)) {
    throw new Error(`A contribution on ${v.date} can only count toward ${open.map((y) => y.taxYear).join(" or ")}.`);
  }
  const [acct] = await db.select().from(accounts).where(eq(accounts.id, v.accountId));
  if (!acct || acct.type !== "roth_ira") throw new Error("Not an IRA account.");
  return recordChanges(db, `IRA contribution for ${v.taxYear}: ${acct.name}`, (rec) => rec.insert(iraContributions, v));
}

export async function deleteIraContribution(db: DB, id: number) {
  return recordChanges(db, "Removed IRA contribution", (rec) => rec.delete(iraContributions, id));
}

export const RothEligibilityInput = z.object({
  year: z.number().int().min(2000).max(2100),
  filingStatus: z.enum(FILING_STATUSES),
  magiCents: z.number().int().min(0),
});

/** Save (or update) the filing status and estimated MAGI for a year. */
export async function saveRothEligibility(db: DB, input: z.input<typeof RothEligibilityInput>) {
  const v = RothEligibilityInput.parse(input);
  const [existing] = await db.select().from(rothEligibilityTable).where(eq(rothEligibilityTable.year, v.year));
  return recordChanges(db, `Saved Roth IRA eligibility inputs for ${v.year}`, (rec) =>
    existing ? rec.update(rothEligibilityTable, existing.id, v) : rec.insert(rothEligibilityTable, v),
  );
}
