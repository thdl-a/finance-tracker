/** Retirement math: 401k match, projections, Roth IRA goal feasibility, vesting. Monthly compounding. */
import { monthsBetween } from "./dates";

export function employerMatchAnnualCents(
  grossAnnualCents: number,
  employeePct: number,
  matchRate: number,
  matchUpToPct: number,
): number {
  return Math.round(grossAnnualCents * Math.min(employeePct, matchUpToPct) * matchRate);
}

/** % of salary you must contribute to get the full match, and the match you're leaving on the table. */
export function matchGap(grossAnnualCents: number, employeePct: number, matchRate: number, matchUpToPct: number) {
  const got = employerMatchAnnualCents(grossAnnualCents, employeePct, matchRate, matchUpToPct);
  const max = employerMatchAnnualCents(grossAnnualCents, matchUpToPct, matchRate, matchUpToPct);
  return { pctForFullMatch: matchUpToPct, missedMatchCents: max - got, fullMatch: max === got };
}

export interface ProjectionPoint {
  month: number;
  balanceCents: number;
  contributedCents: number;
}

export function projectBalance({
  startCents,
  monthlyContributionCents,
  annualReturn,
  months,
}: {
  startCents: number;
  monthlyContributionCents: number;
  annualReturn: number;
  months: number;
}): ProjectionPoint[] {
  const r = annualReturn / 12;
  let balance = startCents;
  let contributed = 0;
  const points: ProjectionPoint[] = [{ month: 0, balanceCents: startCents, contributedCents: 0 }];
  for (let m = 1; m <= months; m++) {
    balance = balance * (1 + r) + monthlyContributionCents;
    contributed += monthlyContributionCents;
    points.push({ month: m, balanceCents: Math.round(balance), contributedCents: contributed });
  }
  return points;
}

/** Monthly contribution needed to grow `startCents` to `goalCents` in `months` (end-of-month deposits). */
export function requiredMonthlyContribution(startCents: number, goalCents: number, annualReturn: number, months: number): number {
  if (months <= 0) return Math.max(0, goalCents - startCents);
  const i = annualReturn / 12;
  if (i === 0) return Math.max(0, Math.ceil((goalCents - startCents) / months));
  const growth = Math.pow(1 + i, months);
  const pmt = ((goalCents - startCents * growth) * i) / (growth - 1);
  return Math.max(0, Math.ceil(pmt));
}

export function contributionRoom(limitCents: number, contributedCents: number): number {
  return Math.max(0, limitCents - contributedCents);
}

/**
 * Is a Roth IRA goal reachable within annual contribution limits?
 * Uses the current year's limit for all future years (conservative: limits usually rise).
 */
export function rothGoalCheck({
  startCents,
  goalCents,
  annualReturn,
  months,
  annualLimitCents,
  contributedThisYearCents,
  monthsLeftThisYear,
}: {
  startCents: number;
  goalCents: number;
  annualReturn: number;
  months: number;
  annualLimitCents: number;
  contributedThisYearCents: number;
  monthsLeftThisYear: number;
}) {
  const requiredMonthly = requiredMonthlyContribution(startCents, goalCents, annualReturn, months);
  const maxMonthly = Math.floor(annualLimitCents / 12);
  const roomThisYear = contributionRoom(annualLimitCents, contributedThisYearCents);
  const thisYearNeeded = requiredMonthly * Math.min(monthsLeftThisYear, months);
  return {
    requiredMonthlyCents: requiredMonthly,
    maxMonthlyAtLimitCents: maxMonthly,
    roomThisYearCents: roomThisYear,
    feasible: requiredMonthly <= maxMonthly && thisYearNeeded <= roomThisYear,
    projectedAtMaxCents: projectBalance({ startCents, monthlyContributionCents: maxMonthly, annualReturn, months }).at(-1)!
      .balanceCents,
  };
}

/**
 * How a Roth goal stands against what's actually planned. Being within the yearly limit only makes it
 * possible: it's on track when this year's limit is already filled, or following the plan fills it.
 *  - out_of_reach: needs more than the limit allows;
 *  - on_track: what's in plus what the plan adds covers it (or the balance grows there on its own);
 *  - possible: within the limit, but only with money the plan doesn't have for it.
 */
export function rothGoalStatus(
  goal: { feasible: boolean; requiredMonthlyCents: number },
  year: number,
  roomLeftCents: number | null,
  outlook: { taxYear: number; shortCents: number } | null,
): "out_of_reach" | "on_track" | "possible" {
  if (!goal.feasible) return "out_of_reach";
  if (goal.requiredMonthlyCents <= 0 || roomLeftCents === 0) return "on_track";
  return outlook?.taxYear === year && outlook.shortCents <= 0 ? "on_track" : "possible";
}

/**
 * Catch-up eligibility for a calendar year (IRS: age reached by Dec 31 counts for the whole year).
 * 50+: standard 401(k) and IRA catch-up. 60–63: higher 401(k) "super catch-up" (SECURE 2.0) instead
 * of the standard one; the IRA catch-up is unchanged.
 */
export function catchUpEligibility(birthYear: number | null | undefined, year: number) {
  if (birthYear == null) return { age: null, k401: "unknown" as const, ira: false };
  const age = year - birthYear;
  const k401 = age >= 60 && age <= 63 ? ("super" as const) : age >= 50 ? ("standard" as const) : ("none" as const);
  return { age, k401, ira: age >= 50 };
}

/**
 * IRA tax years open for contributions on `date`: the current calendar year, plus the previous
 * year until its filing deadline (April 15; weekend/holiday shifts are ignored). Oldest first.
 */
export function openIraTaxYears(date: string): { taxYear: number; deadline: string }[] {
  const year = Number(date.slice(0, 4));
  const years = [{ taxYear: year, deadline: `${year + 1}-04-15` }];
  if (date <= `${year}-04-15`) years.unshift({ taxYear: year - 1, deadline: `${year}-04-15` });
  return years;
}

export type RothEligibility =
  | { status: "full"; limitCents: number }
  | { status: "partial"; limitCents: number; fullLimitCents: number }
  | { status: "none"; limitCents: 0; fullLimitCents: number };

/**
 * Roth IRA contribution limit given modified AGI and the IRS phase-out range (IRS Pub. 590-A).
 * Reduced limit = limit × (top − MAGI) / (top − bottom), rounded UP to the next $10, with a $200 minimum
 * while any contribution is still allowed. At or above the top of the range: not eligible.
 */
export function rothEligibility({
  magiCents,
  lowerCents,
  upperCents,
  limitCents,
}: {
  magiCents: number;
  lowerCents: number;
  upperCents: number;
  limitCents: number;
}): RothEligibility {
  if (magiCents <= lowerCents) return { status: "full", limitCents };
  if (magiCents >= upperCents) return { status: "none", limitCents: 0, fullLimitCents: limitCents };
  const reduced = Math.ceil((limitCents * (upperCents - magiCents)) / ((upperCents - lowerCents) * 1000)) * 1000;
  return { status: "partial", limitCents: Math.min(limitCents, Math.max(20_000, reduced)), fullLimitCents: limitCents };
}

export type VestingSchedule = "immediate" | "cliff" | "graded";

export interface VestingStatus {
  /** Share of the employer's money that's yours today (0–1). */
  vestedPct: number;
  /** Full years of service counted so far. */
  years: number;
  /** The next date more becomes yours, and how much will be yours then. null once fully vested. */
  next: { on: string; pct: number } | null;
  /** Date it's all yours (null when already fully vested or unknown). */
  fullOn: string | null;
  vestedCents: number | null;
  unvestedCents: number | null;
}

/** `start` plus `n` whole years (Feb 29 → Feb 28 in non-leap years). */
function addYears(start: string, n: number): string {
  const [y, m, d] = start.split("-").map(Number);
  const year = y + n;
  const last = new Date(Date.UTC(year, m, 0)).getUTCDate();
  return `${year}-${String(m).padStart(2, "0")}-${String(Math.min(d, last)).padStart(2, "0")}`;
}

/**
 * How much of the employer's 401(k) money is yours. Cliff: nothing until `years` of service, then
 * all of it. Graded: an equal share for each full year of service (e.g. 5 years → 20% a year). Plans
 * with a different schedule can enter the vested % by hand instead.
 */
export function vestingStatus(input: {
  schedule: VestingSchedule;
  years?: number | null;
  startDate?: string | null;
  employerBalanceCents?: number | null;
  today: string;
}): VestingStatus | null {
  const { schedule, today } = input;
  const total = input.years ?? 0;
  const bal = input.employerBalanceCents ?? null;
  const split = (pct: number) => ({ vestedCents: bal == null ? null : Math.round(bal * pct), unvestedCents: bal == null ? null : bal - Math.round(bal * pct) });
  if (schedule === "immediate" || total <= 0) return { vestedPct: 1, years: 0, next: null, fullOn: null, ...split(1) };
  if (!input.startDate) return null;
  const served = Math.max(0, Math.floor(monthsBetween(input.startDate, today) / 12));
  const pctAt = (y: number) => (schedule === "cliff" ? (y >= total ? 1 : 0) : Math.min(1, y / total));
  const vestedPct = pctAt(served);
  const fullOn = vestedPct >= 1 ? null : addYears(input.startDate, total);
  const nextYears = schedule === "cliff" ? total : served + 1;
  const next = vestedPct >= 1 ? null : { on: addYears(input.startDate, nextYears), pct: pctAt(nextYears) };
  return { vestedPct, years: served, next, fullOn, ...split(vestedPct) };
}

