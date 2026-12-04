/** Monthly cash flow from income, recurring costs, debt payments and savings plans. */
import { monthlyEquivalent, type Frequency } from "./dates";

export interface IncomeInput {
  netPerPaycheckCents: number;
  payFrequency: Frequency;
}
export interface RecurringInput {
  amountUsdCents: number;
  frequency: Frequency;
  kind: "subscription" | "bill";
}

export function monthlyCashFlow({
  income,
  recurring,
  debtPaymentsCents,
  savingsContributionsCents = 0,
  variableSpendingCents = 0,
}: {
  income: IncomeInput[];
  recurring: RecurringInput[];
  debtPaymentsCents: number;
  savingsContributionsCents?: number;
  variableSpendingCents?: number;
}) {
  const incomeCents = income.reduce((s, i) => s + monthlyEquivalent(i.netPerPaycheckCents, i.payFrequency), 0);
  const subscriptionsCents = recurring
    .filter((r) => r.kind === "subscription")
    .reduce((s, r) => s + monthlyEquivalent(r.amountUsdCents, r.frequency), 0);
  const billsCents = recurring
    .filter((r) => r.kind === "bill")
    .reduce((s, r) => s + monthlyEquivalent(r.amountUsdCents, r.frequency), 0);
  const outflow = subscriptionsCents + billsCents + debtPaymentsCents + savingsContributionsCents + variableSpendingCents;
  return {
    incomeCents,
    subscriptionsCents,
    billsCents,
    debtPaymentsCents,
    savingsContributionsCents,
    variableSpendingCents,
    leftoverCents: incomeCents - outflow,
    savingsRate: incomeCents > 0 ? (incomeCents - outflow + savingsContributionsCents) / incomeCents : 0,
  };
}
