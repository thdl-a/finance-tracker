/** Read model: turns a profile's cards + loans into engine `Debt[]` (pure and client-safe; the DB loader lives in debt-load.ts). */
import { monthsBetween } from "@/core/dates";
import type { Debt } from "@/core/payoff";
import type { ISODate } from "@/core/dates";
import type { Overview } from "./overview";

export interface DebtItem extends Debt {
  kind: "card" | "loan";
  /** Loan extra monthly payment (on top of the scheduled payment); 0 for cards. */
  extraPaymentCents: number;
  /** Notes about assumptions (promo APR, estimated minimum). */
  notes: string[];
}

export interface PromoLike {
  kind: string;
  promoApr: number | null;
  endsOn: string | null;
  startsOn?: string | null;
  completed?: boolean;
}

/** Fallback minimum when a card has none recorded: 1% of balance + a month of interest, at least $25, never above the balance. */
export function estimateCardMinimum(balanceCents: number, apr: number): number {
  if (balanceCents <= 0) return 0;
  const est = Math.round(balanceCents * 0.01 + (balanceCents * apr) / 12);
  return Math.min(balanceCents, Math.max(2500, est));
}

/** The promo currently in force (intro/balance-transfer APR, not ended, not completed), if any. */
export function activePromo(promos: PromoLike[], now: ISODate): PromoLike | undefined {
  return promos.find(
    (p) =>
      (p.kind === "intro_apr" || p.kind === "balance_transfer") &&
      p.promoApr != null &&
      !p.completed &&
      (!p.startsOn || p.startsOn <= now) &&
      (p.endsOn == null || p.endsOn >= now),
  );
}

/**
 * The engine uses one constant APR per debt, so a live promo APR is used as-is and a note
 * explains that the rate will rise when the promo ends.
 */
export function effectiveApr(
  regularApr: number,
  promos: PromoLike[],
  now: ISODate,
): { apr: number; note?: string; promoMonths?: number; afterPromoApr?: number } {
  const p = activePromo(promos, now);
  if (!p) return { apr: regularApr };
  const pct = (r: number) => `${(r * 100).toFixed(2)}%`;
  if (!p.endsOn) {
    return { apr: p.promoApr as number, note: `Uses the ${pct(p.promoApr!)} promo APR; no end date recorded, so it's assumed to last.` };
  }
  return {
    apr: p.promoApr as number,
    promoMonths: Math.max(0, monthsBetween(now, p.endsOn)),
    afterPromoApr: regularApr,
    note: `${pct(p.promoApr!)} promo APR until ${p.endsOn}, then ${pct(regularApr)} — the plan accounts for the increase.`,
  };
}

export function buildDebts(o: Pick<Overview, "cards" | "loans">, now: ISODate): DebtItem[] {
  const out: DebtItem[] = [];
  for (const c of o.cards) {
    const bal = c.account.balanceCents;
    if (bal <= 0) continue;
    const notes: string[] = [];
    const { apr, note, promoMonths, afterPromoApr } = effectiveApr(c.apr, c.promotions, now);
    if (note) notes.push(note);
    let min = c.minPaymentCents ?? 0;
    if (min <= 0) {
      min = estimateCardMinimum(bal, apr);
      notes.push("No minimum payment recorded; estimated as 1% of balance plus interest (min $25).");
    }
    out.push({
      id: `card-${c.id}`,
      name: c.account.name,
      kind: "card",
      balanceCents: bal,
      apr,
      promoMonths,
      afterPromoApr,
      minPaymentCents: min,
      extraPaymentCents: 0,
      notes,
    });
  }
  for (const l of o.loans) {
    const bal = l.account.balanceCents;
    if (bal <= 0) continue;
    out.push({
      id: `loan-${l.id}`,
      name: l.account.name,
      kind: "loan",
      balanceCents: bal,
      apr: l.rate,
      minPaymentCents: l.monthlyPaymentCents,
      extraPaymentCents: l.extraPaymentCents,
      notes: [],
    });
  }
  return out;
}

export function summarizeDebts(debts: DebtItem[]) {
  const totalCents = debts.reduce((s, d) => s + d.balanceCents, 0);
  const weightedApr = totalCents > 0 ? debts.reduce((s, d) => s + d.apr * d.balanceCents, 0) / totalCents : 0;
  const minimumsCents = debts.reduce((s, d) => s + Math.min(d.minPaymentCents, d.balanceCents), 0);
  const extraCents = debts.reduce((s, d) => s + d.extraPaymentCents, 0);
  return { totalCents, weightedApr, minimumsCents, extraCents, defaultBudgetCents: minimumsCents + extraCents };
}
