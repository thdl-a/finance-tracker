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
import { billingCycleStart, periodStart, type ISODate } from "./dates";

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

/** Period used to decide a top_category rule's winning category. */
function topPeriodStart(rule: RewardRule, date: ISODate, statementDay?: number | null): ISODate {
  return capPeriodStart(date, rule.capPeriod ?? "billing_cycle", statementDay);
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
}

export interface QuoteContext {
  /** Cents already spent toward a cap bucket (see `capKey`). */
  spent?: (capKey: string) => number;
  /** Current leading category for a top_category rule this period, if any spend yet. */
  topCategory?: (cardId: number, ruleId: number, periodStart: ISODate) => string | undefined;
}

/** Value rate for the next dollar on `card` in `category` on `date`. */
export function quoteCard(card: CardForRewards, category: string, date: ISODate, ctx: QuoteContext = {}): RateQuote {
  const base: RateQuote = {
    cardId: card.id,
    cardName: card.name,
    valueRate: card.baseRate * card.centsPerPoint,
    note: "Base rate",
    needsActivation: false,
  };
  let best = base;
  for (const rule of card.rules) {
    if (!isRuleActive(rule, date)) continue;
    const isTop = rule.kind === "top_category";
    if (isTop ? !rule.eligibleCategories?.includes(category) : rule.category !== category) continue;

    let topNote = "";
    if (isTop) {
      const leader = ctx.topCategory?.(card.id, rule.id, topPeriodStart(rule, date, card.statementDay));
      if (leader && leader !== category) continue; // another category is winning this cycle
      topNote = leader ? " (your top category this cycle)" : " if it ends up your top category this cycle";
    }

    const activated = isActivatedFor(card, rule, date);
    let capRemaining: number | undefined;
    if (rule.capCents != null) {
      capRemaining = Math.max(0, rule.capCents - (ctx.spent?.(capKey(rule, date, card.statementDay)) ?? 0));
      if (capRemaining === 0) continue;
    }
    const value = rule.rate * card.centsPerPoint;
    const label = category.replace(/^merchant:/, "").replace(/_/g, " ");
    const shown = card.centsPerPoint === 1 ? pct(rule.rate) : `${Math.round(rule.rate * 100)}x (${pct(value)} value)`;
    // An un-activated bonus is still surfaced (to nudge activation) but is valued at the base rate.
    const candidate: RateQuote = {
      cardId: card.id,
      cardName: card.name,
      valueRate: activated ? value : base.valueRate,
      ruleId: rule.id,
      needsActivation: !activated,
      capRemainingCents: capRemaining,
      note: activated ? `${shown} on ${label}${topNote}` : `Activate to earn ${pct(value)} on ${label}`,
    };
    if (candidate.valueRate > best.valueRate || (candidate.needsActivation && best === base)) best = candidate;
  }
  return best;
}

/** Cards ranked by value for a category on a date. */
export function bestCardsFor(cards: CardForRewards[], category: string, date: ISODate, ctx?: QuoteContext): RateQuote[] {
  return cards.map((c) => quoteCard(c, category, date, ctx)).sort((a, b) => b.valueRate - a.valueRate);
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
