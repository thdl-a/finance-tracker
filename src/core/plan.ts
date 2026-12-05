/**
 * "Your plan": where each paycheck (or month) goes, in priority order. Pure; the loader is services/plan.ts.
 *
 * Each period's take-home pay first covers its share of fixed costs (bills, everyday spending, debt
 * minimums, store financing that must be cleared by a deadline). What is left ("spare")
 * goes down this list until it runs out:
 *
 *  1. A 0% / special rate ending soon whose normal rate beats the expected return: clear it in time.
 *  2. The full 401(k) employer match (an instant 50–100% return).
 *  3. Checking cushion: the larger of N months of expenses and the bank's fee-free minimum.
 *  4. Emergency fund in savings (M months of expenses), then your own savings goals.
 *  5. Debts charging more than the expected investment return, highest rate first.
 *  6. Roth IRA, up to the yearly limit (an older tax year first while it is still open).
 *  7. More 401(k), up to the yearly limit.
 *  8. Debts charging less than the expected return, highest rate first.
 *  9. Anything left: extra savings.
 *
 * Fixed costs scale with each paycheck's share of monthly take-home pay, so a year of paychecks covers
 * a year of costs. Debts are simulated forward (interest, minimums, extra payments), so a debt paid
 * off in one period frees its minimum in the next.
 */
import { addDays, advance, daysBetween, formatDate, formatMonth, monthlyEquivalent, parseDate, rollForward, type Frequency, type ISODate } from "./dates";
import { payPeriodFor, shiftPayday, startShare, type PaydayShift } from "./paydays";
import { formatMoney } from "./money";
import { paymentToPayOffBy } from "./payoff";

export interface PlanSettings {
  /** Expected yearly return on retirement investing; debts above it are paid before investing more. */
  expectedReturn: number;
  /** Months of expenses to keep in checking. */
  cushionMonths: number;
  /** Months of expenses to build in savings. */
  emergencyMonths: number;
  /** Your own monthly everyday-spending figure; null = estimate it. */
  spendingMonthlyCents: number | null;
}

export const DEFAULT_PLAN_SETTINGS: PlanSettings = {
  expectedReturn: 0.075,
  cushionMonths: 1.5,
  emergencyMonths: 3,
  spendingMonthlyCents: null,
};

export type PlanView = "paycheck" | "month";

export interface PlanIncome {
  name: string;
  netPerPaycheckCents: number;
  payFrequency: Frequency;
  /** A regular payday (as scheduled, before any weekend/holiday move). */
  nextPayday: ISODate | null;
  /** Recent first day of work: the first paycheck only covers the weekdays worked. */
  startDate?: ISODate | null;
  /** Days between the end of a pay period and its payday. */
  payLagDays?: number | null;
  paydayShift?: PaydayShift;
  /** One-time take-home amounts, keyed by the regular scheduled payday. */
  adjustments?: { payDate: ISODate; netCents: number; note?: string | null }[];
}

export interface PayPart {
  name: string;
  /** What actually arrives. */
  amountCents: number;
  /** A normal paycheck (what costs are spread over). */
  regularCents: number;
  /** The day money arrives (after any weekend/holiday move). */
  date: ISODate;
  /** The regular scheduled payday. */
  scheduled: ISODate;
  /** Why this paycheck is different: first paycheck, one-time amount, moved for a holiday. */
  note?: string;
}

export interface PlanBill {
  name: string;
  amountCents: number;
  frequency: Frequency;
}

export interface PlanDebt {
  id: string;
  name: string;
  balanceCents: number;
  apr: number;
  minPaymentCents: number;
  /** Special rate end date; after it the rate becomes `afterPromoApr`. */
  promoEndsOn?: ISODate | null;
  afterPromoApr?: number;
  /** Store financing: back-interest charged if anything is left after `promoEndsOn`. */
  deferredInterestCents?: number;
  /** Required payment only (PSLF, income-based repayment). */
  noExtra?: boolean;
}

/** A dated payment that repeats, for the "pay by" list. `amountCents` null = varies (e.g. a statement not out yet). */
export interface PlanScheduled {
  name: string;
  kind: "card" | "loan" | "bill";
  next: ISODate;
  frequency: Frequency;
  amountCents: number | null;
  /** Amount for later occurrences, when only the first is known (a card's current statement). */
  laterAmountCents?: number | null;
  detail?: string;
}

export interface PlanInput {
  today: ISODate;
  settings: PlanSettings;
  income: PlanIncome[];
  bills: PlanBill[];
  spending: { monthlyCents: number; source: "history" | "limits" | "override" | "none"; detail: string };
  debts: PlanDebt[];
  scheduled: PlanScheduled[];
  checking: { balanceCents: number; minBalanceCents: number; count: number };
  savings: { balanceCents: number; minBalanceCents: number; count: number };
  goals: { name: string; monthlyCents: number }[];
  match: null | { accountName: string; currentPct: number; targetPct: number; monthlyCostCents: number; missedAnnualCents: number };
  k401: null | { accountName: string; extraMonthlyRoomCents: number };
  roth: null | {
    accountName: string | null;
    /** Open tax years, oldest first, with room left. */
    rooms: { taxYear: number; deadline: ISODate; roomLeftCents: number }[];
    /** Yearly limit to assume for later years (null = not known). */
    yearlyLimitCents: number | null;
    /** Set when income is too high to contribute directly. */
    blockedReason?: string;
  };
  notes?: string[];
}

export type FixedKey = "bills" | "spending" | "minimums" | "deadline";
export interface PlanLine {
  key: string;
  label: string;
  amountCents: number;
  detail?: string;
}
export type StepKind = "promo" | "match" | "cushion" | "emergency" | "goal" | "debt_high" | "roth" | "k401" | "debt_low" | "extra";
export interface PlanStep extends PlanLine {
  kind: StepKind;
  /** Done through payroll at work, not by moving money from this paycheck. */
  payroll?: boolean;
}
export interface PlanDue {
  date: ISODate;
  name: string;
  kind: PlanScheduled["kind"];
  amountCents: number | null;
  detail?: string;
}

export interface PlanPeriod {
  key: string;
  label: string;
  start: ISODate;
  /** First day of the next period. */
  end: ISODate;
  incomeCents: number;
  incomeParts: PayPart[];
  fixed: PlanLine[];
  fixedCents: number;
  /** Left after fixed costs (negative = short). */
  spareCents: number;
  steps: PlanStep[];
  dues: PlanDue[];
}

export interface Plan {
  view: PlanView;
  settings: PlanSettings;
  monthlyIncomeCents: number;
  monthlyExpensesCents: number;
  expenseParts: { billsCents: number; spendingCents: number; minimumsCents: number };
  spending: PlanInput["spending"];
  cushion: { targetCents: number; balanceCents: number; gapCents: number; fromMinimum: boolean; minBalanceCents: number };
  emergency: { targetCents: number; balanceCents: number; gapCents: number };
  /** Payments due before the first payday in the plan, paid from what's in checking now. */
  beforeNextPay: { until: ISODate | null; dues: PlanDue[]; knownCents: number; checkingCents: number; shortCents: number; moveToSavingsCents: number };
  periods: PlanPeriod[];
  /** Debts the plan pays extra on before investing, and those it pays after. */
  highRateDebts: { name: string; apr: number }[];
  lowRateDebts: { name: string; apr: number }[];
  notes: string[];
}

const money = (c: number) => formatMoney(c);
const pct = (r: number) => `${+(r * 100).toFixed(2)}%`;
const AVG_DAYS_PER_MONTH = 365.25 / 12;

/** One paycheck: a one-time amount if set, else the share of the period worked after a recent start. */
export function paycheckOn(i: PlanIncome, scheduled: ISODate): PayPart {
  const date = shiftPayday(scheduled, i.paydayShift ?? "before");
  const moved = date !== scheduled ? `moved from ${formatDate(scheduled, { year: false })} (${isBusinessDayLabel(scheduled)})` : null;
  const base = { name: i.name, regularCents: i.netPerPaycheckCents, date, scheduled };
  const adj = i.adjustments?.find((a) => a.payDate === scheduled);
  if (adj) return { ...base, amountCents: adj.netCents, note: [adj.note || "one-time amount", moved].filter(Boolean).join("; ") };
  const s = startShare(payPeriodFor(scheduled, i.payFrequency, i.payLagDays ?? 0), i.startDate);
  const amountCents = Math.round(i.netPerPaycheckCents * s.share);
  const partial =
    s.share < 1 && s.share > 0
      ? `first paycheck: ${s.worked} of ${s.total} workdays, about ${formatMoney(amountCents)}${(i.payLagDays ?? 0) > 0 ? "; the pay you're behind comes in your last paycheck after you leave" : ""}`
      : null;
  return { ...base, amountCents, note: [partial, moved].filter(Boolean).join("; ") || undefined };
}

function isBusinessDayLabel(d: ISODate) {
  const w = parseDate(d).getUTCDay();
  return w === 0 || w === 6 ? "weekend" : "holiday";
}

/** Paydays from `from` (inclusive) to `until` (exclusive), merged by the day money arrives. */
export function payEvents(income: PlanIncome[], from: ISODate, until: ISODate) {
  const byDate = new Map<ISODate, PayPart[]>();
  for (const i of income) {
    if (i.netPerPaycheckCents <= 0) continue;
    // Start a few days early: a payday moved earlier/later can land on the other side of `from`.
    let d = rollForward(i.nextPayday ?? from, i.payFrequency, addDays(from, -5));
    for (let n = 0; d < addDays(until, 5) && n < 1000; n++) {
      const part = paycheckOn(i, d);
      if (part.date >= from && part.date < until && part.amountCents > 0) {
        const list = byDate.get(part.date) ?? [];
        list.push(part);
        byDate.set(part.date, list);
      }
      d = advance(d, i.payFrequency);
    }
  }
  return [...byDate.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([date, parts]) => ({
      date,
      parts,
      amountCents: parts.reduce((s, p) => s + p.amountCents, 0),
      regularCents: parts.reduce((s, p) => s + p.regularCents, 0),
    }));
}

/** Occurrences of each scheduled payment with a date in [from, to). */
export function duesBetween(items: PlanScheduled[], from: ISODate, to: ISODate): PlanDue[] {
  const out: PlanDue[] = [];
  for (const it of items) {
    let d = it.next;
    let first = true;
    for (let n = 0; d < to && n < 1000; n++) {
      if (d >= from) out.push({ date: d, name: it.name, kind: it.kind, amountCents: first || it.laterAmountCents === undefined ? it.amountCents : it.laterAmountCents, detail: it.detail });
      d = advance(d, it.frequency);
      first = false;
    }
  }
  return out.sort((a, b) => a.date.localeCompare(b.date) || a.name.localeCompare(b.name));
}

const firstOfMonth = (d: ISODate) => `${d.slice(0, 7)}-01`;
const nextMonth = (d: ISODate) => {
  const [y, m] = d.split("-").map(Number);
  return m === 12 ? `${y + 1}-01-01` : `${y}-${String(m + 1).padStart(2, "0")}-01`;
};

interface SimDebt extends PlanDebt {
  /** Monthly payment that clears a deadline balance in time (store financing / ending special rate). */
  deadlineMonthlyCents: number;
  deferred: boolean;
  backChargeApplied: boolean;
}

function monthsUntil(from: ISODate, to: ISODate) {
  return Math.max(1, Math.ceil(daysBetween(from, to) / AVG_DAYS_PER_MONTH));
}

function deadlinePayment(d: PlanDebt, from: ISODate): number {
  if (!d.promoEndsOn || d.promoEndsOn < from || d.balanceCents <= 0) return 0;
  const months = monthsUntil(from, d.promoEndsOn);
  return paymentToPayOffBy({ id: d.id, name: d.name, balanceCents: d.balanceCents, apr: d.apr, minPaymentCents: 0 }, months) ?? d.balanceCents;
}

/** Rate in force on `date` (the special rate ends on its end date). */
function aprOn(d: SimDebt, date: ISODate) {
  return d.promoEndsOn && date > d.promoEndsOn && d.afterPromoApr != null ? d.afterPromoApr : d.apr;
}

export function buildPlan(input: PlanInput, view: PlanView, count = 6): Plan {
  const { settings, today } = input;
  const notes = [...(input.notes ?? [])];
  const monthlyIncomeCents = input.income.reduce((s, i) => s + monthlyEquivalent(i.netPerPaycheckCents, i.payFrequency), 0);
  const billsCents = input.bills.reduce((s, b) => s + monthlyEquivalent(b.amountCents, b.frequency), 0);
  const spendingCents = input.spending.monthlyCents;

  const debts: SimDebt[] = input.debts
    .filter((d) => d.balanceCents > 0)
    .map((d) => ({ ...d, deferred: d.deferredInterestCents != null, backChargeApplied: false, deadlineMonthlyCents: 0 }));
  for (const d of debts) {
    // Store financing always gets cleared in time; an ending special rate does when the normal rate beats investing.
    const endingSpecial = !d.deferred && d.afterPromoApr != null && d.afterPromoApr > settings.expectedReturn && d.apr < d.afterPromoApr;
    if (d.deferred || endingSpecial) d.deadlineMonthlyCents = deadlinePayment(d, today);
  }
  const minimumsCents = debts.reduce((s, d) => s + Math.min(d.minPaymentCents, d.balanceCents), 0);
  const monthlyExpensesCents = billsCents + spendingCents + minimumsCents;

  const checkingMin = input.checking.minBalanceCents;
  const cushionByMonths = Math.round(settings.cushionMonths * monthlyExpensesCents);
  const cushionTarget = Math.max(cushionByMonths, checkingMin);
  const emergencyTarget = Math.max(Math.round(settings.emergencyMonths * monthlyExpensesCents), input.savings.minBalanceCents);

  // Paydays far enough out for `count` periods (plus one to close the last paycheck period).
  const horizon = addDays(today, view === "month" ? 31 * (count + 1) : 62 * (count + 1));
  const events = payEvents(input.income, today, horizon);

  // Before the first payday: what's due now comes out of checking as it stands.
  const firstPay = events[0]?.date ?? null;
  const beforeDues = firstPay ? duesBetween(input.scheduled, today, firstPay) : [];
  const knownCents = beforeDues.reduce((s, d) => s + (d.amountCents ?? 0), 0);
  const checkingCents = input.checking.balanceCents;
  const shortCents = Math.max(0, knownCents - checkingCents);
  // Money in checking beyond the cushion and what's due before payday belongs in savings.
  const excess = checkingCents - knownCents - cushionTarget;
  const moveToSavingsCents = input.checking.count > 0 && input.savings.count > 0 && excess >= 5_000 ? excess : 0;

  let cushionGap = Math.max(0, cushionTarget - (checkingCents - knownCents - moveToSavingsCents));
  let emergencyGap = Math.max(0, emergencyTarget - input.savings.balanceCents - moveToSavingsCents);
  const cushion = { targetCents: cushionTarget, balanceCents: checkingCents, gapCents: cushionGap, fromMinimum: checkingMin > cushionByMonths, minBalanceCents: checkingMin };
  const emergency = { targetCents: emergencyTarget, balanceCents: input.savings.balanceCents + moveToSavingsCents, gapCents: emergencyGap };

  // An "emergency fund" goal is what the emergency-fund step already builds; don't count it twice.
  const goals = input.goals.filter((g) => g.monthlyCents > 0 && !/emergency/i.test(g.name));
  if (goals.length < input.goals.filter((g) => g.monthlyCents > 0).length) {
    notes.push(`Your emergency fund goal is covered by the plan's emergency fund step (${settings.emergencyMonths} months of expenses), so it isn't counted twice.`);
  }

  // Roth room by tax year; later years open on Jan 1 at the yearly limit.
  const rothRooms = new Map<number, { deadline: ISODate; left: number }>();
  for (const r of input.roth?.rooms ?? []) rothRooms.set(r.taxYear, { deadline: r.deadline, left: Math.max(0, r.roomLeftCents) });

  // Periods.
  type Raw = { key: string; label: string; start: ISODate; end: ISODate; parts: (typeof events)[number]["parts"]; share: number };
  const raws: Raw[] = [];
  if (view === "paycheck") {
    for (let i = 0; i < Math.min(count, events.length); i++) {
      const e = events[i];
      const end = events[i + 1]?.date ?? addDays(e.date, 14);
      raws.push({ key: e.date, label: `Paycheck on ${formatDate(e.date)}`, start: e.date, end, parts: e.parts, share: monthlyIncomeCents > 0 ? e.regularCents / monthlyIncomeCents : 0 });
    }
  } else if (events.length) {
    let m = firstOfMonth(today);
    for (let i = 0; i < count; i++) {
      const end = nextMonth(m);
      const start = i === 0 ? today : m;
      const parts = events.filter((e) => e.date >= start && e.date < end).flatMap((e) => e.parts);
      const amount = parts.reduce((s, p) => s + p.regularCents, 0);
      const share = i === 0 ? (monthlyIncomeCents > 0 ? Math.min(1, amount / monthlyIncomeCents) : 0) : 1;
      raws.push({ key: m.slice(0, 7), label: i === 0 ? `Rest of ${formatMonth(m.slice(0, 7))}` : formatMonth(m.slice(0, 7)), start, end, parts, share });
      m = end;
    }
  }

  const periods: PlanPeriod[] = [];
  for (const r of raws) {
    const f = r.share;
    const incomeCents = r.parts.reduce((s, p) => s + p.amountCents, 0);
    const live = debts.filter((d) => d.balanceCents > 0);

    // Fixed costs for this period.
    const fixed: PlanLine[] = [];
    if (billsCents > 0) fixed.push({ key: "bills", label: "Bills & subscriptions", amountCents: Math.round(billsCents * f), detail: `${money(billsCents)} a month, with yearly and quarterly bills spread out` });
    if (spendingCents > 0) fixed.push({ key: "spending", label: "Everyday spending", amountCents: Math.round(spendingCents * f), detail: input.spending.detail });
    const deadlinePaid = new Map<string, number>();
    const deadlineLines: PlanLine[] = [];
    for (const d of live.filter((x) => x.deferred && x.deadlineMonthlyCents > 0 && x.promoEndsOn && x.promoEndsOn >= r.start)) {
      const amt = Math.min(d.balanceCents, Math.round(Math.max(d.deadlineMonthlyCents, d.minPaymentCents) * f));
      deadlinePaid.set(d.id, amt);
      deadlineLines.push({
        key: `deadline-${d.id}`,
        label: `${d.name}: clear by ${formatDate(d.promoEndsOn)}`,
        amountCents: amt,
        detail: `Pay ${money(d.deadlineMonthlyCents)} a month so it's gone in time. Otherwise about ${money(d.deferredInterestCents ?? 0)} of back-interest is added at once.`,
      });
    }
    const minimums = live.filter((d) => !deadlinePaid.has(d.id)).reduce((s, d) => s + Math.min(d.minPaymentCents, d.balanceCents), 0);
    if (minimums > 0) fixed.push({ key: "minimums", label: "Minimum payments on debts", amountCents: Math.round(minimums * f), detail: `${money(minimums)} a month` });
    fixed.push(...deadlineLines);
    const fixedCents = fixed.reduce((s, x) => s + x.amountCents, 0);
    const spareCents = incomeCents - fixedCents;

    // Spare money, in priority order.
    let spare = Math.max(0, spareCents);
    const steps: PlanStep[] = [];
    const take = (want: number) => {
      const x = Math.max(0, Math.min(spare, Math.round(want)));
      spare -= x;
      return x;
    };
    const extraPaid = new Map<string, number>();
    const payDebt = (d: SimDebt, kind: StepKind, label: string, detail: string) => {
      const owed = d.balanceCents - (deadlinePaid.get(d.id) ?? 0) - Math.round(Math.min(d.minPaymentCents, d.balanceCents) * f);
      const x = take(Math.max(0, owed));
      if (x > 0) {
        extraPaid.set(d.id, x);
        steps.push({ key: `${kind}-${d.id}`, kind, label, amountCents: x, detail });
      }
    };

    // 1. Special rate ending, normal rate higher than investing.
    for (const d of live.filter((x) => !x.deferred && x.deadlineMonthlyCents > 0 && x.promoEndsOn && x.promoEndsOn >= r.start)) {
      const need = Math.max(0, d.deadlineMonthlyCents - d.minPaymentCents) * f;
      const x = take(Math.min(need, d.balanceCents));
      if (x > 0) {
        extraPaid.set(d.id, x);
        steps.push({
          key: `promo-${d.id}`,
          kind: "promo",
          label: `Extra on ${d.name}`,
          amountCents: x,
          detail: `Its ${pct(d.apr)} rate ends ${formatDate(d.promoEndsOn)}, then ${pct(d.afterPromoApr ?? d.apr)}. This clears it before then.`,
        });
      }
    }
    // 2. Employer match.
    if (input.match && input.match.monthlyCostCents > 0) {
      const want = input.match.monthlyCostCents * f;
      const x = take(want);
      if (x > 0) {
        const full = x >= Math.round(want);
        steps.push({
          key: "match",
          kind: "match",
          payroll: true,
          label: full ? `Raise your 401(k) to ${pct(input.match.targetPct)} at work` : `Raise your 401(k) as far as you can toward ${pct(input.match.targetPct)}`,
          amountCents: x,
          detail: `You put in ${pct(input.match.currentPct)} now. Your employer adds up to ${money(input.match.missedAnnualCents)} a year more once you reach ${pct(input.match.targetPct)}. Change it with your employer's payroll or 401(k) site; it then comes out of your pay before it reaches you.`,
        });
      }
    }
    // 3. Checking cushion.
    if (cushionGap > 0) {
      const x = take(cushionGap);
      cushionGap -= x;
      if (x > 0) steps.push({ key: "cushion", kind: "cushion", label: "Leave in checking (cushion)", amountCents: x, detail: cushionGap > 0 ? `${money(cushionGap)} more to reach ${money(cushionTarget)}.` : `Reaches your ${money(cushionTarget)} cushion.` });
    }
    // 4. Emergency fund.
    if (emergencyGap > 0) {
      const x = take(emergencyGap);
      emergencyGap -= x;
      if (x > 0) steps.push({ key: "emergency", kind: "emergency", label: "Move to savings (emergency fund)", amountCents: x, detail: emergencyGap > 0 ? `${money(emergencyGap)} more to reach ${money(emergencyTarget)}.` : `Reaches your ${money(emergencyTarget)} emergency fund.` });
    }
    // 4b. Your own savings goals (the monthly amount you set).
    for (const g of goals) {
      const x = take(g.monthlyCents * f);
      if (x > 0) steps.push({ key: `goal-${g.name}`, kind: "goal", label: `Savings goal: ${g.name}`, amountCents: x, detail: `${money(g.monthlyCents)} a month, as you set it.` });
    }
    // 5. Debts costing more than investing earns.
    const extraable = live.filter((d) => !d.noExtra && !d.deferred).sort((a, b) => aprOn(b, r.start) - aprOn(a, r.start) || a.balanceCents - b.balanceCents);
    for (const d of extraable.filter((x) => aprOn(x, r.start) > settings.expectedReturn)) {
      if (extraPaid.has(d.id)) continue;
      payDebt(d, "debt_high", `Extra on ${d.name}`, `${pct(aprOn(d, r.start))} interest is more than the ${pct(settings.expectedReturn)} investing is expected to earn.`);
    }
    // 6. Roth IRA.
    if (input.roth && !input.roth.blockedReason) {
      const year = Number(r.start.slice(0, 4));
      if (!rothRooms.has(year) && input.roth.yearlyLimitCents != null) rothRooms.set(year, { deadline: `${year + 1}-04-15`, left: input.roth.yearlyLimitCents });
      for (const [taxYear, room] of [...rothRooms.entries()].sort(([a], [b]) => a - b)) {
        if (room.left <= 0 || room.deadline < r.start) continue;
        const x = take(room.left);
        room.left -= x;
        if (x > 0) {
          steps.push({
            key: `roth-${taxYear}`,
            kind: "roth",
            label: input.roth.accountName ? `Put in your Roth IRA (${taxYear})` : `Open a Roth IRA and put in (${taxYear})`,
            amountCents: x,
            detail: `${taxYear < year ? `Counts toward ${taxYear} until ${formatDate(room.deadline)}. ` : ""}${money(room.left)} of room left for ${taxYear}.`,
          });
        }
      }
    }
    // 7. More 401(k).
    if (input.k401 && input.k401.extraMonthlyRoomCents > 0) {
      const x = take(input.k401.extraMonthlyRoomCents * f);
      if (x > 0) steps.push({ key: "k401", kind: "k401", payroll: true, label: "Raise your 401(k) a bit more", amountCents: x, detail: "Change it with your employer so it comes out of your pay. Until then, keep this in savings." });
    }
    // 8. Low-rate debts.
    for (const d of extraable.filter((x) => aprOn(x, r.start) <= settings.expectedReturn)) {
      if (extraPaid.has(d.id)) continue;
      payDebt(d, "debt_low", `Extra on ${d.name}`, `${pct(aprOn(d, r.start))} interest is less than investing is expected to earn, so this comes after investing.`);
    }
    // 9. The rest.
    if (spare > 0) steps.push({ key: "extra", kind: "extra", label: "Extra savings", amountCents: take(spare), detail: "Everything above is covered. Save it, or spend some on something you've planned." });

    // Move debts forward through the period: paid on payday, then interest on what's left.
    const months = Math.max(0, daysBetween(r.start, r.end)) / AVG_DAYS_PER_MONTH;
    for (const d of live) {
      const paid = deadlinePaid.get(d.id) ?? Math.round(Math.min(d.minPaymentCents, d.balanceCents) * f);
      const left = Math.max(0, d.balanceCents - paid - (extraPaid.get(d.id) ?? 0));
      d.balanceCents = left + Math.round((left * aprOn(d, r.start) * months) / 12);
      if (d.deferred && !d.backChargeApplied && d.promoEndsOn && r.end > d.promoEndsOn && d.balanceCents > 0) {
        d.balanceCents += d.deferredInterestCents ?? 0;
        d.backChargeApplied = true;
      }
      if (d.deferred && d.promoEndsOn && r.end > d.promoEndsOn) d.deferred = false; // now an ordinary balance
    }

    periods.push({
      key: r.key,
      label: r.label,
      start: r.start,
      end: r.end,
      incomeCents,
      incomeParts: r.parts,
      fixed,
      fixedCents,
      spareCents,
      steps,
      dues: duesBetween(input.scheduled, r.start, r.end),
    });
  }

  if (monthlyIncomeCents === 0) notes.push("Add your take-home pay to see where each paycheck goes.");
  if (input.checking.count === 0) notes.push("Add your checking account so the plan can check your cushion.");
  if (input.savings.count === 0 && emergencyTarget > 0) notes.push("Add a savings account (a high-yield savings account earns the most) for your emergency fund.");
  if (input.roth?.blockedReason) notes.push(input.roth.blockedReason);

  const byApr = (list: SimDebt[]) => list.map((d) => ({ name: d.name, apr: d.apr })).sort((a, b) => b.apr - a.apr);
  const original = input.debts.filter((d) => d.balanceCents > 0 && !d.noExtra) as SimDebt[];
  return {
    view,
    settings,
    monthlyIncomeCents,
    monthlyExpensesCents,
    expenseParts: { billsCents, spendingCents, minimumsCents },
    spending: input.spending,
    cushion,
    emergency,
    beforeNextPay: { until: firstPay, dues: beforeDues, knownCents, checkingCents, shortCents, moveToSavingsCents },
    periods,
    highRateDebts: byApr(original.filter((d) => d.apr > settings.expectedReturn)),
    lowRateDebts: byApr(original.filter((d) => d.apr <= settings.expectedReturn)),
    notes,
  };
}
