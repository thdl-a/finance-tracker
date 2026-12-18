/** Read model: turns a profile's cards + loans into engine `Debt[]` (pure and client-safe; the DB loader lives in debt-load.ts). */
import { formatDate, monthsBetween } from "@/core/dates";
import { formatPct } from "@/core/money";
import { deferredInterestCharge, deferredPromoMonths, paymentToPayOffBy, type Debt } from "@/core/payoff";
import type { ISODate } from "@/core/dates";
import { cardMinimumDue, estimateMinimumDue, nextDueDate, splitPaymentCents } from "@/core/statements";
import { cardAprOf, loanRateOf, STAND_IN_CARD_APR } from "@/core/stand-ins";
import type { Overview } from "./overview";

export interface DebtItem extends Debt {
  kind: "card" | "loan";
  /** Loan extra monthly payment (on top of the scheduled payment); 0 for cards. */
  extraPaymentCents: number;
  /** Notes about assumptions (promo APR, estimated minimum). */
  notes: string[];
  /** The note about its rate going up later. Not needed next to the plan's own advice for the same balance. */
  rateNote?: string;
  /** When the special rate on this balance ends, if it does. */
  promoEndsOn?: string | null;
  /** Card or loan payment due day. */
  dueDay?: number | null;
  /** The card's own name (debt names add "– balance transfer" etc. for split balances). */
  cardName?: string;
  /** The special-rate (promotion) row behind this balance, and money set aside toward paying it off. */
  promoId?: number;
  setAsideCents?: number;
}

export interface PromoLike {
  id?: number;
  kind: string;
  promoApr: number | null;
  endsOn: string | null;
  startsOn?: string | null;
  completed?: boolean;
  /** Set when the promo covers only part of the card balance (balance transfer, financed purchase). */
  balanceCents?: number | null;
  originalAmountCents?: number | null;
  purchasedOn?: string | null;
  retroApr?: number | null;
  setAsideCents?: number | null;
}

const SEGMENT_KINDS = new Set(["intro_apr", "balance_transfer", "deferred_interest"]);
const SEGMENT_LABEL: Record<string, string> = {
  intro_apr: "0% purchases",
  balance_transfer: "balance transfer",
  deferred_interest: "deferred-interest financing",
};

/** Promos that cover a specific part of the card balance and still have money owed. */
export function balanceSegments(promos: PromoLike[], now: ISODate): PromoLike[] {
  return promos.filter(
    (p) =>
      SEGMENT_KINDS.has(p.kind) &&
      !p.completed &&
      (p.balanceCents ?? 0) > 0 &&
      (p.kind === "deferred_interest" || p.endsOn == null || p.endsOn >= now),
  );
}

/** Fallback minimum when a card has none recorded: 1% of balance + a month of interest, at least $25, never above the balance. */
export function estimateCardMinimum(balanceCents: number, apr: number): number {
  return estimateMinimumDue({ statementBalanceCents: balanceCents, apr });
}

/** The promo currently in force (intro/balance-transfer APR, not ended, not completed), if any. */
export function activePromo(promos: PromoLike[], now: ISODate): PromoLike | undefined {
  return promos.find(
    (p) =>
      (p.kind === "intro_apr" || p.kind === "balance_transfer") &&
      p.balanceCents == null &&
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
  if (!p.endsOn) {
    return { apr: p.promoApr as number, note: `Uses the special ${formatPct(p.promoApr!)} interest rate; no end date is recorded, so we assume it lasts.` };
  }
  return {
    apr: p.promoApr as number,
    promoMonths: Math.max(0, monthsBetween(now, p.endsOn)),
    afterPromoApr: regularApr,
    note: `${formatPct(p.promoApr!)} interest until ${formatDate(p.endsOn)}, then ${formatPct(regularApr)}. These estimates count the increase.`,
  };
}

const money = (c: number) => `$${(c / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export function buildDebts(o: Pick<Overview, "cards" | "loans">, now: ISODate): DebtItem[] {
  const out: DebtItem[] = [];
  for (const card of o.cards) {
    const bal = card.account.balanceCents;
    if (bal <= 0) continue;
    // An APR not added yet: the math uses a stand-in (see core/stand-ins) and the debt says so.
    const { apr: cardApr, estimated: aprEstimated } = cardAprOf(card);
    const c = { ...card, apr: cardApr };
    const segments = balanceSegments(c.promotions, now);
    const segTotal = segments.reduce((s, p) => s + p.balanceCents!, 0);
    const scale = segTotal > bal ? bal / segTotal : 1; // segments can't exceed the card balance
    const rest = Math.max(0, bal - segTotal);

    const restPromo = effectiveApr(c.apr, c.promotions, now);
    const wholeCard = restPromo.promoMonths != null ? activePromo(c.promotions, now) : undefined;
    // Paid in full every month with nothing on a special rate that ends: spending, not debt.
    if (c.payStrategy === "statement_full" && segments.length === 0 && !wholeCard) continue;
    // The minimum charges each part its own rate (special rates included).
    const cardMin = cardMinimumDue({ ...c, payStrategy: c.payStrategy === "statement_full" ? "statement_full" : "minimum", balanceCents: bal, today: now });
    // Automatic with part of the card at 0%: the regular part is paid in full each month (spending, not
    // debt), and each 0% part gets its share before it ends.
    const split = c.payStrategy === "split";
    const firstDue = c.dueDay ? (nextDueDate({ ...c, balanceCents: bal }, now) ?? now) : now;
    // An extra paid every month goes on the regular purchases (or the first special-rate part when that's all there is).
    let extraLeft = c.extraPaymentUntil == null ? (c.extraPaymentCents ?? 0) : 0;
    if (rest > 0 && c.payStrategy !== "split") extraLeft = 0;
    const cardNotes: string[] = [];
    if (aprEstimated) cardNotes.push(`Interest rate not added yet; estimated at ${formatPct(STAND_IN_CARD_APR)}.`);
    if (!(c.statementBalanceCents && c.statementBalanceCents > 0) && !(c.minPaymentCents && c.minPaymentCents > 0)) {
      cardNotes.push("No statement balance yet; minimum estimated as 1% of the balance plus interest (at least $25).");
    }
    if (scale < 1) cardNotes.push("Promo balances add up to more than the card balance; scaled down to fit. Update them on the Cards page.");
    // The card minimum is shared across its balances in proportion to size.
    const share = (cents: number) => Math.round((cardMin * cents) / bal);

    for (const p of segments) {
      const amount = Math.round(p.balanceCents! * scale);
      const segExtra = extraLeft;
      extraLeft = 0;
      // A promo ending later this month still covers this month's payment.
      const months = p.endsOn ? Math.max(1, monthsBetween(now, p.endsOn)) : undefined;
      const notes = [...cardNotes];
      let rateNote: string | undefined;
      let minPaymentCents = share(amount);
      if (split && p.endsOn) minPaymentCents = Math.max(minPaymentCents, splitPaymentCents({ promotions: [{ ...p, balanceCents: amount }], dueDay: c.dueDay }, 0, firstDue, now).installmentsCents);
      let deferredInterestCents: number | undefined;
      let afterPromoApr = c.apr;
      if (p.kind === "deferred_interest") {
        const retro = p.retroApr ?? c.apr;
        afterPromoApr = retro;
        const totalMonths = p.endsOn ? deferredPromoMonths({ purchasedOn: p.purchasedOn, startsOn: p.startsOn, endsOn: p.endsOn, today: now }, monthsBetween) : 12;
        deferredInterestCents = deferredInterestCharge(p.originalAmountCents ?? amount, retro, totalMonths);
        const needed = months != null ? paymentToPayOffBy({ id: "x", name: "x", balanceCents: amount, apr: p.promoApr ?? 0, minPaymentCents: 0 }, Math.max(1, months)) : null;
        // Plan as if you pay at least the amount that clears it in time (avoids the back-charge).
        if (needed != null) minPaymentCents = Math.max(minPaymentCents, needed);
        notes.push(
          `No interest if paid in time: pay ${money(needed ?? amount)} a month to clear it by ${formatDate(p.endsOn)}. If any is left, about ${money(deferredInterestCents)} of back-interest (interest from the purchase date, added all at once) is charged at ${formatPct(retro)}.`,
        );
      } else if (p.endsOn) {
        rateNote = `${formatPct(p.promoApr ?? 0)} until ${formatDate(p.endsOn)}, then ${formatPct(c.apr)}.`;
      }
      out.push({
        id: `card-${c.id}-promo-${p.id ?? p.kind}`,
        name: `${c.account.name} – ${SEGMENT_LABEL[p.kind]}`,
        kind: "card",
        balanceCents: amount,
        apr: p.promoApr ?? 0,
        promoMonths: months,
        afterPromoApr: months != null ? afterPromoApr : undefined,
        deferredInterestCents,
        minPaymentCents,
        extraPaymentCents: segExtra,
        notes,
        rateNote,
        promoEndsOn: p.endsOn ?? null,
        dueDay: c.dueDay,
        cardName: c.account.name,
        promoId: p.id,
        setAsideCents: p.setAsideCents ?? 0,
      });
    }

    if (rest > 0 && !split) {
      const notes = [...cardNotes];
      if (segments.length) notes.push(`Regular purchases (the rest of the card balance, ${money(bal)} minus the special-rate parts).`);
      out.push({
        id: `card-${c.id}`,
        name: segments.length ? `${c.account.name} – purchases` : c.account.name,
        kind: "card",
        balanceCents: rest,
        apr: restPromo.apr,
        promoMonths: restPromo.promoMonths,
        afterPromoApr: restPromo.afterPromoApr,
        minPaymentCents: segments.length ? Math.max(0, cardMin - segments.reduce((s, p) => s + share(Math.round(p.balanceCents! * scale)), 0)) : cardMin,
        extraPaymentCents: c.extraPaymentUntil == null ? (c.extraPaymentCents ?? 0) : 0,
        notes,
        rateNote: restPromo.note,
        promoEndsOn: wholeCard?.endsOn ?? null,
        dueDay: c.dueDay,
        cardName: c.account.name,
        promoId: wholeCard?.id,
        setAsideCents: wholeCard?.setAsideCents ?? 0,
      });
    }
  }
  for (const l of o.loans) {
    const bal = l.account.balanceCents;
    if (bal <= 0) continue;
    const notes: string[] = [];
    const idr = l.repaymentPlan === "income_driven";
    const noExtra = idr || l.pursuingPslf;
    if (l.pursuingPslf) {
      notes.push("Working toward Public Service Loan Forgiveness (PSLF): what's left is forgiven after 120 qualifying payments, so extra payments are usually wasted. The plan counts only the required payment.");
    } else if (idr) {
      notes.push("Income-based repayment: any balance left at the end may be forgiven, so paying extra may not save money. The plan counts only the required payment; check before paying extra.");
    }
    if (l.rateType === "variable") notes.push("Variable rate: the estimate assumes today's rate stays the same.");
    // Not added yet: with no rate, no spare money goes here; with no payment, it isn't in what you must pay.
    const { rate, estimated: rateEstimated } = loanRateOf(l);
    const noPayment = l.monthlyPaymentCents == null;
    if (rateEstimated) notes.push("Interest rate not added yet, so the plan doesn't put extra money toward this loan.");
    if (noPayment) notes.push("Monthly payment not added yet, so it isn't counted in what you must pay.");
    out.push({
      id: `loan-${l.id}`,
      name: l.account.name,
      kind: "loan",
      balanceCents: bal,
      apr: rate,
      minPaymentCents: l.monthlyPaymentCents ?? 0,
      extraPaymentCents: noExtra || noPayment ? 0 : l.extraPaymentCents,
      noExtra: noExtra || rateEstimated || noPayment || undefined,
      notes,
      dueDay: l.dueDay,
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
