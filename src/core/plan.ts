/**
 * "Your plan": where each paycheck (or month) goes, in priority order. Pure; the loader is services/plan.ts.
 *
 * Each period's take-home pay first covers what must be paid (bills, everyday spending, debt
 * minimums, a 0% balance on its payoff date, store financing that must be cleared by a deadline).
 * Purchases on a card paid in full count once, when that card's bill is due (PlanScheduled.usualSpendingCents).
 * Only these count toward a shortfall. What is left ("spare") goes down this list until it runs out:
 *
 *  1. The full 401(k) employer match (an instant 50–100% return).
 *  2. Checking cushion: the larger of N months of expenses and the bank's fee-free minimum.
 *  3. A Roth IRA year that's behind schedule with its deadline under 6 months away: all of it.
 *  4. Starter emergency fund: the first month of expenses in savings.
 *  5. Debts charging more than the expected investment return, highest rate first.
 *  6. The rest of the emergency fund (M months of expenses).
 *  7. 0% offers: the monthly set-aside in savings, so the whole balance can be paid off a month
 *     before the offer ends. Optional; a skipped one raises the later set-asides.
 *  8. Your own savings goals.
 *  9. Roth IRA, spread evenly over the 12 months before each year's deadline (Apr 16 – Apr 15).
 *  10. More 401(k), until it and the Roth IRA reach the retirement share of pre-tax pay (or the 401(k) limit).
 *  11. HSA (with a high-deductible health plan), spread to the yearly limit by Dec 31.
 *  12. Debts charging more than savings pays but no more than the expected return.
 *  13. Anything left: extra savings. Debts charging no more than savings pays only get their minimum.
 *
 * A paycheck split so part of it lands in savings (core/deposits): that part covers Must pay only when
 * what lands in checking can't (the plan says to move it), and otherwise pays for the savings steps
 * (4, 6, 7, 8, 13) first, wherever they are in the list. The other steps use what lands in checking.
 *
 * Fixed costs scale with each paycheck's share of monthly take-home pay, so a year of paychecks covers
 * a year of costs. Debts are simulated forward (interest, minimums, extra payments), so a debt paid
 * off in one period frees its minimum in the next.
 */
import { addDays, addMonths, advance, daysBetween, formatDate, formatMonth, monthlyEquivalent, parseDate, rollForward, type Frequency, type ISODate } from "./dates";
import { payPeriodFor, shiftPayday, startShare, type PaydayShift } from "./paydays";
import { formatMoney } from "./money";
import { paymentToPayOffBy } from "./payoff";
import { toSavingsCents, type DepositPlan } from "./deposits";

export interface PlanSettings {
  /** Expected yearly return on retirement investing; debts above it are paid before investing more. */
  expectedReturn: number;
  /** Months of expenses to keep in checking. */
  cushionMonths: number;
  /** Months of expenses to build in savings. */
  emergencyMonths: number;
  /** Yearly interest your savings account pays; debts charging this or less never get extra payments. */
  savingsRate: number;
  /** Where savingsRate comes from: a savings account's name, or null when you typed it in Plan settings. */
  savingsRateFrom?: string | null;
  /** Share of pre-tax pay to save for retirement, your 401(k) and Roth IRA together; the plan stops adding to the 401(k) there. */
  retirementPct: number;
  /** Your own monthly everyday-spending figure; null = estimate it. */
  spendingMonthlyCents: number | null;
}

export const DEFAULT_PLAN_SETTINGS: PlanSettings = {
  expectedReturn: 0.075,
  cushionMonths: 1,
  emergencyMonths: 3,
  savingsRate: 0.04,
  retirementPct: 0.2,
  spendingMonthlyCents: null,
};

/** The first part of the emergency fund, built before debts and the Roth; the rest comes later. */
export const STARTER_EMERGENCY_MONTHS = 1;
/** A Roth year that's behind schedule jumps ahead once its deadline is this close. */
const ROTH_CATCH_UP_DAYS = 183;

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
  /** Raises and other lasting changes: from the payday `effectiveOn` on, take-home is the new amount. */
  changes?: PayChange[];
  /** Where each paycheck is deposited, when part of it goes to savings. Absent: all to checking. */
  deposit?: DepositPlan | null;
}

export interface PayChange {
  effectiveOn: ISODate;
  netPerPaycheckCents: number;
  note?: string | null;
}

/** The latest pay change on or before `scheduled`, if any. */
function changeOn(changes: PayChange[] | undefined, scheduled: ISODate): PayChange | undefined {
  let hit: PayChange | undefined;
  for (const c of changes ?? []) if (c.effectiveOn <= scheduled && (!hit || c.effectiveOn > hit.effectiveOn)) hit = c;
  return hit;
}

/** A regular paycheck's take-home on a scheduled payday: after the latest raise/change by then, else the usual amount. */
export function regularNetOn(i: Pick<PlanIncome, "netPerPaycheckCents" | "changes">, scheduled: ISODate): number {
  return changeOn(i.changes, scheduled)?.netPerPaycheckCents ?? i.netPerPaycheckCents;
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
  /** The part that's deposited straight into savings (a split paycheck). */
  toSavingsCents?: number;
  /** The savings accounts it goes to. */
  savingsTo?: string[];
}

export interface PlanBill {
  name: string;
  amountCents: number;
  frequency: Frequency;
  nextChargeOn?: ISODate | null;
  /** Name of the card it's charged to (paid with that card's bill), if any. */
  onCard?: string | null;
  /** That card's `ref`: two cards can share a name. */
  onCardRef?: string | null;
  /** That card is paid in full each month. */
  onCardPaidInFull?: boolean;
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
  /** Payment due day of the month. */
  dueDay?: number | null;
  /** The card's own name (the dated payment list is per card). */
  cardName?: string;
  /** Its dated payment's `ref` ("card:3"): two cards can share a name. */
  ref?: string;
  /** 0% offers: the special-rate row, and money already set aside toward paying it off. */
  promoId?: number;
  setAsideCents?: number;
  /** A card's recurring extra payment (every month, no end date), on top of the minimum. */
  recurringExtraCents?: number;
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
  /** Cards: the minimum on this payment (0% offers pay only this until the payoff). */
  minimumCents?: number | null;
  /** The first amount is an estimate (no statement yet). */
  estimated?: boolean;
  /**
   * Cards paid in full: what you usually buy on it in a month. The first bill is money already spent, so
   * this goes on the later ones and is left out of everyday spending (else it would count twice).
   */
  usualSpendingCents?: number;
  /** The same for the first bill, when its statement is still open: what you'll likely buy before it closes. */
  untilCloseCents?: number;
  detail?: string;
  /** Cards: extra paid on top, included in `amountCents` (first payment) and `laterAmountCents` (later ones). */
  extraCents?: number;
  laterExtraCents?: number;
  /** Cards: a one-time extra for a later due date (set after the next one was already paid). */
  laterOnceExtra?: { dueOn: ISODate; cents: number };
  /** Display only: paid automatically (cards with autopay). Unknown (undefined) for loans and bills. */
  autopay?: boolean;
  /** What it is, for "Mark paid": "card:3", "loan:1", "bill:7". */
  ref?: string;
  /** Already paid toward a due date (marked paid), by due date. Comes off that date's amount. */
  paid?: Record<ISODate, number>;
  /** Only the first date (a loan paid off by its last payment). */
  once?: boolean;
}

export interface PlanInput {
  today: ISODate;
  settings: PlanSettings;
  income: PlanIncome[];
  bills: PlanBill[];
  /** `label`: the plan line's name ("Debit spending" when it all comes from checking). */
  spending: {
    monthlyCents: number;
    source: "history" | "debit" | "limits" | "override" | "none";
    /** How the figure was worked out. */
    detail: string;
    label?: string;
    /** The part bought on each account, by account id (debit accounts with their own analysis aren't listed). */
    byAccount?: Record<number, number>;
  };
  debts: PlanDebt[];
  scheduled: PlanScheduled[];
  checking: { balanceCents: number; minBalanceCents: number; count: number };
  savings: { balanceCents: number; minBalanceCents: number; count: number };
  goals: { name: string; monthlyCents: number }[];
  match: null | { accountName: string; currentPct: number; targetPct: number; monthlyCostCents: number; missedAnnualCents: number };
  k401: null | {
    accountName: string;
    extraMonthlyRoomCents: number;
    /** Set when the room is cut to reach this share of pre-tax pay (401(k) and Roth IRA together), not the 401(k) limit. */
    cappedAtPct?: number;
  };
  /** A health savings account (needs a high-deductible health plan). */
  hsa?: null | {
    accountName: string;
    /** Open tax years (the previous one until Apr 15) with room left. */
    rooms: { taxYear: number; deadline: ISODate; roomLeftCents: number }[];
    /** Limit by year for later years; a year not listed uses the latest one before it. */
    yearlyLimits: Record<number, number>;
  };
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
  /** The longer "how it's worked out", shown on request. */
  explain?: string;
  /** What makes up this line (bills, minimums), each at its full amount. */
  items?: { label: string; amountCents: number; detail?: string }[];
}
export type StepKind = "match" | "cushion" | "emergency" | "goal" | "debt_high" | "roth" | "setaside" | "k401" | "hsa" | "debt_low" | "extra";
export interface PlanStep extends PlanLine {
  kind: StepKind;
  /** Done through payroll at work, not by moving money from this paycheck. */
  payroll?: boolean;
  /** Paid by the part of the paycheck deposited straight into savings. */
  fromSplitCents?: number;
}
export interface PlanDue {
  date: ISODate;
  name: string;
  kind: PlanScheduled["kind"];
  amountCents: number | null;
  detail?: string;
  /** An estimate (e.g. a statement that isn't out yet: about the current balance). */
  estimated?: boolean;
  /** Part of the amount that comes from money set aside in savings (0% payoffs). */
  fromSavingsCents?: number;
  minimumCents?: number | null;
  /** Cards: extra paid on top, included in the amount. */
  extraCents?: number;
  /** Display only: paid automatically. Undefined = not known. */
  autopay?: boolean;
  /** A one-time payoff of a 0% balance: you make it; autopay won't send it. */
  payoff?: boolean;
  /** What it is, for "Mark paid" (see PlanScheduled). */
  ref?: string;
  /** Already paid toward this due date; `amountCents` is what's left (0 = paid). */
  paidCents?: number;
  /** A card bill that isn't known yet: what's usually bought on the card in a month. */
  usualSpendingCents?: number;
  /** Those purchases are only the ones until the open statement closes, not a whole month's. */
  usualUntilClose?: boolean;
  /** Its purchases are on the later bills (this one closed already), not in everyday spending. */
  usualLater?: boolean;
}

/** A dated payment with something paid toward it and nothing left (an amount not known yet isn't "nothing"). */
export const isPaidDue = (d: PlanDue) => (d.paidCents ?? 0) > 0 && d.amountCents === 0;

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
  /** Deposited straight into savings (a split paycheck), and the accounts it goes to. */
  toSavingsCents: number;
  savingsTo: string[];
  /** What lands in checking doesn't cover Must pay: move this much from savings before the due dates. */
  moveFromSavingsCents: number;
  steps: PlanStep[];
  dues: PlanDue[];
  /** About what's in checking when this pay arrives, before it's added. */
  checkingBeforeCents: number;
  /** About what's left in checking at the end, after must-pays and the steps that leave checking. */
  checkingAfterCents: number;
  /** Short: what checking can't cover either, and the day it would run out. Null when checking covers it. */
  uncovered: { cents: number; by: ISODate } | null;
}

export interface Plan {
  view: PlanView;
  settings: PlanSettings;
  /** Take-home averaged over a year (26 biweekly paychecks ÷ 12): what costs are spread over. */
  monthlyIncomeCents: number;
  /** Take-home in a normal month: 4 weekly or 2 biweekly paychecks, without the months that get an extra one. */
  typicalMonthIncomeCents: number;
  /** In the next 12 full months: the months with more paydays than normal, and how much more comes in. */
  extraPaydayMonths: { month: string; extraCents: number }[];
  monthlyExpensesCents: number;
  expenseParts: { billsCents: number; spendingCents: number; minimumsCents: number };
  spending: PlanInput["spending"];
  cushion: { targetCents: number; balanceCents: number; gapCents: number; fromMinimum: boolean; minBalanceCents: number };
  emergency: { targetCents: number; balanceCents: number; gapCents: number };
  /** Payments due before the first payday in the plan, paid from what's in checking now. */
  beforeNextPay: { until: ISODate | null; dues: PlanDue[]; knownCents: number; checkingCents: number; shortCents: number; moveToSavingsCents: number };
  periods: PlanPeriod[];
  /** The 401(k) match you're missing, whether or not this paycheck can pay for it. */
  match: PlanInput["match"];
  /** 0% offers (purchases, balance transfers) with an end date: what to set aside and when to pay off. */
  zeroOffers: ZeroOffer[];
  /** Heads-ups for the top of the page (a 0% offer ending within 3 months). */
  flags: string[];
  /** Debts the plan pays extra on before investing, and those it pays after. */
  highRateDebts: { name: string; apr: number }[];
  lowRateDebts: { name: string; apr: number }[];
  /** Debts charging no more than savings pays: only ever their minimum. */
  cheapDebts: { name: string; apr: number }[];
  notes: string[];
}

const money = (c: number) => formatMoney(c);
const pct = (r: number) => `${+(r * 100).toFixed(2)}%`;
const AVG_DAYS_PER_MONTH = 365.25 / 12;

/** One paycheck: a one-time amount if set, else the share of the period worked after a recent start. */
export function paycheckOn(i: PlanIncome, scheduled: ISODate): PayPart {
  const part = paycheckAmount(i, scheduled);
  const toSavings = toSavingsCents(part.amountCents, i.deposit);
  if (toSavings <= 0) return part;
  const d = i.deposit!;
  const savingsTo = [...(d.main.toSavings && d.main.name ? [d.main.name] : []), ...d.splits.filter((x) => x.toSavings).map((x) => x.name)];
  return { ...part, toSavingsCents: toSavings, savingsTo };
}

function paycheckAmount(i: PlanIncome, scheduled: ISODate): PayPart {
  const date = shiftPayday(scheduled, i.paydayShift ?? "before");
  const moved = date !== scheduled ? `moved from ${formatDate(scheduled, { year: false })} (${isBusinessDayLabel(scheduled)})` : null;
  const change = changeOn(i.changes, scheduled);
  const regular = change?.netPerPaycheckCents ?? i.netPerPaycheckCents;
  const base = { name: i.name, regularCents: regular, date, scheduled };
  const adj = i.adjustments?.find((a) => a.payDate === scheduled);
  if (adj) return { ...base, amountCents: adj.netCents, note: [adj.note || "one-time amount", moved].filter(Boolean).join("; ") };
  const s = startShare(payPeriodFor(scheduled, i.payFrequency, i.payLagDays ?? 0), i.startDate);
  const amountCents = Math.round(regular * s.share);
  const raised = change?.effectiveOn === scheduled ? `new amount from this paycheck${change.note ? ` (${change.note})` : ""}` : null;
  const partial =
    s.share < 1 && s.share > 0
      ? `first paycheck: ${s.worked} of ${s.total} workdays, about ${formatMoney(amountCents)}${(i.payLagDays ?? 0) > 0 ? "; the pay you're behind comes in your last paycheck after you leave" : ""}`
      : null;
  return { ...base, amountCents, note: [raised, partial, moved].filter(Boolean).join("; ") || undefined };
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
      const once = !first && it.laterOnceExtra?.dueOn === d ? it.laterOnceExtra.cents : 0;
      const base = first || it.laterAmountCents === undefined ? it.amountCents : it.laterAmountCents;
      const amount = base == null ? null : base + once;
      const paid = it.paid?.[d] ?? 0;
      if (d >= from)
        out.push({
          date: d,
          name: it.name,
          kind: it.kind,
          // What's been paid toward this date comes off (a card statement still to come: shown as paid).
          amountCents: amount == null ? (paid > 0 ? 0 : null) : Math.max(0, amount - paid),
          ...(paid > 0 ? { paidCents: paid } : {}),
          ref: it.ref,
          detail: it.detail,
          estimated: first ? it.estimated : it.laterAmountCents == null ? undefined : it.estimated || undefined,
          minimumCents: it.minimumCents,
          extraCents: (first ? it.extraCents : (it.laterExtraCents ?? 0) + once) || undefined,
          autopay: it.autopay,
          ...(first && it.untilCloseCents ? { usualSpendingCents: it.untilCloseCents, usualUntilClose: true } : {}),
          ...(first && !it.untilCloseCents && it.usualSpendingCents ? { usualLater: true } : {}),
          ...(!first && it.usualSpendingCents ? { usualSpendingCents: it.usualSpendingCents } : {}),
        });
      if (it.once) break;
      d = advance(d, it.frequency);
      first = false;
    }
  }
  return out.sort((a, b) => a.date.localeCompare(b.date) || a.name.localeCompare(b.name));
}

const firstOfMonth = (d: ISODate) => `${d.slice(0, 7)}-01`;

/** Paydays in a normal month, for pay that some months get more of (weekly: 4, some months 5). */
const TYPICAL_PAYDAYS: Partial<Record<Frequency, number>> = { weekly: 4, biweekly: 2, semimonthly: 2, monthly: 1 };

/** The next 12 full months with more paydays than normal (by scheduled payday), and the extra each brings. */
function extraPaydays(income: PlanIncome[], today: ISODate): { month: string; extraCents: number }[] {
  const from = nextMonth(firstOfMonth(today));
  const extra = new Map<string, number>();
  for (const i of income) {
    const normal = TYPICAL_PAYDAYS[i.payFrequency];
    if (normal == null) continue;
    const byMonth = new Map<string, { n: number; cents: number[] }>();
    // By the scheduled payday: a payday on the 1st that falls on a weekend arrives the month before, but isn't an extra one.
    for (const part of payEvents([i], from, addMonths(from, 12)).flatMap((e) => e.parts)) {
      const m = part.scheduled.slice(0, 7);
      if (m < from.slice(0, 7)) continue;
      const x = byMonth.get(m) ?? { n: 0, cents: [] };
      x.n++;
      x.cents.push(part.regularCents);
      byMonth.set(m, x);
    }
    for (const [m, x] of byMonth) {
      if (x.n <= normal) continue;
      extra.set(m, (extra.get(m) ?? 0) + x.cents.slice(normal).reduce((a, b) => a + b, 0));
    }
  }
  return [...extra.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([month, extraCents]) => ({ month, extraCents }));
}
const nextMonth = (d: ISODate) => {
  const [y, m] = d.split("-").map(Number);
  return m === 12 ? `${y + 1}-01-01` : `${y}-${String(m + 1).padStart(2, "0")}-01`;
};

/** Is this dated payment for that card? By `ref` when both have one, else by name. */
const paysCard = (due: { kind: string; name: string; ref?: string }, d: PlanDebt) => due.kind === "card" && (due.ref && d.ref ? due.ref === d.ref : due.name === (d.cardName ?? d.name));
const isOnCard = (b: PlanBill, card: { name: string; ref?: string }) => !!b.onCard && (b.onCardRef && card.ref ? b.onCardRef === card.ref : b.onCard === card.name);

/** "a month before" the 0% ends, or just "before" when it's closer than that. */
const howEarly = (payoffBy: ISODate, endsOn: ISODate) => (addMonths(payoffBy, 1) <= endsOn ? "a month before" : "before");

/**
 * Fold 0% payoffs into the dated list for [from, to): the payoff replaces (or adds to) that card's
 * payment on its date; other card payments get the "to clear it by…" note.
 */
function withPayoffs(dues: PlanDue[], debts: SimDebt[], from: ISODate, to: ISODate): PlanDue[] {
  const out = dues.map((d) => ({ ...d }));
  for (const d of debts) {
    if (!d.zero) continue;
    const card = d.cardName ?? d.name;
    const whole = d.name === card;
    if (d.zero.paidOff) {
      if (whole) for (const due of out) if (paysCard(due, d)) Object.assign(due, { amountCents: null, detail: "New charges only; the 0% balance is paid off" });
      continue;
    }
    if (d.balanceCents <= 0) continue;
    // What can be paid by then; the rest (if any) starts charging interest.
    const pay = payoffCents(d);
    const fromSavings = Math.min(d.zero.saved, pay);
    const left = d.balanceCents - pay;
    const when = howEarly(d.zero.payoffBy, d.promoEndsOn!);
    const payoffDetail = `${left > 0 ? `Pay ${money(pay)} of ${whole ? "the 0% balance" : d.name}` : `Pay off ${whole ? "the 0% balance" : d.name} (${money(pay)})`} ${when} the 0% ends ${formatDate(d.promoEndsOn)}${fromSavings > 0 ? `; ${money(fromSavings)} comes from your set-aside in savings` : ""}${left > 0 ? `. About ${money(left)} starts charging interest after that` : ""}`;
    if (d.zero.payoffBy >= from && d.zero.payoffBy < to) {
      const due = out.find((x) => paysCard(x, d) && x.date === d.zero!.payoffBy);
      if (due) {
        due.amountCents = whole ? pay : (due.amountCents ?? 0) + Math.max(0, pay - Math.min(d.minPaymentCents, d.balanceCents));
        due.detail = payoffDetail;
        // Never more from savings than the payment itself (part of it may be marked paid already).
        due.fromSavingsCents = Math.min(due.amountCents, (due.fromSavingsCents ?? 0) + fromSavings);
        due.autopay = false; // a one-time payoff isn't what autopay sends: you make this payment
        due.payoff = true;
      } else {
        out.push({ date: d.zero.payoffBy, name: card, kind: "card", ref: d.ref, amountCents: pay, detail: payoffDetail, fromSavingsCents: fromSavings, autopay: false, payoff: true });
      }
    } else if (d.zero.payoffBy >= to) {
      const m = setAsideMonthly(d.balanceCents, d.zero.saved, d.minPaymentCents, from, d.zero.payoffBy, d.recurringExtraCents);
      for (const due of out) {
        if (!paysCard(due, d)) continue;
        const note = `0% ends ${formatDate(d.promoEndsOn)} · to clear it by ${formatDate(d.zero.payoffBy)} you'd need ${money(m.monthlyToClear)} a month`;
        if (whole) {
          const minimum = Math.min(due.minimumCents ?? d.minPaymentCents, d.balanceCents);
          const extra = Math.min(due.extraCents ?? 0, d.balanceCents - minimum);
          due.amountCents = Math.max(0, minimum + extra - (due.paidCents ?? 0));
          due.detail = `Minimum ${money(minimum)}${extra > 0 ? ` + ${money(extra)} extra` : ""} · ${note}`;
        } else due.detail = `${due.detail ? `${due.detail} · ` : ""}${d.name}: ${note}`;
      }
    }
  }
  return out.sort((a, b) => a.date.localeCompare(b.date) || a.name.localeCompare(b.name));
}

/**
 * Card bills that aren't known yet: about what you usually buy on the card, plus the subscriptions
 * charged to it. (A card with a 0% part keeps its monthly share of that part, and adds the purchases.)
 */
function withCardEstimates(dues: PlanDue[], bills: PlanBill[]): PlanDue[] {
  return dues.map((d) => {
    if (d.kind !== "card") return d;
    const { usualSpendingCents: usual = 0, usualUntilClose, usualLater, ...due } = d;
    const bought = usualUntilClose ? `you'll likely buy on it before the statement closes` : "you usually buy on it in a month";
    if (due.amountCents != null) {
      if (usual <= 0 || due.paidCents) return due;
      return { ...due, amountCents: due.amountCents + usual, estimated: true, detail: `${due.detail ? `${due.detail} · ` : ""}includes about ${money(usual)} ${bought}` };
    }
    const subs = bills.filter((b) => isOnCard(b, due));
    const subsCents = subs.reduce((s, b) => s + monthlyEquivalent(b.amountCents, b.frequency), 0);
    // An extra paid on top every month still goes out when the statement isn't known yet.
    const extra = due.extraCents ?? 0;
    if (usual + subsCents + extra <= 0) return due;
    const parts = [
      usual > 0 ? `About what ${bought} (${money(usual)})` : null,
      subsCents > 0 ? `${usual > 0 ? "the" : "About the"} subscriptions on it (${subs.map((b) => b.name).join(", ")})` : null,
      extra > 0 ? `${money(extra)} extra payment` : null,
    ].filter(Boolean);
    return { ...due, amountCents: usual + subsCents + extra, estimated: true, detail: `${parts.join(" + ")}${usual > 0 ? "" : usualLater ? "; what you buy on it now is on the next bill" : "; new spending on it is in Everyday spending"}` };
  });
}

/** The due date on which `available` stops covering the payments, in date order; the last one when only undated costs run it out. */
function runsOutOn(dues: PlanDue[], available: number): ISODate | null {
  let left = available;
  for (const d of dues) {
    left -= (d.amountCents ?? 0) - (d.fromSavingsCents ?? 0);
    if (left < 0) return d.date;
  }
  return dues.at(-1)?.date ?? null;
}

interface SimDebt extends PlanDebt {
  /** Monthly payment that clears store financing before its deadline. */
  deadlineMonthlyCents: number;
  deferred: boolean;
  backChargeApplied: boolean;
  /**
   * 0% offer: when to pay it off, and what's been set aside so far (simulated forward). `earlyBy` is the
   * usual date, a month before the end; `waiting` when money is too tight for it, so it's the last due
   * date before the end instead. `shortCents` can't be covered even then.
   */
  zero?: { payoffBy: ISODate; earlyBy: ISODate; waiting: boolean; urgent: boolean; saved: number; shortCents: number; paidOff?: boolean };
}

/** After the payoff: nothing owed, or what couldn't be covered, now an ordinary balance. */
function settlePayoff(d: SimDebt) {
  d.balanceCents -= payoffCents(d);
  if (d.balanceCents > 0) d.zero = undefined;
  else d.zero = { ...d.zero!, paidOff: true, saved: 0 };
}

/** What the 0% payoff pays: the balance, less what can't be covered. */
const payoffCents = (d: SimDebt) => Math.max(Math.min(d.minPaymentCents, d.balanceCents), d.balanceCents - (d.zero?.shortCents ?? 0));

function monthsUntil(from: ISODate, to: ISODate) {
  return Math.max(1, Math.ceil(daysBetween(from, to) / AVG_DAYS_PER_MONTH));
}

/** Monthly payments from `from` through `to` inclusive (Dec 11 to Jun 11 is 7), so every caller agrees whatever day it starts. */
function paymentsUntil(from: ISODate, to: ISODate) {
  return Math.max(1, Math.round(daysBetween(from, to) / AVG_DAYS_PER_MONTH) + 1);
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

export interface ZeroOffer {
  debtId: string;
  promoId?: number;
  name: string;
  cardName: string;
  endsOn: ISODate;
  /** When to pay it off: the last due date on or before a month before the end (or the next one, if that's passed). */
  payoffBy: ISODate;
  /** The usual payoff date has passed: pay it off now. */
  urgent: boolean;
  /** Paying it off a month early would leave you short, so it's planned for the last due date before the end. */
  waiting: boolean;
  /** Close enough to be checked against the money you'll have by then, not just a normal month's budget. */
  checked: boolean;
  /** The card's next due date, when only the minimum is required. */
  nextDueOn: ISODate | null;
  /** The rate on whatever is left after `endsOn`. */
  afterApr: number;
  balanceCents: number;
  setAsideCents: number;
  minimumCents: number;
  /** Extra you already pay on it every month, on top of the minimum. */
  extraCents: number;
  /** Total a month (minimum included) that clears it by `payoffBy`. */
  monthlyToClearCents: number;
  /** Of that, what goes to savings each month (the rest is the minimum). */
  setAsideMonthlyCents: number;
  /**
   * About how much will still be owed after the payoff, and start charging interest. 0 = covered.
   * Payoffs in the next 3 months: what checking and your pay can't cover by then, after must-pays.
   * Later ones: what a normal month's left-over money can't set aside, earliest payoff first. Both are
   * at-best figures: steps before set-asides (emergency fund, Roth) can take some of that money too.
   */
  shortCents: number;
  /** A normal month's left-over money this offer gets, at best (see shortCents). */
  fundedMonthlyCents: number;
  /** Months of set-asides until payoffBy. */
  monthsLeft: number;
}

const FREQ_WORDS: Record<Frequency, string> = {
  weekly: "weekly",
  biweekly: "every 2 weeks",
  semimonthly: "twice a month",
  monthly: "monthly",
  quarterly: "quarterly",
  semiannual: "every 6 months",
  annual: "yearly",
};

/** The `day`-of-month date in the month of `d`, clamped to short months. */
function dayInMonth(d: ISODate, day: number): ISODate {
  const [y, m] = d.split("-").map(Number);
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return `${y}-${String(m).padStart(2, "0")}-${String(Math.min(day, last)).padStart(2, "0")}`;
}

/** The last `day`-of-month date on or before `d`. */
export function lastDueOnOrBefore(d: ISODate, day: number): ISODate {
  const here = dayInMonth(d, day);
  return here <= d ? here : dayInMonth(addMonths(`${d.slice(0, 7)}-01`, -1), day);
}

/** A due day that falls in [from, to), if any. */
function dueIn(day: number | null | undefined, from: ISODate, to: ISODate): ISODate | null {
  if (!day) return null;
  for (const m of [from, addMonths(`${from.slice(0, 7)}-01`, 1)]) {
    const d = dayInMonth(m, day);
    if (d >= from && d < to) return d;
  }
  return null;
}

/** 0% offers that end: on purchases or a balance transfer (not store financing, which has its own rule). */
function isZeroOffer(d: PlanDebt) {
  return d.deferredInterestCents == null && !!d.promoEndsOn && d.afterPromoApr != null && d.apr < d.afterPromoApr;
}

/** When a 0% offer should be paid off: a month before it ends, on the card's due date. */
export function zeroPayoffDate(endsOn: ISODate, dueDay: number | null | undefined, today: ISODate): { payoffBy: ISODate; urgent: boolean } {
  const target = addMonths(endsOn, -1);
  const planned = dueDay ? lastDueOnOrBefore(target, dueDay) : target;
  if (planned >= today) return { payoffBy: planned, urgent: false };
  // Too late for that: the next due date before the offer ends, else the end date itself.
  const next = dueDay ? dueIn(dueDay, today, addDays(endsOn, 1)) : null;
  return { payoffBy: next ?? (endsOn >= today ? endsOn : today), urgent: true };
}

/** Monthly set-aside so the balance (after minimums) is saved by `payoffBy`. */
function setAsideMonthly(balance: number, saved: number, minimum: number, from: ISODate, payoffBy: ISODate, extra = 0) {
  const months = paymentsUntil(from, payoffBy);
  const total = Math.max(0, Math.ceil((balance - saved) / months));
  // A recurring extra payment counts toward the payoff too, so it isn't also set aside.
  const paidMonthly = Math.min(balance, minimum + extra);
  return { months, monthlyToClear: total, setAside: Math.max(0, Math.ceil((balance - saved - paidMonthly * months) / months)) };
}

/** Payoffs this close are checked against the money you'll actually have; later ones against a normal month. */
const ZERO_DECIDE_DAYS = 92;

/** Bills with no date to place them by: from the bank with no next charge date, or on a paid-in-full card with no due day. */
function undatedBills(input: PlanInput): PlanBill[] {
  const datedCards = input.scheduled.filter((x) => x.kind === "card");
  return input.bills.filter((b) => (!b.onCard && !b.nextChargeOn) || (b.onCard && b.onCardPaidInFull && !datedCards.some((c) => isOnCard(b, c))));
}

/** Everyday spending left after the purchases that are counted in a card's bill instead. */
function unbilledSpending(input: PlanInput): number {
  return Math.max(0, input.spending.monthlyCents - input.scheduled.reduce((s, x) => s + (x.usualSpendingCents ?? 0), 0));
}

/**
 * When to pay off each 0% balance that comes due soon. A month early is the plan's rule, but only when the
 * money is there: if paying then would take checking below the bank's minimum before the payday after the
 * offer's last due date, pay the minimum and wait for that last due date. What still can't be covered is
 * `shortCents`. Needs a checking account to judge by; without one the early date stands. Returns the debts
 * it could judge.
 */
function decidePayoffs(input: PlanInput, debts: SimDebt[]): Set<string> {
  const { today } = input;
  const near = debts.filter((d) => d.zero && daysBetween(today, d.zero.payoffBy) <= ZERO_DECIDE_DAYS).sort((a, b) => a.zero!.payoffBy.localeCompare(b.zero!.payoffBy));
  const decided = new Set<string>();
  if (near.length === 0 || input.checking.count === 0) return decided;
  const lastDue = (d: SimDebt) => {
    const last = d.dueDay ? lastDueOnOrBefore(d.promoEndsOn!, d.dueDay) : d.promoEndsOn!;
    return last > d.zero!.payoffBy ? last : d.zero!.payoffBy;
  };
  const lastOfAll = near.map(lastDue).sort().at(-1)!;
  const end = addDays(lastOfAll, 40);
  const pays = payEvents(input.income, today, end);
  if (pays.length === 0) return decided;

  // Checking day by day with only must-pays: every 0% card at its minimum, no payoffs yet.
  const noPayoff = debts.map((d) => (d.zero ? { ...d, zero: { ...d.zero, payoffBy: end } } : d));
  const dues = withCardEstimates(withPayoffs(duesBetween(input.scheduled, today, end), noPayoff, today, end), input.bills);
  const change = new Map<ISODate, number>();
  const add = (on: ISODate, cents: number) => change.set(on, (change.get(on) ?? 0) + cents);
  for (const e of pays) add(e.date, e.amountCents);
  for (const d of dues) add(d.date, -(d.amountCents ?? 0));
  const monthly =
    unbilledSpending(input) +
    undatedBills(input).reduce((s, b) => s + monthlyEquivalent(b.amountCents, b.frequency), 0) +
    debts.reduce((s, d) => s + (d.dueDay ? 0 : Math.min(d.minPaymentCents, d.balanceCents)) + Math.max(0, d.deadlineMonthlyCents - d.minPaymentCents), 0);
  const days: { on: ISODate; left: number }[] = [];
  let left = input.checking.balanceCents - input.checking.minBalanceCents;
  for (let on = today; on < end; on = addDays(on, 1)) {
    left += (change.get(on) ?? 0) - monthly / AVG_DAYS_PER_MONTH;
    days.push({ on, left });
  }

  for (const d of near) {
    const z = d.zero!;
    const last = lastDue(d);
    const nextPay = pays.find((e) => e.date > last)?.date;
    const until = nextPay ? addDays(nextPay, -1) : last;
    // The minimums already counted above, through that day. What's marked paid is off the balance, so it isn't a payment to come.
    const monthlyPay = Math.min(d.minPaymentCents + (d.recurringExtraCents ?? 0), d.balanceCents);
    const minimums = (through: ISODate) =>
      d.dueDay
        ? dues.filter((x) => paysCard(x, d) && x.date <= through).reduce((s, x) => s + Math.max(0, monthlyPay - (x.paidCents ?? 0)), 0)
        : (Math.min(d.minPaymentCents, d.balanceCents) * (daysBetween(today, through) + 1)) / AVG_DAYS_PER_MONTH;
    const need = (on: ISODate) => Math.max(0, d.balanceCents - z.saved - minimums(on));
    // After the payoff there are no more minimums, so later days keep that money.
    const lowest = (on: ISODate) => Math.min(...days.filter((x) => x.on >= on && x.on <= until).map((x) => x.left + minimums(x.on) - minimums(on)));
    const shortOn = (on: ISODate) => Math.max(0, Math.ceil(need(on) - Math.max(0, lowest(on))));
    let short = shortOn(z.payoffBy);
    if (short > 0 && last > z.payoffBy) {
      z.payoffBy = last;
      z.waiting = true;
      short = shortOn(last);
    }
    z.shortCents = short;
    decided.add(d.id);
    const paid = need(z.payoffBy) - short;
    const paidBefore = minimums(z.payoffBy);
    for (const x of days) if (x.on >= z.payoffBy) x.left += (short > 0 ? 0 : minimums(x.on) - paidBefore) - paid;
  }
  return decided;
}

/** The offers on one card (a card can have a 0% part on purchases and another on a balance transfer). */
export const offersOnCard = (offers: ZeroOffer[], cardId: number) => offers.filter((z) => z.debtId === `card-${cardId}` || z.debtId.startsWith(`card-${cardId}-`));

/** The payoff is this card's next payment (or it's due now, when the card has no due day). */
export const payoffIsNext = (z: ZeroOffer) => (z.nextDueOn != null ? z.payoffBy <= z.nextDueOn : z.urgent);

/** What to do about one 0% offer, in words. Every page shows this, so they can't disagree. */
export function zeroAdvice(z: ZeroOffer): string {
  const interest = `${pct(z.afterApr)} interest after ${formatDate(z.endsOn)}`;
  const required = z.minimumCents > 0 && z.minimumCents < z.balanceCents && z.nextDueOn;
  if (z.shortCents > 0) {
    const pay = z.balanceCents - z.shortCents;
    if (!z.checked) return `Your budget leaves about ${money(z.fundedMonthlyCents)} a month to set aside, not ${money(z.setAsideMonthlyCents)}. About ${money(z.shortCents)} would still be owed on ${formatDate(z.payoffBy)} and start charging ${interest}.`;
    return `You can pay about ${money(Math.max(0, pay))} of it by ${formatDate(z.payoffBy)}. The other ${money(z.shortCents)} starts charging ${interest}, unless you cover it from savings.`;
  }
  if (payoffIsNext(z)) {
    return `Pay it off by ${formatDate(z.payoffBy)}. ${required ? `The card only requires ${money(z.minimumCents)} then, but paying it all` : "That"} avoids ${interest}.`;
  }
  if (z.waiting) return `Pay the ${money(z.minimumCents)} minimum for now, then pay it off by ${formatDate(z.payoffBy)}, the last due date before the 0% ends. Paying it off sooner would leave you short.`;
  if (z.minimumCents + z.extraCents >= z.balanceCents) return "On track: the next payment clears it.";
  if (z.setAsideMonthlyCents <= 0) return `On track: ${z.setAsideCents > 0 ? "what you've set aside plus " : ""}${money(z.minimumCents + z.extraCents)} a month clears it by ${formatDate(z.payoffBy)}.`;
  return `Pay the ${money(z.minimumCents)} minimum${z.extraCents > 0 ? `, your ${money(z.extraCents)} extra` : ""} and set aside ${money(z.setAsideMonthlyCents)} a month, then pay it off by ${formatDate(z.payoffBy)}, ${howEarly(z.payoffBy, z.endsOn)} the 0% ends.`;
}

export function buildPlan(input: PlanInput, view: PlanView, count = 6): Plan {
  const { settings, today } = input;
  const notes = [...(input.notes ?? [])];
  const monthlyIncomeCents = input.income.reduce((s, i) => s + monthlyEquivalent(regularNetOn(i, today), i.payFrequency), 0);
  const typicalMonthIncomeCents = input.income.reduce((s, i) => s + (TYPICAL_PAYDAYS[i.payFrequency] != null ? regularNetOn(i, today) * TYPICAL_PAYDAYS[i.payFrequency]! : monthlyEquivalent(regularNetOn(i, today), i.payFrequency)), 0);
  const extraPaydayMonths = extraPaydays(input.income, today);
  // Bills paid from the bank, plus those on cards paid in full (they come back as the card payment).
  // Bills on a card you pay the minimum on only add to its balance; the minimum is what you pay.
  const billsCents = input.bills.filter((b) => !b.onCard || b.onCardPaidInFull).reduce((s, b) => s + monthlyEquivalent(b.amountCents, b.frequency), 0);
  const undatedBankBills = undatedBills(input);
  const spendingCents = input.spending.monthlyCents;
  // Purchases on cards paid in full are in those cards' bills; the rest is spent as you go.
  const spendingNowCents = unbilledSpending(input);

  const debts: SimDebt[] = input.debts
    .filter((d) => d.balanceCents > 0)
    .map((d) => ({ ...d, deferred: d.deferredInterestCents != null, backChargeApplied: false, deadlineMonthlyCents: 0 }));
  for (const d of debts) {
    // Store financing always gets cleared in time (back-interest otherwise).
    if (d.deferred) d.deadlineMonthlyCents = deadlinePayment(d, today);
    // 0% offers: minimum only, set the rest aside, pay it off a month before the end.
    if (isZeroOffer(d) && d.promoEndsOn! >= today) {
      const when = zeroPayoffDate(d.promoEndsOn!, d.dueDay, today);
      d.zero = { ...when, earlyBy: when.payoffBy, waiting: false, saved: Math.max(0, d.setAsideCents ?? 0), shortCents: 0 };
    }
  }
  const decided = decidePayoffs(input, debts);
  const zeroOffers: ZeroOffer[] = debts
    .filter((d) => d.zero)
    .map((d) => {
      const z = d.zero!;
      const m = setAsideMonthly(d.balanceCents, z.saved, d.minPaymentCents, today, z.payoffBy, d.recurringExtraCents);
      return {
        debtId: d.id,
        promoId: d.promoId,
        name: d.name,
        cardName: d.cardName ?? d.name,
        endsOn: d.promoEndsOn!,
        payoffBy: z.payoffBy,
        urgent: z.urgent,
        waiting: z.waiting,
        checked: decided.has(d.id),
        nextDueOn: d.dueDay ? dueIn(d.dueDay, today, addDays(today, 32)) : null,
        afterApr: d.afterPromoApr ?? d.apr,
        balanceCents: d.balanceCents,
        setAsideCents: z.saved,
        minimumCents: Math.min(d.minPaymentCents, d.balanceCents),
        extraCents: d.recurringExtraCents ?? 0,
        monthlyToClearCents: m.monthlyToClear,
        setAsideMonthlyCents: m.setAside,
        shortCents: z.shortCents,
        fundedMonthlyCents: m.setAside,
        monthsLeft: m.months,
      };
    });
  const minimumsCents = debts.reduce((s, d) => s + Math.min(d.minPaymentCents, d.balanceCents), 0);
  const monthlyExpensesCents = billsCents + spendingCents + minimumsCents;
  // Can a normal month pay for the set-asides? Earliest payoff gets the money first.
  let spareMonthly = Math.max(0, typicalMonthIncomeCents - monthlyExpensesCents);
  for (const z of [...zeroOffers].sort((a, b) => a.payoffBy.localeCompare(b.payoffBy))) {
    if (z.urgent || z.setAsideMonthlyCents <= 0) continue;
    const funded = Math.min(z.setAsideMonthlyCents, spareMonthly);
    spareMonthly -= funded;
    z.fundedMonthlyCents = funded;
    if (!z.checked) z.shortCents = (z.setAsideMonthlyCents - funded) * z.monthsLeft;
  }
  // One heads-up per offer: ending within 3 months, or more than the budget can pay off in time.
  const flags = zeroOffers
    .filter((z) => z.shortCents > 0 || addMonths(z.endsOn, -3) <= today)
    .map((z) => `${z.name}: ${money(z.balanceCents)} at 0% until ${formatDate(z.endsOn)}. ${zeroAdvice(z)}${z.setAsideCents > 0 ? ` You've set aside ${money(z.setAsideCents)}.` : ""}`);
  const totalSetAside = zeroOffers.reduce((s, z) => s + z.setAsideCents, 0);

  const checkingMin = input.checking.minBalanceCents;
  const cushionByMonths = Math.round(settings.cushionMonths * monthlyExpensesCents);
  const cushionTarget = Math.max(cushionByMonths, checkingMin);
  const emergencyTarget = Math.max(Math.round(settings.emergencyMonths * monthlyExpensesCents), input.savings.minBalanceCents);

  // Paydays far enough out for `count` periods (plus one to close the last paycheck period).
  const horizon = addDays(today, view === "month" ? 31 * (count + 1) : 62 * (count + 1));
  const events = payEvents(input.income, today, horizon);

  // Before the first payday: what's due now comes out of checking as it stands.
  const firstPay = events[0]?.date ?? null;
  const beforeDues = firstPay ? withCardEstimates(withPayoffs(duesBetween(input.scheduled, today, firstPay), debts, today, firstPay), input.bills) : [];
  for (const d of debts) {
    if (d.zero && firstPay && d.zero.payoffBy < firstPay) settlePayoff(d); // paid from checking and the set-aside
  }
  const knownCents = beforeDues.reduce((s, d) => s + (d.amountCents ?? 0) - (d.fromSavingsCents ?? 0), 0);
  const checkingCents = input.checking.balanceCents;
  const shortCents = Math.max(0, knownCents - checkingCents);
  // Money in checking beyond the cushion and what's due before payday belongs in savings.
  const excess = checkingCents - knownCents - cushionTarget;
  const moveToSavingsCents = input.checking.count > 0 && input.savings.count > 0 && excess >= 5_000 ? excess : 0;

  let cushionGap = Math.max(0, cushionTarget - (checkingCents - knownCents - moveToSavingsCents));
  // Money set aside for 0% payoffs sits in savings but isn't part of the emergency fund.
  const savingsForEmergency = Math.max(0, input.savings.balanceCents - totalSetAside);
  let emergencyGap = Math.max(0, emergencyTarget - savingsForEmergency - moveToSavingsCents);
  const starterTarget = Math.min(emergencyTarget, Math.round(STARTER_EMERGENCY_MONTHS * monthlyExpensesCents));
  const cushion = { targetCents: cushionTarget, balanceCents: checkingCents, gapCents: cushionGap, fromMinimum: checkingMin > cushionByMonths, minBalanceCents: checkingMin };
  const emergency = { targetCents: emergencyTarget, balanceCents: savingsForEmergency + moveToSavingsCents, gapCents: emergencyGap };

  // An "emergency fund" goal is what the emergency-fund step already builds; don't count it twice.
  const goals = input.goals.filter((g) => g.monthlyCents > 0 && !/emergency/i.test(g.name));
  if (goals.length < input.goals.filter((g) => g.monthlyCents > 0).length) {
    notes.push(`Your emergency fund goal is covered by the plan's emergency fund step (${settings.emergencyMonths} months of expenses), so it isn't counted twice.`);
  }

  // Roth room by tax year; a later year's room is the yearly limit, spread from Apr 16 to its Apr 15 deadline (step 9).
  const rothRooms = new Map<number, { deadline: ISODate; left: number }>();
  for (const r of input.roth?.rooms ?? []) rothRooms.set(r.taxYear, { deadline: r.deadline, left: Math.max(0, r.roomLeftCents) });
  // HSA room by tax year, used up as the periods go.
  const hsaRooms = new Map<number, { deadline: ISODate; left: number }>();
  for (const h of input.hsa?.rooms ?? []) hsaRooms.set(h.taxYear, { deadline: h.deadline, left: Math.max(0, h.roomLeftCents) });
  const hsaLimitFor = (y: number) => {
    const known = Object.keys(input.hsa?.yearlyLimits ?? {}).map(Number).filter((k) => k <= y);
    return known.length ? input.hsa!.yearlyLimits[Math.max(...known)] : null;
  };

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
  // What checking can't cover before payday is moved in from savings (the "Now" card says so), so it isn't missing here.
  let inChecking = checkingCents - knownCents - moveToSavingsCents + (input.checking.count > 0 ? shortCents : 0);
  for (const r of raws) {
    const f = r.share;
    const incomeCents = r.parts.reduce((s, p) => s + p.amountCents, 0);
    const live = debts.filter((d) => d.balanceCents > 0);

    // What's due in this window, on its real date (what's due before the first payday is paid from checking).
    const dueFrom = firstPay && r.start < firstPay ? firstPay : r.start;
    const periodDues = withCardEstimates(withPayoffs(duesBetween(input.scheduled, dueFrom, r.end), debts, dueFrom, r.end), input.bills);
    const dueItem = (d: PlanDue) => ({
      label: d.name,
      amountCents: (d.amountCents ?? 0) - (d.fromSavingsCents ?? 0),
      detail: [
        `due ${formatDate(d.date, { year: false })}`,
        d.paidCents ? (isPaidDue(d) ? `paid (${money(d.paidCents)})` : `${money(d.paidCents)} paid already`) : null,
        d.detail,
        d.fromSavingsCents ? `${money(d.fromSavingsCents)} more from your set-aside in savings` : null,
      ]
        .filter(Boolean)
        .join(" · "),
    });
    const total = (items: { amountCents: number }[]) => items.reduce((s, x) => s + x.amountCents, 0);

    // Fixed costs for this period: money leaving your bank before the next paycheck.
    const fixed: PlanLine[] = [];
    const billItems = periodDues.filter((d) => d.kind === "bill").map(dueItem);
    for (const b of undatedBankBills) {
      const amt = Math.round(monthlyEquivalent(b.amountCents, b.frequency) * f);
      if (amt > 0) billItems.push({ label: b.name, amountCents: amt, detail: `${FREQ_WORDS[b.frequency]} ${money(b.amountCents)} · ${b.onCard ? `on ${b.onCard}, which has no due day set` : "no due date set"}, so this paycheck's share` });
    }
    if (billItems.length) fixed.push({ key: "bills", label: "Bills & subscriptions", amountCents: total(billItems), detail: "Paid from your bank and due in this stretch", items: billItems });
    const cardItems = periodDues.filter((d) => d.kind === "card" && d.amountCents != null).map(dueItem);
    if (cardItems.length) fixed.push({ key: "cards", label: "Card payments", amountCents: total(cardItems), detail: "Due in this stretch. Subscriptions charged to a card are paid through it.", items: cardItems });
    const loanItems = periodDues.filter((d) => d.kind === "loan").map(dueItem);
    if (loanItems.length) fixed.push({ key: "loans", label: "Loan payments", amountCents: total(loanItems), detail: "Due in this stretch", items: loanItems });
    // Debts with no due day set: this paycheck's share of the minimum.
    const undatedMins: { label: string; amountCents: number; detail: string }[] = [];
    for (const d of live.filter((x) => !x.dueDay && !(x.zero && x.zero.payoffBy < r.end))) {
      const amt = Math.round(Math.min(d.minPaymentCents, d.balanceCents) * f);
      if (amt > 0) undatedMins.push({ label: d.name, amountCents: amt, detail: `minimum ${money(Math.min(d.minPaymentCents, d.balanceCents))} a month` });
    }
    if (undatedMins.length) fixed.push({ key: "minimums", label: "Minimum payments on debts", amountCents: total(undatedMins), detail: "No due day set, so this paycheck's share. Add a due day to place them on their date.", items: undatedMins });
    if (spendingNowCents > 0) {
      const share = Math.round(spendingNowCents * f);
      const inBills = spendingCents - spendingNowCents;
      const basis = input.spending.source === "override" ? "your own figure" : input.spending.source === "limits" ? "your spending limits" : "your recent average";
      fixed.push({
        key: "spending",
        label: input.spending.label ?? "Everyday spending",
        amountCents: share,
        detail: share === spendingNowCents ? `A month, based on ${basis}` : `${view === "month" ? "This stretch's" : "This paycheck's"} share of ${money(spendingNowCents)} a month, based on ${basis}`,
        explain: `${input.spending.detail}.${inBills > 0 ? ` About ${money(inBills)} of that goes on cards you pay in full, so it's counted in those cards' bills when they're due, not here.` : ""}`,
      });
    }

    // Store financing: extra beyond the minimum so it's cleared before back-interest.
    const deadlinePaid = new Map<string, number>();
    for (const d of live.filter((x) => x.deferred && x.deadlineMonthlyCents > 0 && x.promoEndsOn && x.promoEndsOn >= r.start)) {
      const paid = Math.min(d.balanceCents, Math.round(Math.max(d.deadlineMonthlyCents, d.minPaymentCents) * f));
      deadlinePaid.set(d.id, paid);
      const extra = Math.max(0, paid - Math.round(Math.min(d.minPaymentCents, d.balanceCents) * f));
      if (extra > 0)
        fixed.push({
          key: `deadline-${d.id}`,
          label: `${d.name}: clear by ${formatDate(d.promoEndsOn)}`,
          amountCents: extra,
          detail: `On top of the minimum, so it's gone in time (${money(d.deadlineMonthlyCents)} a month in all). Otherwise about ${money(d.deferredInterestCents ?? 0)} of back-interest is added at once.`,
        });
    }
    // 0% offers: the payoff itself is in the card payment above (a must-pay). The monthly set-aside
    // until then is optional, so it's a step below; whatever is skipped raises the later set-asides.
    const setAsideNow = new Map<string, number>(); // added to the set-aside at the end of the period
    const setAsideWants: { d: SimDebt; amt: number }[] = [];
    for (const d of live.filter((x) => x.zero && !x.zero.paidOff)) {
      const z = d.zero!;
      if (z.payoffBy < r.end) {
        deadlinePaid.set(d.id, payoffCents(d));
        continue;
      }
      const m = setAsideMonthly(d.balanceCents, z.saved, d.minPaymentCents, r.start, z.payoffBy, d.recurringExtraCents);
      const amt = Math.round(m.setAside * f);
      if (amt > 0) setAsideWants.push({ d, amt });
    }
    const fixedCents = fixed.reduce((s, x) => s + x.amountCents, 0);
    const spareCents = incomeCents - fixedCents;

    // A split paycheck: the part deposited into savings covers Must pay only when what lands in checking
    // can't (moved from savings); the rest of it pays for the savings steps first.
    const directCents = r.parts.reduce((sum, x) => sum + (x.toSavingsCents ?? 0), 0);
    const savingsTo = [...new Set(r.parts.flatMap((x) => x.savingsTo ?? []))];
    const moveFromSavingsCents = spareCents >= 0 ? Math.max(0, fixedCents - (incomeCents - directCents)) : 0;
    let direct = spareCents >= 0 ? directCents - moveFromSavingsCents : 0;

    // Spare money, in priority order. `spare` is what's left in checking; `direct`, in savings.
    let spare = Math.max(0, spareCents) - direct;
    const steps: PlanStep[] = [];
    let fromSplit = 0;
    /** Takes up to `want`; a savings step (`toSavings`) takes from what's already in savings first. */
    const take = (want: number, toSavings = false) => {
      let w = Math.max(0, Math.round(want));
      fromSplit = toSavings ? Math.min(direct, w) : 0;
      direct -= fromSplit;
      w -= fromSplit;
      const x = Math.min(spare, w);
      spare -= x;
      return fromSplit + x;
    };
    const where = savingsTo.length ? savingsTo.join(" and ") : "savings";
    /** The last savings step's share from the split, for its step. */
    const split = (x: number) =>
      fromSplit > 0 ? { fromSplitCents: fromSplit, note: fromSplit >= x ? ` It already goes to ${where} from your paycheck.` : ` ${money(fromSplit)} of it already goes to ${where} from your paycheck.` } : { note: "" };
    const extraPaid = new Map<string, number>();
    const payDebt = (d: SimDebt, kind: StepKind, label: string, detail: string) => {
      const owed = d.balanceCents - (deadlinePaid.get(d.id) ?? 0) - Math.round(Math.min(d.minPaymentCents, d.balanceCents) * f);
      const x = take(Math.max(0, owed));
      if (x > 0) {
        extraPaid.set(d.id, x);
        steps.push({ key: `${kind}-${d.id}`, kind, label, amountCents: x, detail });
      }
    };

    // 1. Employer match.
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
    // 2. Checking cushion.
    if (cushionGap > 0) {
      const x = take(cushionGap);
      cushionGap -= x;
      if (x > 0) steps.push({ key: "cushion", kind: "cushion", label: "Leave in checking (cushion)", amountCents: x, detail: cushionGap > 0 ? `${money(cushionGap)} more to reach ${money(cushionTarget)}.` : `Reaches your ${money(cushionTarget)} cushion.` });
    }
    // Roth IRA rooms open in this period, oldest tax year first.
    const roth = input.roth && !input.roth.blockedReason ? input.roth : null;
    const year = Number(r.start.slice(0, 4));
    if (roth && !rothRooms.has(year) && roth.yearlyLimitCents != null) rothRooms.set(year, { deadline: `${year + 1}-04-15`, left: roth.yearlyLimitCents });
    const openRooms = roth ? [...rothRooms.entries()].filter(([, room]) => room.deadline >= r.start).sort(([a], [b]) => a - b) : [];
    const rothStep = (taxYear: number, room: { deadline: ISODate; left: number }, x: number, why: string) =>
      steps.push({
        key: `roth-${taxYear}`,
        kind: "roth",
        label: roth!.accountName ? `Put in your Roth IRA (${taxYear})` : `Open a Roth IRA and put in (${taxYear})`,
        amountCents: x,
        detail: `${taxYear < year ? `Choose tax year ${taxYear} when you deposit it; it counts until ${formatDate(room.deadline)}. ` : ""}${why} ${money(room.left)} of room left for ${taxYear}.`,
      });
    // 3. A Roth year behind an even 12-month schedule, with its deadline under 6 months away: all of it.
    //    Before the starter fund: Roth contributions can be taken back out any time, so it still works as a backup.
    for (const [taxYear, room] of openRooms) {
      const daysLeft = daysBetween(r.start, room.deadline);
      const limit = roth!.yearlyLimitCents;
      if (limit == null || room.left <= 0 || daysLeft > ROTH_CATCH_UP_DAYS) continue; // no limit known: can't tell if it's behind
      const onSchedule = (limit * daysLeft) / 365; // what would be left on an even Apr 16 – Apr 15 spread
      if (room.left <= onSchedule + Math.max(2_500, limit * 0.01)) continue;
      const x = take(room.left);
      room.left -= x;
      if (x > 0) rothStep(taxYear, room, x, `Room for ${taxYear} closes ${formatDate(room.deadline)}, so it comes before your emergency fund. You can take contributions back out any time if you need them.`);
    }
    // 4. Starter emergency fund: the first month of expenses, before debts.
    const starterGap = Math.max(0, starterTarget - (emergencyTarget - emergencyGap));
    if (starterGap > 0) {
      const x = take(starterGap, true);
      const sp = split(x);
      emergencyGap -= x;
      if (x > 0)
        steps.push({
          key: "emergency-starter",
          kind: "emergency",
          label: "Move to savings (starter emergency fund)",
          amountCents: x,
          fromSplitCents: sp.fromSplitCents,
          detail:
            (x < starterGap
              ? `${money(starterGap - x)} more to reach ${money(starterTarget)}.`
              : `Reaches ${money(starterTarget)}.${starterTarget < emergencyTarget ? ` The rest of your ${money(emergencyTarget)} emergency fund comes later in this list.` : ""}`) + sp.note,
        });
    }
    // 5. Debts costing more than investing earns.
    const extraable = live.filter((d) => !d.noExtra && !d.deferred && !(d.zero && !d.zero.paidOff)).sort((a, b) => aprOn(b, r.start) - aprOn(a, r.start) || a.balanceCents - b.balanceCents);
    for (const d of extraable.filter((x) => aprOn(x, r.start) > settings.expectedReturn)) {
      if (extraPaid.has(d.id)) continue;
      payDebt(d, "debt_high", `Extra on ${d.name}`, `${pct(aprOn(d, r.start))} interest is more than the ${pct(settings.expectedReturn)} investing is expected to earn.`);
    }
    // 6. The rest of the emergency fund.
    if (emergencyGap > 0) {
      const x = take(emergencyGap, true);
      const sp = split(x);
      emergencyGap -= x;
      if (x > 0)
        steps.push({
          key: "emergency",
          kind: "emergency",
          label: "Move to savings (emergency fund)",
          amountCents: x,
          fromSplitCents: sp.fromSplitCents,
          detail: (emergencyGap > 0 ? `${money(emergencyGap)} more to reach ${money(emergencyTarget)}.` : `Reaches your ${money(emergencyTarget)} emergency fund.`) + sp.note,
        });
    }
    // 7. 0% offers: the set-aside for the payoff, on schedule. What's skipped is made up later.
    for (const { d, amt } of setAsideWants) {
      const x = take(amt, true);
      const sp = split(x);
      if (x <= 0) continue;
      setAsideNow.set(d.id, x);
      steps.push({
        key: `setaside-${d.id}`,
        kind: "setaside",
        label: `Set aside for ${d.name} payoff`,
        amountCents: x,
        fromSplitCents: sp.fromSplitCents,
        detail: `${x < amt ? `${money(amt - x)} less than the ${money(amt)} on schedule; later paychecks make it up. ` : ""}Keep it in savings, apart from your emergency fund, so the ${money(d.balanceCents)} balance can be paid off by ${formatDate(d.zero!.payoffBy)}, ${howEarly(d.zero!.payoffBy, d.promoEndsOn!)} the 0% ends. Pay just the minimum until then.${sp.note}`,
      });
    }
    // 8. Your own savings goals (the monthly amount you set).
    for (const g of goals) {
      const x = take(g.monthlyCents * f, true);
      const sp = split(x);
      if (x > 0) steps.push({ key: `goal-${g.name}`, kind: "goal", label: `Savings goal: ${g.name}`, amountCents: x, fromSplitCents: sp.fromSplitCents, detail: `${money(g.monthlyCents)} a month, as you set it.${sp.note}` });
    }
    // 9. Roth IRA, spread evenly from Apr 16 to each year's Apr 15 deadline.
    for (const [taxYear, room] of openRooms) {
      const opens = addDays(addMonths(room.deadline, -12), 1);
      if (room.left <= 0 || r.start < opens) continue;
      const share = r.end > room.deadline ? 1 : Math.min(1, daysBetween(r.start, r.end) / Math.max(1, daysBetween(r.start, room.deadline)));
      const x = take(Math.ceil(room.left * share));
      room.left -= x;
      if (x > 0) rothStep(taxYear, room, x, `Spread evenly from ${formatDate(opens, { year: false })} to ${formatDate(room.deadline)}.`);
    }
    // 10. More 401(k), up to the retirement share of pay (Roth IRA included) or the 401(k) limit.
    if (input.k401 && input.k401.extraMonthlyRoomCents > 0) {
      const x = take(input.k401.extraMonthlyRoomCents * f);
      const cap = input.k401.cappedAtPct;
      if (x > 0)
        steps.push({
          key: "k401",
          kind: "k401",
          payroll: true,
          label: "Raise your 401(k) a bit more",
          amountCents: x,
          detail: `${cap != null ? `${x >= Math.round(input.k401.extraMonthlyRoomCents * f) ? "Brings" : "Goes toward bringing"} your 401(k), with a full Roth IRA, to ${pct(cap)} of your pre-tax pay. ` : ""}Change it with your employer so it comes out of your pay. Until then, keep this in savings.`,
        });
    }
    // 11. HSA: each tax year's room spread to fill it by Dec 31; anything left after that by its Apr 15 deadline.
    if (input.hsa) {
      const lim = hsaLimitFor(year);
      if (!hsaRooms.has(year) && lim != null) hsaRooms.set(year, { deadline: `${year + 1}-04-15`, left: lim });
      for (const [taxYear, room] of [...hsaRooms.entries()].filter(([, h]) => h.left > 0 && h.deadline >= r.start).sort(([a], [b]) => a - b)) {
        const yearEnd = `${taxYear + 1}-01-01`;
        const target = r.start < yearEnd ? yearEnd : addDays(room.deadline, 1);
        const share = r.end >= target ? 1 : Math.min(1, daysBetween(r.start, r.end) / Math.max(1, daysBetween(r.start, target)));
        const x = take(Math.ceil(room.left * share));
        room.left -= x;
        if (x <= 0) continue;
        const prior = taxYear < year;
        steps.push({
          key: `hsa-${taxYear}`,
          kind: "hsa",
          payroll: !prior,
          label: `Put in your HSA (${taxYear})`,
          amountCents: x,
          detail: `${prior ? `Deposit it yourself and choose tax year ${taxYear}; it counts until ${formatDate(room.deadline)}.` : "Set it up through payroll at work if you can (it skips payroll taxes); until then, or if your employer doesn't offer it, deposit it yourself and deduct it at tax time."} ${money(room.left)} of room left for ${taxYear}.`,
        });
      }
    }
    // 12. Debts costing more than savings pays but less than investing earns. Cheaper ones get only their minimum.
    for (const d of extraable.filter((x) => aprOn(x, r.start) <= settings.expectedReturn && aprOn(x, r.start) > settings.savingsRate)) {
      if (extraPaid.has(d.id)) continue;
      payDebt(d, "debt_low", `Extra on ${d.name}`, `${pct(aprOn(d, r.start))} interest is less than investing is expected to earn, so this comes after investing.`);
    }
    // 13. The rest.
    if (spare + direct > 0) {
      const x = take(spare + direct, true);
      const sp = split(x);
      steps.push({ key: "extra", kind: "extra", label: "Extra savings", amountCents: x, fromSplitCents: sp.fromSplitCents, detail: `Everything above is covered. Keep it in savings, or spend some on something you've planned.${sp.note}` });
    }

    // Checking through the period: the pay that lands there, less must-pays and the steps that leave checking.
    const checkingBeforeCents = inChecking;
    const leaving = steps.reduce((sum, x) => sum + (x.kind === "cushion" ? 0 : x.amountCents - (x.fromSplitCents ?? 0)), 0);
    inChecking += incomeCents - directCents + moveFromSavingsCents - fixedCents - leaving;
    const uncoveredCents = spareCents < 0 && input.checking.count > 0 ? Math.max(0, checkingMin - inChecking) : 0;
    const checkingAfterCents = inChecking;
    // What checking can't cover is moved in from savings, so the next paycheck starts from there.
    inChecking += uncoveredCents;

    // Move debts forward through the period: paid on payday, then interest on what's left.
    const months = Math.max(0, daysBetween(r.start, r.end)) / AVG_DAYS_PER_MONTH;
    for (const d of live) {
      const recurringExtra = d.zero && !d.zero.paidOff ? Math.round(Math.min(d.recurringExtraCents ?? 0, Math.max(0, d.balanceCents - d.minPaymentCents)) * f) : 0;
      const paid = deadlinePaid.get(d.id) ?? Math.round(Math.min(d.minPaymentCents, d.balanceCents) * f) + recurringExtra;
      const payoff = d.zero && !d.zero.paidOff && d.zero.payoffBy < r.end;
      if (payoff) {
        settlePayoff(d);
        continue;
      }
      if (d.zero) d.zero.saved += setAsideNow.get(d.id) ?? 0;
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
      start: dueFrom < r.end ? dueFrom : r.start, // no payday left this month: the days themselves
      end: r.end,
      incomeCents,
      incomeParts: r.parts,
      fixed,
      fixedCents,
      spareCents,
      toSavingsCents: directCents,
      savingsTo,
      moveFromSavingsCents,
      steps,
      dues: periodDues,
      checkingBeforeCents,
      checkingAfterCents,
      uncovered: uncoveredCents > 0 ? { cents: uncoveredCents, by: runsOutOn(periodDues, checkingBeforeCents + incomeCents - directCents - checkingMin) ?? dueFrom } : null,
    });
  }

  if (monthlyIncomeCents === 0) notes.push("Add your take-home pay to see where each paycheck goes.");
  if (input.checking.count === 0) notes.push("Add your checking account so the plan can check your cushion.");
  if (input.savings.count === 0 && emergencyTarget > 0) notes.push("Add a savings account (a high-yield savings account earns the most) for your emergency fund.");
  if (input.roth?.blockedReason) notes.push(input.roth.blockedReason);

  const byApr = (list: SimDebt[]) => list.map((d) => ({ name: d.name, apr: aprOn(d, today) })).sort((a, b) => b.apr - a.apr);
  // 0% offers (set-aside and payoff) and running store financing (cleared by its deadline) have their own rules, so they aren't listed by rate.
  const ownRule = (d: PlanDebt) => !!d.promoEndsOn && d.promoEndsOn >= today && (isZeroOffer(d) || d.deferredInterestCents != null);
  const original = input.debts.filter((d) => d.balanceCents > 0 && !d.noExtra && !ownRule(d)) as SimDebt[];
  return {
    view,
    settings,
    monthlyIncomeCents,
    typicalMonthIncomeCents,
    extraPaydayMonths,
    monthlyExpensesCents,
    expenseParts: { billsCents, spendingCents, minimumsCents },
    spending: input.spending,
    match: input.match,
    cushion,
    emergency,
    beforeNextPay: { until: firstPay, dues: beforeDues, knownCents, checkingCents, shortCents, moveToSavingsCents },
    zeroOffers,
    flags,
    periods,
    highRateDebts: byApr(original.filter((d) => aprOn(d, today) > settings.expectedReturn)),
    lowRateDebts: byApr(original.filter((d) => aprOn(d, today) > settings.savingsRate && aprOn(d, today) <= settings.expectedReturn)),
    cheapDebts: byApr(original.filter((d) => aprOn(d, today) <= settings.savingsRate && aprOn(d, today) <= settings.expectedReturn)),
    notes,
  };
}

export interface RothOutlook {
  taxYear: number;
  deadline: ISODate;
  limitCents: number;
  /** Put in so far (the yearly limit less the room left). */
  contributedCents: number;
  /** What following the plan puts in by the deadline (never more than the room). */
  plannedCents: number;
  shortCents: number;
  /** Payday of the deposit that fills it, if the plan does. */
  fullBy: ISODate | null;
}

/** The Roth year closing soonest: what you've put in and what following the plan adds by its deadline. */
export function rothOutlook(input: PlanInput): RothOutlook | null {
  const roth = input.roth;
  if (!roth || roth.blockedReason || roth.yearlyLimitCents == null) return null;
  const room = roth.rooms.filter((r) => r.roomLeftCents > 0 && r.deadline >= input.today).sort((a, b) => a.deadline.localeCompare(b.deadline))[0];
  if (!room) return null;
  // Enough paychecks to reach the deadline even when paid weekly.
  const plan = buildPlan(input, "paycheck", Math.min(60, Math.ceil(daysBetween(input.today, room.deadline) / 7) + 2));
  let planned = 0;
  let fullBy: ISODate | null = null;
  for (const p of plan.periods) {
    if (p.start > room.deadline) break;
    planned += p.steps.filter((s) => s.key === `roth-${room.taxYear}`).reduce((t, s) => t + s.amountCents, 0);
    if (!fullBy && planned >= room.roomLeftCents) fullBy = p.start;
  }
  return {
    taxYear: room.taxYear,
    deadline: room.deadline,
    limitCents: roth.yearlyLimitCents,
    contributedCents: Math.max(0, roth.yearlyLimitCents - room.roomLeftCents),
    plannedCents: Math.min(planned, room.roomLeftCents),
    shortCents: Math.max(0, room.roomLeftCents - planned),
    fullBy,
  };
}
