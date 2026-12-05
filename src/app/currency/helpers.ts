import { convert, crossRate, type Currency, type UsdRates } from "@/core/fx";
import { formatDate } from "@/core/dates";
import { toCents } from "@/core/money";

export const CURRENCIES: Currency[] = ["USD", "CAD", "GBP", "EUR"];
export const TREND_CURRENCIES: Exclude<Currency, "USD">[] = ["CAD", "GBP", "EUR"];

/** Parse user input into cents; null when empty/invalid/negative. */
export function parseAmount(input: string): number | null {
  if (!input.trim()) return null;
  try {
    const c = toCents(input);
    return c < 0 ? null : c;
  } catch {
    return null;
  }
}

/** Client-side conversion using the same math as core/fx convert; null when it cannot be computed. */
export function convertAmount(input: string, from: Currency, to: Currency, rates: UsdRates): { cents: number; rate: number } | null {
  const cents = parseAmount(input);
  if (cents === null) return null;
  try {
    return { cents: convert(cents, from, to, rates), rate: crossRate(from, to, rates) };
  } catch {
    return null;
  }
}

export function formatRate(rate: number): string {
  if (!Number.isFinite(rate)) return "–";
  return rate.toFixed(rate >= 100 ? 2 : 4);
}

export interface RateTable {
  header: Currency[];
  rows: { from: Currency; cells: (number | null)[] }[];
}

/** Matrix of cross rates: cell = 1 `from` in `to` (null on the diagonal). */
export function buildRateTable(rates: UsdRates, currencies: Currency[] = CURRENCIES): RateTable {
  return {
    header: currencies,
    rows: currencies.map((from) => ({
      from,
      cells: currencies.map((to) => (from === to ? null : crossRate(from, to, rates))),
    })),
  };
}

/** Deterministic (timezone independent) "2026-12-04 14:00 UTC"; falls back to the raw string. */
export function formatAsOf(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return `${d.toISOString().slice(0, 16).replace("T", " ")} UTC`;
}

const PROVIDER_NAMES: Record<string, string> = { frankfurter: "Frankfurter", openexchangerates: "Open Exchange Rates" };
export function providerLabel(id: string): string {
  return PROVIDER_NAMES[id.toLowerCase()] ?? id;
}

/**
 * A plain sentence describing a rate trend, for screen readers and as a caption under the chart:
 * "Over the last 30 days, 1 US dollar went from 1.3500 to 1.3700 CAD (up 1.5%). Low 1.3400 on Nov 9, high 1.3800 on Dec 1."
 */
export function trendSummary(points: { date: string; rate: number }[], cur: string, days: number): string {
  if (points.length < 2) return `No rate history available for ${cur} right now.`;
  const first = points[0];
  const last = points[points.length - 1];
  let low = first;
  let high = first;
  for (const p of points) {
    if (p.rate < low.rate) low = p;
    if (p.rate > high.rate) high = p;
  }
  const change = (last.rate - first.rate) / first.rate;
  const pctText = Math.abs(change) < 0.0005 ? "about the same" : `${change > 0 ? "up" : "down"} ${(Math.abs(change) * 100).toFixed(1)}%`;
  const day = (d: string) => formatDate(d.slice(0, 10), { year: false });
  return (
    `Over the last ${days} days, 1 US dollar went from ${formatRate(first.rate)} to ${formatRate(last.rate)} ${cur} (${pctText}). ` +
    `Low ${formatRate(low.rate)} on ${day(low.date)}, high ${formatRate(high.rate)} on ${day(high.date)}.`
  );
}

/** Keep points within the last `days` days of the newest point. */
export function lastDays<T extends { date: string }>(points: T[], days: number): T[] {
  if (points.length === 0) return [];
  const end = new Date(points[points.length - 1].date).getTime();
  const cutoff = end - days * 86_400_000;
  return points.filter((p) => new Date(p.date).getTime() >= cutoff);
}
