/** Currency conversion. Rates are quoted as units of currency per 1 USD (USD = 1). */
export type Currency = "USD" | "CAD" | "GBP" | "EUR";
export type UsdRates = Record<Currency, number>;

export function convert(amountCents: number, from: Currency, to: Currency, rates: UsdRates): number {
  if (from === to) return amountCents;
  const rFrom = rates[from];
  const rTo = rates[to];
  if (!(rFrom > 0) || !(rTo > 0)) throw new Error(`Missing rate for ${from}→${to}`);
  return Math.round((amountCents / rFrom) * rTo);
}

/** Rate for 1 unit of `from` expressed in `to`. */
export function crossRate(from: Currency, to: Currency, rates: UsdRates): number {
  return rates[to] / rates[from];
}

/** True when a quote older than `maxAgeMs` should be shown as stale. */
export function isStale(asOfIso: string, now: Date, maxAgeMs: number): boolean {
  return now.getTime() - new Date(asOfIso).getTime() > maxAgeMs;
}
