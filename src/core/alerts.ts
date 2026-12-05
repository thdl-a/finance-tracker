/** Rule-based alerts derived from current data. Pure: give it the facts and today's date. */
import { deferredInterestCharge, deferredPromoMonths } from "./payoff";
import { statementPayment } from "./statements";
import { daysBetween, monthsBetween, nextDayOfMonth, type ISODate } from "./dates";

export type Severity = "info" | "warning" | "critical";

export interface Alert {
  kind: "activation" | "intro_apr_ending" | "deferred_interest" | "payment_due" | "statement_due" | "signup_bonus" | "subscription_charge" | "goal_behind" | "utilization";
  severity: Severity;
  message: string;
  date?: ISODate;
  refId?: number;
}

export interface AlertInputs {
  today: ISODate;
  cards: {
    id: number;
    name: string;
    balanceCents: number;
    creditLimitCents: number;
    dueDay?: number | null;
    autopay?: boolean;
    apr?: number;
    statementBalanceCents?: number | null;
    statementDate?: ISODate | null;
    statementFeesCents?: number | null;
    payStrategy?: "statement_full" | "minimum" | null;
  }[];
  activations: {
    ruleId: number;
    cardName: string;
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
  recurring: { id: number; name: string; amountCents: number; nextChargeOn?: ISODate | null }[];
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
    const by = a.activateBy ? ` by ${a.activateBy}` : "";
    alerts.push({
      kind: "activation",
      severity: losing || (live && daysLeft <= 7) ? "critical" : "warning",
      message: losing
        ? `${a.cardName}: activate now — ${a.category} 5% only counts from the day you activate`
        : live
          ? `${a.cardName}: ${a.category} bonus is live but not activated — activate${by}`
          : `${a.cardName}: activate ${a.category} bonus${by} (starts in ${startsIn} days)`,
      date: a.activateBy ?? a.startsOn,
      refId: a.ruleId,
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
        message: `${p.cardName}: promo APR ends in ${days} days with ${money(owed)} ${p.balanceCents != null ? "still on the promo" : "balance"}`,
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
          `${p.cardName}: pay off ${money(owed)} of financing by ${p.endsOn} (${days} days, about ${money(Math.ceil(owed / monthsLeft))}/mo)` +
          (charge ? ` or about ${money(charge)} of back-interest is charged` : " or deferred interest is charged"),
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
          message: `${p.cardName}: spend ${money(left)} more in ${days} days for the sign-up bonus`,
          date: p.endsOn,
          refId: p.id,
        });
      }
    }
  }

  for (const c of i.cards) {
    const stmt = statementPayment({ ...c, today });
    const stmtAlert = !!stmt && !c.autopay && stmt.daysLeft <= 7;
    if (stmt && stmtAlert) {
      alerts.push({
        kind: "statement_due",
        severity: stmt.daysLeft <= 2 ? "critical" : "warning",
        message: `${c.name}: ${
          stmt.payInFull || stmt.minimumCents >= stmt.amountCents
            ? `pay ${money(stmt.amountCents)} by ${stmt.dueDate} to avoid interest`
            : `pay at least ${money(stmt.minimumCents)} by ${stmt.dueDate} (${money(stmt.amountCents)} avoids interest)`
        } (${stmt.daysLeft === 0 ? "due today" : `${stmt.daysLeft} days left`})`,
        date: stmt.dueDate,
        refId: c.id,
      });
    }
    if (!stmtAlert && c.dueDay && c.balanceCents > 0) {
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
    if (c.creditLimitCents > 0 && c.balanceCents / c.creditLimitCents >= 0.3) {
      alerts.push({
        kind: "utilization",
        severity: c.balanceCents / c.creditLimitCents >= 0.5 ? "warning" : "info",
        message: `${c.name}: ${Math.round((c.balanceCents / c.creditLimitCents) * 100)}% utilization`,
        refId: c.id,
      });
    }
  }

  for (const r of i.recurring) {
    if (!r.nextChargeOn) continue;
    const days = daysBetween(today, r.nextChargeOn);
    if (days >= 0 && days <= 7) {
      alerts.push({
        kind: "subscription_charge",
        severity: "info",
        message: `${r.name}: ${money(r.amountCents)} charges ${days === 0 ? "today" : `in ${days} days`}`,
        date: r.nextChargeOn,
        refId: r.id,
      });
    }
  }

  const rank: Record<Severity, number> = { critical: 0, warning: 1, info: 2 };
  return alerts.sort((a, b) => rank[a.severity] - rank[b.severity] || (a.date ?? "9").localeCompare(b.date ?? "9"));
}
