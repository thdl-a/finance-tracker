import type { Currency, UsdRates } from "../types";
import { ProviderError } from "../types";

export const FOREIGN: readonly Exclude<Currency, "USD">[] = ["CAD", "GBP", "EUR"];
export const TIMEOUT_MS = 10_000;

export async function getJson(fetchImpl: typeof fetch, url: string, label: string): Promise<unknown> {
  let res: Response;
  try {
    res = await fetchImpl(url, { signal: AbortSignal.timeout(TIMEOUT_MS) });
  } catch (e) {
    // Never include the URL: it may carry an API key.
    throw new ProviderError(`${label}: network error (${e instanceof Error ? e.name : "unknown"})`);
  }
  if (!res.ok) {
    const hint = res.status === 429 ? "rate limited (HTTP 429)" : `HTTP ${res.status}`;
    throw new ProviderError(`${label}: ${hint}`, res.status);
  }
  try {
    return await res.json();
  } catch {
    throw new ProviderError(`${label}: response was not valid JSON`, res.status);
  }
}

export function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

export function validRate(v: unknown): v is number {
  return typeof v === "number" && Number.isFinite(v) && v > 0;
}

/** Build UsdRates from a code->rate lookup; rejects missing/invalid values. */
export function buildRates(get: (c: Exclude<Currency, "USD">) => unknown, label: string): UsdRates {
  const rates: UsdRates = { USD: 1, CAD: 0, GBP: 0, EUR: 0 };
  for (const c of FOREIGN) {
    const r = get(c);
    if (!validRate(r)) throw new ProviderError(`${label}: missing or invalid ${c} rate`);
    rates[c] = r;
  }
  return rates;
}
