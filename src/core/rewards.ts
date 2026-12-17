/**
 * Rewards engine: effective reward value per category, best card to use, and earnings with caps.
 *
 * `rate` is reward units per cent spent: 5% cash back = 0.05; 3x points = 0.03.
 * Cash value = rate × centsPerPoint (cash back cards have centsPerPoint = 1).
 *
 * Rule kinds:
 *  - fixed:        `category` always earns `rate`.
 *  - rotating:     a dated window (startsOn/endsOn), usually requiring activation.
 *  - top_category: earns `rate` only on whichever of `eligibleCategories` has the most spend in the
 *                  cap period (Citi Custom Cash: top category per billing cycle).
 * Caps: `capCents` per `capPeriod` (month, quarter, year, billing_cycle). Rules with the same
 * `capGroup` share one cap (Citi Dividend: one annual cap across all rotating quarters).
 * Spend above a cap earns the card's base rate.
 */
import { categoryLabel } from "./categories";
import { addDays, addMonths, billingCycleStart, nextDayOfMonth, periodStart, type ISODate } from "./dates";

export type CapPeriod = "month" | "quarter" | "year" | "billing_cycle";

export interface RewardRule {
  id: number;
  kind?: "fixed" | "rotating" | "top_category";
  category: string;
  eligibleCategories?: string[] | null;
  rate: number;
  capCents?: number | null;
  capPeriod?: CapPeriod | null;
  capGroup?: string | null;
  startsOn?: ISODate | null;
  endsOn?: ISODate | null;
  requiresActivation?: boolean;
  /** false: the bonus counts only from the activation date (Discover). Default true (Chase). */
  activationRetroactive?: boolean;
}

export interface CardForRewards {
  id: number; // credit card id
  name: string;
  baseRate: number;
  centsPerPoint: number;
  rules: RewardRule[];
  /** Statement closing day (1–31), for billing-cycle caps. Calendar month is used if unknown. */
  statementDay?: number | null;
  /** Reward-rule ids the user has activated (rotating quarters). */
  activatedRuleIds?: Set<number>;
  /** When each rule was activated; used for non-retroactive programs. */
  activatedOn?: Map<number, ISODate>;
}

/** Does `rule` pay its bonus on `date` for this card, as far as activation is concerned? */
export function isActivatedFor(card: CardForRewards, rule: RewardRule, date: ISODate): boolean {
  if (!rule.requiresActivation) return true;
  if (!card.activatedRuleIds?.has(rule.id)) return false;
  if (rule.activationRetroactive !== false) return true;
  const on = card.activatedOn?.get(rule.id);
  return !on || on <= date;
}

export function isRuleActive(rule: RewardRule, date: ISODate): boolean {
  return (!rule.startsOn || rule.startsOn <= date) && (!rule.endsOn || rule.endsOn >= date);
}

export function capPeriodStart(date: ISODate, period: CapPeriod, statementDay?: number | null): ISODate {
  if (period === "billing_cycle") return statementDay ? billingCycleStart(date, statementDay) : periodStart(date, "month");
  return periodStart(date, period);
}

/** Identifies the cap bucket a rule's spend counts against on a given date. */
export function capKey(rule: RewardRule, date: ISODate, statementDay?: number | null): string {
  const bucket = rule.capGroup ? `g:${rule.capGroup}` : `r:${rule.id}`;
  const start = rule.capPeriod ? capPeriodStart(date, rule.capPeriod, statementDay) : (rule.startsOn ?? "all");
  return `${bucket}|${start}`;
}

/** The day a rule's cap starts over: the first day of the next cap period (null when it never does). */
export function capResetsOn(rule: RewardRule, date: ISODate, statementDay?: number | null): ISODate | null {
  if (!rule.capPeriod) return rule.endsOn ? addDays(rule.endsOn, 1) : null;
  if (rule.capPeriod === "billing_cycle" && statementDay) return addDays(nextDayOfMonth(date, statementDay), 1);
  const start = capPeriodStart(date, rule.capPeriod, statementDay);
  return addMonths(start, rule.capPeriod === "year" ? 12 : rule.capPeriod === "quarter" ? 3 : 1);
}

/** How much of a capped bonus is used in the period containing `date`. */
export interface CapUsage {
  /** Spending that earned the bonus so far (never more than the cap). */
  usedCents: number;
  capCents: number;
  /** The day the cap starts over (null: it doesn't). */
  resetsOn: ISODate | null;
}

/** A rule's cap usage on `date`; null when the rule has no cap. `spent` is the context's (see `capKey`). */
export function capUsageOf(rule: RewardRule, date: ISODate, spent: QuoteContext["spent"], statementDay?: number | null): CapUsage | null {
  if (rule.capCents == null) return null;
  return {
    usedCents: Math.min(rule.capCents, spent?.(capKey(rule, date, statementDay)) ?? 0),
    capCents: rule.capCents,
    resetsOn: capResetsOn(rule, date, statementDay),
  };
}

/** Turned on after the card company's deadline: the bonus may not count. */
export function isLateActivation(activatedOn: ISODate | null | undefined, activateBy: ISODate | null | undefined): boolean {
  return !!activatedOn && !!activateBy && activatedOn > activateBy;
}

/** Period used to decide a top_category rule's winning category. */
function topPeriodStart(rule: RewardRule, date: ISODate, statementDay?: number | null): ISODate {
  return capPeriodStart(date, rule.capPeriod ?? "billing_cycle", statementDay);
}

/** Where a category's bonus is earned, to follow a rate: "on groceries", "at drugstores", "with Chase Travel". */
const CATEGORY_PHRASES: Record<string, string> = {
  groceries: "on groceries",
  dining: "on dining",
  gas: "on gas",
  transit: "on transit",
  streaming: "on streaming",
  drugstore: "at drugstores",
  amazon: "at Amazon",
  wholesale: "at wholesale clubs",
  home_improvement: "at home improvement stores",
  housing: "on rent or mortgage",
  paypal: "with PayPal",
  cash: "on cash withdrawals",
  other: "on everything else",
};
export function categoryPhrase(key: string): string {
  if (CATEGORY_PHRASES[key]) return CATEGORY_PHRASES[key];
  const name = categoryLabel(key);
  return key.startsWith("merchant:") ? `with ${name}` : `on ${name.toLowerCase()}`;
}

const pct = (v: number) => `${(v * 100).toFixed(1).replace(/\.0$/, "")}%`;

export interface RateQuote {
  cardId: number;
  cardName: string;
  /** Effective cash-value rate for the next dollar, e.g. 0.05. */
  valueRate: number;
  ruleId?: number;
  note: string;
  needsActivation: boolean;
  capRemainingCents?: number;
  /** A better bonus this card has for the category, left out because its cap is used up. */
  usedUp?: UsedUpBonus;
}

export interface UsedUpBonus extends CapUsage {
  ruleId: number;
  /** What it paid before it ran out, e.g. 0.05. */
  valueRate: number;
  /** The day this category earns a bonus on the card again (null: not known to come back). */
  backOn: ISODate | null;
}

export interface QuoteContext {
  /** Cents already spent toward a cap bucket (see `capKey`). */
  spent?: (capKey: string) => number;
  /** Current leading category for a top_category rule this period, if any spend yet. */
  topCategory?: (cardId: number, ruleId: number, periodStart: ISODate) => string | undefined;
}

/** Value rate for the next dollar on `card` in `category` on `date`. */
export function quoteCard(card: CardForRewards, category: string, date: ISODate, ctx: QuoteContext = {}): RateQuote {
  const shownRate = (rate: number) => (card.centsPerPoint === 1 ? pct(rate) : `${Math.round(rate * 100)}x (${pct(rate * card.centsPerPoint)} value)`);
  const base: RateQuote = {
    cardId: card.id,
    cardName: card.name,
    valueRate: card.baseRate * card.centsPerPoint,
    note: `${shownRate(card.baseRate)} on everything`,
    needsActivation: false,
  };
  const covers = (rule: RewardRule) => (rule.kind === "top_category" ? !!rule.eligibleCategories?.includes(category) : rule.category === category);
  let best = base;
  let usedUp: UsedUpBonus | undefined;
  for (const rule of card.rules) {
    if (!isRuleActive(rule, date)) continue;
    const isTop = rule.kind === "top_category";
    if (!covers(rule)) continue;

    let topNote = "";
    if (isTop) {
      const leader = ctx.topCategory?.(card.id, rule.id, topPeriodStart(rule, date, card.statementDay));
      if (leader && leader !== category) continue; // another category is winning this cycle
      topNote = leader ? " (your top category this cycle)" : " if it ends up your top category this cycle";
    }

    const activated = isActivatedFor(card, rule, date);
    let capRemaining: number | undefined;
    if (rule.capCents != null) {
      const use = capUsageOf(rule, date, ctx.spent, card.statementDay)!;
      capRemaining = use.capCents - use.usedCents;
      if (capRemaining === 0) {
        const valueRate = rule.rate * card.centsPerPoint;
        const { resetsOn } = use;
        if (!usedUp || valueRate > usedUp.valueRate) {
          const back = resetsOn != null && card.rules.some((r) => covers(r) && isRuleActive(r, resetsOn) && r.rate * card.centsPerPoint > base.valueRate);
          usedUp = { ...use, ruleId: rule.id, valueRate, backOn: back ? resetsOn : null };
        }
        continue;
      }
    }
    const value = rule.rate * card.centsPerPoint;
    const where = categoryPhrase(category);
    // An un-activated bonus is still surfaced (to nudge activation) but is valued at the base rate.
    const candidate: RateQuote = {
      cardId: card.id,
      cardName: card.name,
      valueRate: activated ? value : base.valueRate,
      ruleId: rule.id,
      needsActivation: !activated,
      capRemainingCents: capRemaining,
      note: activated ? `${shownRate(rule.rate)} ${where}${topNote}` : `Activate to earn ${pct(value)} ${where}`,
    };
    if (candidate.valueRate > best.valueRate || (candidate.needsActivation && best === base)) best = candidate;
  }
  return usedUp && usedUp.valueRate > best.valueRate ? { ...best, usedUp } : best;
}

/** Cards ranked by value for a category on a date. */
export function bestCardsFor(cards: CardForRewards[], category: string, date: ISODate, ctx?: QuoteContext): RateQuote[] {
  return cards.map((c) => quoteCard(c, category, date, ctx)).sort((a, b) => b.valueRate - a.valueRate);
}

export interface BestCardRow {
  category: string;
  best: RateQuote;
  /** Another card would pay a bonus here once it's turned on. */
  nudge?: RateQuote;
  /** A card that would beat `best`, but its bonus is used up for now. */
  spent?: RateQuote & { usedUp: UsedUpBonus };
}

/**
 * The best-card list split in two: categories with something to know (a bonus, one to turn on, or one
 * used up), and the rest, which all go on the same card at its everyday rate. `rest` is null when no
 * single card is the everyday answer.
 */
export function splitBestCards(byCategory: { category: string; quotes: RateQuote[] }[]) {
  const rows = byCategory.flatMap(({ category, quotes }): BestCardRow[] => {
    const best = quotes[0];
    if (!best) return [];
    const nudge = quotes.find((q) => q.needsActivation);
    const spent = quotes.find((q): q is RateQuote & { usedUp: UsedUpBonus } => !!q.usedUp && q.usedUp.valueRate > best.valueRate);
    return [{ category, best, nudge, spent }];
  });
  const everyday = rows.find((r) => r.category === "other")?.best;
  const isEveryday = (r: BestCardRow) => !!everyday && everyday.ruleId == null && r.best.cardId === everyday.cardId && r.best.ruleId == null && !r.nudge && !r.spent;
  const rest = rows.filter(isEveryday);
  return { rows, exceptions: rows.filter((r) => !isEveryday(r)), rest: everyday && rest.length > 0 ? { best: everyday, categories: rest.map((r) => r.category) } : null };
}

export interface SpendTxn {
  date: ISODate;
  amountUsdCents: number; // positive = purchase
  category: string;
  cardId: number;
}

/** Winning category per (card, top_category rule, period): the eligible category with the most spend. */
export function topCategories(cards: CardForRewards[], txns: SpendTxn[]): Map<string, string> {
  const totals = new Map<string, Map<string, number>>();
  const byCard = new Map(cards.map((c) => [c.id, c]));
  for (const t of txns) {
    const card = byCard.get(t.cardId);
    if (!card || t.amountUsdCents <= 0) continue;
    for (const r of card.rules) {
      if (r.kind !== "top_category" || !isRuleActive(r, t.date) || !r.eligibleCategories?.includes(t.category)) continue;
      const key = `${card.id}|${r.id}|${topPeriodStart(r, t.date, card.statementDay)}`;
      const m = totals.get(key) ?? new Map<string, number>();
      m.set(t.category, (m.get(t.category) ?? 0) + t.amountUsdCents);
      totals.set(key, m);
    }
  }
  const winners = new Map<string, string>();
  for (const [key, m] of totals) winners.set(key, [...m].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0][0]);
  return winners;
}

/**
 * Estimated rewards (cash value, in cents) earned per card, honoring caps, shared cap groups,
 * activation, and top-category selection. Spend above a cap earns the base rate.
 */
export function estimateRewards(cards: CardForRewards[], txns: SpendTxn[]): Map<number, number> {
  return rewardState(cards, txns).earned;
}

/**
 * Full rewards state from spending: earned value per card, spend counted toward each cap bucket,
 * and top-category winners. Feed `quoteContext(state)` to `quoteCard`/`bestCardsFor` so the
 * "best card" advice accounts for caps already used and the current top category.
 */
export function rewardState(cards: CardForRewards[], txns: SpendTxn[]) {
  const byCard = new Map(cards.map((c) => [c.id, c]));
  const winners = topCategories(cards, txns);
  const capUsed = new Map<string, number>();
  const earned = new Map<number, number>();
  const sorted = txns.filter((t) => t.amountUsdCents > 0).sort((a, b) => a.date.localeCompare(b.date));

  for (const t of sorted) {
    const card = byCard.get(t.cardId);
    if (!card) continue;
    let remaining = t.amountUsdCents;
    let value = 0;
    const rules = card.rules
      .filter((r) => {
        if (!isRuleActive(r, t.date)) return false;
        if (!isActivatedFor(card, r, t.date)) return false;
        if (r.kind === "top_category") {
          return winners.get(`${card.id}|${r.id}|${topPeriodStart(r, t.date, card.statementDay)}`) === t.category;
        }
        return r.category === t.category;
      })
      .sort((a, b) => b.rate - a.rate);
    for (const r of rules) {
      if (remaining <= 0) break;
      let eligible = remaining;
      let key: string | undefined;
      if (r.capCents != null) {
        key = capKey(r, t.date, card.statementDay);
        eligible = Math.min(remaining, Math.max(0, r.capCents - (capUsed.get(key) ?? 0)));
      }
      if (eligible <= 0) continue;
      value += eligible * r.rate * card.centsPerPoint;
      remaining -= eligible;
      if (key) capUsed.set(key, (capUsed.get(key) ?? 0) + eligible);
    }
    value += remaining * card.baseRate * card.centsPerPoint;
    earned.set(card.id, (earned.get(card.id) ?? 0) + value);
  }
  return {
    earned: new Map([...earned].map(([k, v]) => [k, Math.round(v)])),
    capUsed,
    winners,
  };
}

export function quoteContext(state: ReturnType<typeof rewardState>): QuoteContext {
  return {
    spent: (key) => state.capUsed.get(key) ?? 0,
    topCategory: (cardId, ruleId, start) => state.winners.get(`${cardId}|${ruleId}|${start}`),
  };
}
