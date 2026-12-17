/** Rule-based alerts derived from current data. Pure: give it the facts and today's date. */
import { deferredInterestCharge, deferredPromoMonths } from "./payoff";
import { cardMinimumDue, cardPaidTowardNext, statementPayment, type PaymentMade, type RatePromo } from "./statements";
import { categoryLabel } from "./categories";
import { daysBetween, formatDate, formatMonth, monthsBetween, nextDayOfMonth, type ISODate } from "./dates";
import { nextAnnualFee, type AnnualFeeFacts } from "./annual-fee";

export type Severity = "info" | "warning" | "critical";

export interface Alert {
  kind: "activation" | "intro_apr_ending" | "deferred_interest" | "payment_due" | "statement_due" | "signup_bonus" | "subscription_charge" | "goal_behind" | "utilization" | "annual_fee" | "vesting";
  severity: Severity;
  message: string;
  date?: ISODate;
  refId?: number;
  /** Rotating-category alerts: the card and quarter to mark activated, and the card company's activation page. */
  activation?: { creditCardId: number; startsOn: ISODate; url?: string | null; label: string };
}

export interface AlertInputs {
  today: ISODate;
  cards: {
    id: number;
    name: string;
    balanceCents: number;
    /** null = not added yet (no utilization alert). */
    creditLimitCents: number | null;
    dueDay?: number | null;
    autopay?: boolean;
    apr?: number;
    statementBalanceCents?: number | null;
    statementDate?: ISODate | null;
    statementFeesCents?: number | null;
    payStrategy?: "statement_full" | "minimum" | "split" | null;
    /** Yearly fee: amount, month charged (null = month opened) and open date. */
    annualFee?: AnnualFeeFacts;
    /** Payments marked paid: a due date paid for raises no reminder. */
    payments?: readonly PaymentMade[];
    promotions?: readonly RatePromo[];
  }[];
  /** 401(k)s with a vesting schedule: the next step up. */
  vesting?: { accountName: string; nextOn: ISODate; nextPct: number; unvestedCents: number | null }[];
  activations: {
    ruleId: number;
    creditCardId: number;
    cardName: string;
    activationUrl?: string | null;
    category: string;
    startsOn: ISODate;
    endsOn: ISODate;
    activated: boolean;
    activateBy?: ISODate | null;
    activationOpensOn?: ISODate | null;
    /** false: bonus only counts from the activation date. */
    retroactive?: boolean;
  }[];
  promotions: {
    id: number;
    cardName: string;
    kind: string;
    endsOn?: ISODate | null;
    spendTargetCents?: number | null;
    spendProgressCents?: number | null;
    completed?: boolean;
    cardBalanceCents?: number;
    /** Part of the card balance under this promo (null/undefined = whole card). */
    balanceCents?: number | null;
    originalAmountCents?: number | null;
    purchasedOn?: ISODate | null;
    retroApr?: number | null;
    startsOn?: string | null;
  }[];
  /** `paidCents`: marked paid toward `nextChargeOn`. */
  recurring: { id: number; name: string; amountCents: number; nextChargeOn?: ISODate | null; paidCents?: number }[];
}

const money = (c: number) => `$${(c / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export function buildAlerts(i: AlertInputs): Alert[] {
  const alerts: Alert[] = [];
  const { today } = i;

  for (const a of i.activations) {
    const deadline = a.activateBy ?? a.endsOn;
    if (a.activated || deadline < today) continue;
    const startsIn = daysBetween(today, a.startsOn);
    const opened = a.activationOpensOn ? a.activationOpensOn <= today : startsIn <= 14;
    if (!opened) continue;
    const daysLeft = daysBetween(today, deadline);
    const live = startsIn <= 0;
    const losing = live && a.retroactive === false;
    const by = a.activateBy ? ` by ${formatDate(a.activateBy)}` : "";
    const cat = categoryLabel(a.category);
    alerts.push({
      kind: "activation",
      severity: losing || (live && daysLeft <= 7) ? "critical" : "warning",
      message: losing
        ? `${a.cardName}: turn on your 5% ${cat} bonus now — it only counts from the day you turn it on`
        : live
          ? `${a.cardName}: your ${cat} bonus has started but isn't turned on yet — turn it on${by}`
          : `${a.cardName}: turn on your 5% ${cat} bonus${by} (it starts in ${startsIn} days)`,
      date: a.activateBy ?? a.startsOn,
      refId: a.ruleId,
      activation: { creditCardId: a.creditCardId, startsOn: a.startsOn, url: a.activationUrl, label: `${a.cardName}'s bonus` },
    });
  }

  for (const p of i.promotions) {
    if (p.completed || !p.endsOn || p.endsOn < today) continue;
    const days = daysBetween(today, p.endsOn);
    const owed = p.balanceCents ?? p.cardBalanceCents ?? 0;
    if ((p.kind === "intro_apr" || p.kind === "balance_transfer") && days <= 60 && owed > 0) {
      alerts.push({
        kind: "intro_apr_ending",
        severity: days <= 14 ? "critical" : "warning",
        message: `${p.cardName}: your 0% rate ends in ${days} days — pay off ${money(owed)} before then to avoid interest`,
        date: p.endsOn,
        refId: p.id,
      });
    }
    // Deferred interest: reminders at 60, 30 and 7 days; the whole back-interest lands if $1 is left.
    if (p.kind === "deferred_interest" && days <= 60 && owed > 0) {
      const monthsLeft = Math.max(1, Math.ceil(days / 30));
      const charge =
        p.retroApr != null
          ? deferredInterestCharge(p.originalAmountCents ?? owed, p.retroApr, deferredPromoMonths({ purchasedOn: p.purchasedOn, startsOn: p.startsOn, endsOn: p.endsOn, today }, monthsBetween))
          : null;
      alerts.push({
        kind: "deferred_interest",
        severity: days <= 30 ? "critical" : "warning",
        message:
          `${p.cardName}: pay off ${money(owed)} of financing by ${formatDate(p.endsOn)} (${days} days, about ${money(Math.ceil(owed / monthsLeft))}/mo)` +
          (charge ? ` or about ${money(charge)} of interest is added all at once` : " or all the interest from the start is added at once"),
        date: p.endsOn,
        refId: p.id,
      });
    }
    if (p.kind === "signup_bonus" && p.spendTargetCents && days <= 30) {
      const left = p.spendTargetCents - (p.spendProgressCents ?? 0);
      if (left > 0) {
        alerts.push({
          kind: "signup_bonus",
          severity: days <= 7 ? "critical" : "warning",
          message: `${p.cardName}: spend ${money(left)} more in the next ${days} days to get the sign-up bonus`,
          date: p.endsOn,
          refId: p.id,
        });
      }
    }
  }

  for (const c of i.cards) {
    // Marked paid: the statement is worked out from the balance before the payment, which comes off.
    const paidNext = cardPaidTowardNext(c, c.payments, today);
    const stmt = statementPayment({ ...c, balanceCents: paidNext.balanceBeforeCents, today });
    const paidNow = stmt && paidNext.dueDate === stmt.dueDate ? paidNext.paidCents : 0;
    // Nothing left for the next due date: no reminder about it. With no statement entered, a card paid in
    // full is settled by any payment (the amount isn't known); otherwise it takes the estimated minimum.
    const settled =
      paidNext.paidCents > 0 &&
      (stmt
        ? paidNow >= stmt.plannedCents
        : c.payStrategy === "statement_full" ||
          paidNext.paidCents >= cardMinimumDue({ ...c, apr: c.apr ?? 0, balanceCents: paidNext.balanceBeforeCents, today }));
    const stmtAlert = !!stmt && !c.autopay && stmt.daysLeft <= 7 && !settled;
    if (stmt && stmtAlert) {
      alerts.push({
        kind: "statement_due",
        severity: stmt.daysLeft <= 2 ? "critical" : "warning",
        message: `${c.name}: ${
          paidNow > 0
            ? `${money(stmt.plannedCents - paidNow)} left to pay by ${formatDate(stmt.dueDate)} (${money(paidNow)} paid)`
            : stmt.strategy === "split" && stmt.plannedCents < stmt.amountCents
            ? `pay ${money(stmt.plannedCents)} by ${formatDate(stmt.dueDate)}: the regular balance plus this month's share of the 0% balance`
            : stmt.payInFull || stmt.minimumCents >= stmt.amountCents
            ? `pay ${money(stmt.amountCents)} by ${formatDate(stmt.dueDate)} to avoid interest`
            : stmt.zeroUntil
            ? `minimum ${money(stmt.minimumCents)} due ${formatDate(stmt.dueDate)} · 0% until ${formatDate(stmt.zeroUntil)}`
            : `pay at least ${money(stmt.minimumCents)} by ${formatDate(stmt.dueDate)} (${money(stmt.amountCents)} avoids interest)`
        } (${stmt.daysLeft === 0 ? "due today" : `${stmt.daysLeft} days left`})`,
        date: stmt.dueDate,
        refId: c.id,
      });
    }
    if (!stmtAlert && !settled && c.dueDay && c.balanceCents > 0) {
      const due = nextDayOfMonth(today, c.dueDay);
      const days = daysBetween(today, due);
      if (days <= 7) {
        alerts.push({
          kind: "payment_due",
          severity: c.autopay ? "info" : days <= 2 ? "critical" : "warning",
          message: `${c.name}: payment due ${days === 0 ? "today" : `in ${days} days`}${c.autopay ? " (autopay on)" : ""}`,
          date: due,
          refId: c.id,
        });
      }
    }
    const fee = c.annualFee ? nextAnnualFee(c.annualFee, today) : null;
    if (fee && (fee.thisMonth || daysBetween(today, fee.startsOn) <= 45)) {
      alerts.push({
        kind: "annual_fee",
        severity: fee.thisMonth ? "warning" : "info",
        message: `${c.name}: ${money(fee.amountCents)} yearly fee ${fee.thisMonth ? "is charged this month" : `is charged in ${formatMonth(fee.month)}`}. Still worth it? Before then you can ask for a better offer to stay, or switch to a no-fee card from the same bank.`,
        date: fee.startsOn,
        refId: c.id,
      });
    }
    if (c.creditLimitCents != null && c.creditLimitCents > 0 && c.balanceCents / c.creditLimitCents >= 0.3) {
      alerts.push({
        kind: "utilization",
        severity: c.balanceCents / c.creditLimitCents >= 0.5 ? "warning" : "info",
        message: `${c.name}: you're using ${Math.round((c.balanceCents / c.creditLimitCents) * 100)}% of your limit — under 30% is better for your credit score`,
        refId: c.id,
      });
    }
  }

  for (const r of i.recurring) {
    if (!r.nextChargeOn || (r.paidCents ?? 0) >= r.amountCents) continue;
    const days = daysBetween(today, r.nextChargeOn);
    if (days >= 0 && days <= 7) {
      alerts.push({
        kind: "subscription_charge",
        severity: "info",
        message: `${r.name} will charge ${money(r.amountCents)} ${days === 0 ? "today" : `in ${days} days`}`,
        date: r.nextChargeOn,
        refId: r.id,
      });
    }
  }

  // Leaving a job just before more of the employer's money becomes yours forfeits it.
  for (const v of i.vesting ?? []) {
    const days = daysBetween(today, v.nextOn);
    if (days < 0 || days > 90) continue;
    alerts.push({
      kind: "vesting",
      severity: "info",
      message: `${v.accountName}: on ${formatDate(v.nextOn)} you'll own ${Math.round(v.nextPct * 100)}% of your employer's money${
        v.unvestedCents ? ` (${money(v.unvestedCents)} isn't yours yet)` : ""
      }. If you're thinking of changing jobs, leaving after that date keeps more.`,
      date: v.nextOn,
    });
  }

  const rank: Record<Severity, number> = { critical: 0, warning: 1, info: 2 };
  return alerts.sort((a, b) => rank[a.severity] - rank[b.severity] || (a.date ?? "9").localeCompare(b.date ?? "9"));
}
