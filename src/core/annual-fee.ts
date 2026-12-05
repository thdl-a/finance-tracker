/** Card yearly fees and card age. Pure. */
import { formatMonth, monthsBetween, type ISODate } from "./dates";

const pad = (n: number) => String(n).padStart(2, "0");

export interface AnnualFeeFacts {
  /** The card's own fee if set, else the fee in the card's terms. */
  feeCents: number;
  /** 1–12; null = the month the card was opened. */
  feeMonth?: number | null;
  openedOn?: ISODate | null;
}

/** The month the yearly fee is charged: the one set, else the month the card was opened. null when neither is known. */
export function feeMonthOf(f: Pick<AnnualFeeFacts, "feeMonth" | "openedOn">): number | null {
  if (f.feeMonth && f.feeMonth >= 1 && f.feeMonth <= 12) return f.feeMonth;
  if (f.openedOn) return Number(f.openedOn.slice(5, 7)) || null;
  return null;
}

/**
 * The next time the yearly fee is charged: the first of that month, this month included. Issuers
 * usually charge the first fee on the first statement and then each year in the month the card was
 * opened, so a card opened this month isn't charged again until next year.
 */
export function nextAnnualFee(f: AnnualFeeFacts, today: ISODate): { month: string; startsOn: ISODate; amountCents: number; thisMonth: boolean } | null {
  if (!(f.feeCents > 0)) return null;
  const m = feeMonthOf(f);
  if (!m) return null;
  const [y, cm] = today.split("-").map(Number);
  let year = m >= cm ? y : y + 1;
  // Opened this month (or in the future): the first fee was on the first statement, so the next is a year on.
  if (f.openedOn && f.openedOn.slice(0, 7) >= `${year}-${pad(m)}`) year = Number(f.openedOn.slice(0, 4)) + 1;
  const month = `${year}-${pad(m)}`;
  return { month, startsOn: `${month}-01`, amountCents: f.feeCents, thisMonth: month === today.slice(0, 7) };
}

/** "3 years, 2 months" since the card was opened; "less than a month" when brand new. */
export function cardAge(openedOn: ISODate, today: ISODate): string {
  const months = Math.max(0, monthsBetween(openedOn, today));
  const y = Math.floor(months / 12);
  const mo = months % 12;
  const parts = [y ? `${y} year${y === 1 ? "" : "s"}` : null, mo ? `${mo} month${mo === 1 ? "" : "s"}` : null].filter(Boolean);
  return parts.length ? parts.join(", ") : "less than a month";
}

/** "Opened May 2023 (3 years, 7 months)". */
export function openedLabel(openedOn: ISODate, today: ISODate): string {
  return `Opened ${formatMonth(openedOn)} (${cardAge(openedOn, today)})`;
}
