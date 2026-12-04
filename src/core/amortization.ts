/** Single-loan amortization. Interest accrues monthly at annualRate / 12. */
import { addMonths, type ISODate } from "./dates";

export interface AmortizationRow {
  month: number; // 1-based
  date?: ISODate;
  paymentCents: number;
  interestCents: number;
  principalCents: number;
  balanceCents: number;
}

export interface AmortizationResult {
  rows: AmortizationRow[];
  months: number;
  totalInterestCents: number;
  totalPaidCents: number;
  /** False when the payment doesn't cover interest — the balance never reaches zero. */
  paysOff: boolean;
  payoffDate?: ISODate;
}

export interface AmortizeInput {
  balanceCents: number;
  annualRate: number;
  paymentCents: number;
  extraPaymentCents?: number;
  /** Date of the first payment; rows get dates if provided. */
  firstPaymentDate?: ISODate;
  maxMonths?: number;
}

export function amortize({
  balanceCents,
  annualRate,
  paymentCents,
  extraPaymentCents = 0,
  firstPaymentDate,
  maxMonths = 1200,
}: AmortizeInput): AmortizationResult {
  const r = annualRate / 12;
  const rows: AmortizationRow[] = [];
  let balance = balanceCents;
  let totalInterest = 0;
  let totalPaid = 0;
  const pay = paymentCents + extraPaymentCents;

  if (balance <= 0) return { rows, months: 0, totalInterestCents: 0, totalPaidCents: 0, paysOff: true, payoffDate: firstPaymentDate };
  if (pay <= Math.round(balance * r)) {
    return { rows, months: Infinity, totalInterestCents: Infinity, totalPaidCents: Infinity, paysOff: false };
  }

  for (let m = 1; balance > 0 && m <= maxMonths; m++) {
    const interest = Math.round(balance * r);
    const payment = Math.min(pay, balance + interest);
    const principal = payment - interest;
    balance -= principal;
    totalInterest += interest;
    totalPaid += payment;
    rows.push({
      month: m,
      date: firstPaymentDate ? addMonths(firstPaymentDate, m - 1) : undefined,
      paymentCents: payment,
      interestCents: interest,
      principalCents: principal,
      balanceCents: balance,
    });
  }

  const paysOff = balance <= 0;
  return {
    rows,
    months: paysOff ? rows.length : Infinity,
    totalInterestCents: totalInterest,
    totalPaidCents: totalPaid,
    paysOff,
    payoffDate: paysOff ? rows[rows.length - 1].date : undefined,
  };
}

/** Standard fixed payment for a fully-amortizing loan. */
export function paymentForTerm(principalCents: number, annualRate: number, months: number): number {
  if (months <= 0) throw new Error("months must be > 0");
  const r = annualRate / 12;
  if (r === 0) return Math.ceil(principalCents / months);
  return Math.round((principalCents * r) / (1 - Math.pow(1 + r, -months)));
}

/** Compare the base schedule to one with an extra monthly payment. */
export function extraPaymentImpact(input: Omit<AmortizeInput, "extraPaymentCents">, extraCents: number) {
  const base = amortize(input);
  const accelerated = amortize({ ...input, extraPaymentCents: extraCents });
  return {
    base,
    accelerated,
    monthsSaved: base.months - accelerated.months,
    interestSavedCents: base.totalInterestCents - accelerated.totalInterestCents,
  };
}
