/**
 * Rewards engine: effective reward value per category, best card to use, and earnings with caps.
 *
 * `rate` is reward units per cent spent: 5% cash back = 0.05; 3x points = 0.03.
 * Cash value = rate × centsPerPoint (cash back cards have centsPerPoint = 1).
 */
import { periodStart, type ISODate } from "./dates";

export interface RewardRule {
  id: number;
  category: string;
  rate: number;
  capCents?: number | null;
  capPeriod?: "month" | "quarter" | "year" | null;
  startsOn?: ISODate | null;
  endsOn?: ISODate | null;
  requiresActivation?: boolean;
}

export interface CardForRewards {
  id: number; // credit card id
  name: string;
  baseRate: number;
  centsPerPoint: number;
  rules: RewardRule[];
  /** Reward-rule ids the user has activated (rotating quarters). */
  activatedRuleIds?: Set<number>;
}

export function isRuleActive(rule: RewardRule, date: ISODate): boolean {
  return (!rule.startsOn || rule.startsOn <= date) && (!rule.endsOn || rule.endsOn >= date);
}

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

/**
 * Value rate for the next dollar on `card` in `category`.
 * `spentInPeriod(ruleId, periodStart)` tells how much has already been spent toward a cap.
 */
export function quoteCard(
  card: CardForRewards,
  category: string,
  date: ISODate,
  spentInPeriod: (ruleId: number, periodStart: ISODate) => number = () => 0,
): RateQuote {
  const base: RateQuote = {
    cardId: card.id,
    cardName: card.name,
    valueRate: card.baseRate * card.centsPerPoint,
    note: "Base rate",
    needsActivation: false,
  };
  let best = base;
  for (const rule of card.rules) {
    if (rule.category !== category || !isRuleActive(rule, date)) continue;
    const activated = !rule.requiresActivation || card.activatedRuleIds?.has(rule.id) === true;
    let capRemaining: number | undefined;
    if (rule.capCents != null) {
      const start = rule.capPeriod ? periodStart(date, rule.capPeriod) : rule.startsOn ?? "0000-01-01";
      capRemaining = Math.max(0, rule.capCents - spentInPeriod(rule.id, start));
      if (capRemaining === 0) continue;
    }
    const value = rule.rate * card.centsPerPoint;
    // Un-activated bonus still shows (so the user is nudged), but only wins if activated.
    const candidate: RateQuote = {
      cardId: card.id,
      cardName: card.name,
      valueRate: activated ? value : base.valueRate,
      ruleId: rule.id,
      needsActivation: !activated,
      capRemainingCents: capRemaining,
      note: activated
        ? `${(rule.rate * 100).toFixed(1).replace(/\.0$/, "")}${card.centsPerPoint === 1 ? "%" : "x"} on ${category}${capRemaining != null ? " (cap remaining)" : ""}`
        : `Activate to earn ${(value * 100).toFixed(1).replace(/\.0$/, "")}% on ${category}`,
    };
    if (candidate.valueRate > best.valueRate || (candidate.needsActivation && best === base)) best = candidate;
  }
  return best;
}

/** Cards ranked by value for a category on a date. Activation nudges sort by their potential. */
export function bestCardsFor(
  cards: CardForRewards[],
  category: string,
  date: ISODate,
  spentInPeriod?: (ruleId: number, periodStart: ISODate) => number,
): RateQuote[] {
  return cards.map((c) => quoteCard(c, category, date, spentInPeriod)).sort((a, b) => b.valueRate - a.valueRate);
}

export interface SpendTxn {
  date: ISODate;
  amountUsdCents: number; // positive = purchase
  category: string;
  cardId: number;
}

/**
 * Estimated rewards (cash value, in cents) earned per card, honoring caps per period.
 * Spend above a cap earns the base rate.
 */
export function estimateRewards(cards: CardForRewards[], txns: SpendTxn[]) {
  const byCard = new Map(cards.map((c) => [c.id, c]));
  const capUsed = new Map<string, number>(); // `${ruleId}|${periodStart}` → cents
  const earned = new Map<number, number>();
  const sorted = [...txns].filter((t) => t.amountUsdCents > 0).sort((a, b) => a.date.localeCompare(b.date));

  for (const t of sorted) {
    const card = byCard.get(t.cardId);
    if (!card) continue;
    let remaining = t.amountUsdCents;
    let value = 0;
    const rules = card.rules
      .filter(
        (r) =>
          r.category === t.category &&
          isRuleActive(r, t.date) &&
          (!r.requiresActivation || card.activatedRuleIds?.has(r.id)),
      )
      .sort((a, b) => b.rate - a.rate);
    for (const r of rules) {
      if (remaining <= 0) break;
      let eligible = remaining;
      let key: string | undefined;
      if (r.capCents != null) {
        key = `${r.id}|${r.capPeriod ? periodStart(t.date, r.capPeriod) : r.startsOn ?? ""}`;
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
  return new Map([...earned].map(([k, v]) => [k, Math.round(v)]));
}
