/**
 * Open Exchange Rates (keyed). Chosen after comparing free tiers on 2026-12-04:
 *   - Open Exchange Rates "Forever Free": 1,000 requests/month, HOURLY updates, no card.
 *     Free plan is USD-base only (exactly what we need); `symbols` is allowed on free.
 *     https://openexchangerates.org/signup/free
 *     https://docs.openexchangerates.org/reference/latest-json
 *   - ExchangeRate-API free: daily updates only (hourly is a paid Pro feature), ~1.5k/month
 *     https://www.exchangerate-api.com/docs/free  -> no fresher than Frankfurter, not chosen.
 * Budget: the service caches for maxAgeMs; hourly refresh is ~720 calls/month (< 1,000).
 * Do not set maxAgeMs below ~45 minutes on the free tier.
 *
 *   GET https://openexchangerates.org/api/latest.json?app_id=KEY&symbols=CAD,GBP,EUR
 *   -> { timestamp: 1449877801 (unix seconds), base: "USD", rates: { CAD: 1.4, ... } }
 * The key is sent server-side only (never import this module from client code) and is
 * never included in error messages. Historical data costs one request per day, so
 * history() is intentionally omitted; the service falls back to Frankfurter for it.
 */
import type { RateProvider, RateQuote } from "../types";
import { ProviderError } from "../types";
import { FOREIGN, buildRates, getJson, isRecord } from "./shared";

export interface OpenExchangeRatesOptions {
  apiKey: string;
  baseUrl?: string;
  fetchImpl?: typeof fetch;
  now?: () => Date;
}

export function createOpenExchangeRatesProvider(opts: OpenExchangeRatesOptions): RateProvider {
  const baseUrl = opts.baseUrl ?? "https://openexchangerates.org";
  const now = opts.now ?? (() => new Date());
  const label = "Open Exchange Rates";
  return {
    id: "openexchangerates",
    label,
    requiresKey: true,
    updateCadence: "Hourly (free plan, 1,000 requests/month)",
    async latest(call) {
      const f = call?.fetchImpl ?? opts.fetchImpl ?? fetch;
      const qs = new URLSearchParams({ app_id: opts.apiKey, symbols: FOREIGN.join(",") });
      const json = await getJson(f, `${baseUrl}/api/latest.json?${qs}`, label);
      if (!isRecord(json) || !isRecord(json.rates)) throw new ProviderError(`${label}: unexpected response shape`);
      if (json.base !== "USD") throw new ProviderError(`${label}: unexpected base currency`);
      const ts = json.timestamp;
      if (typeof ts !== "number" || !Number.isFinite(ts) || ts <= 0) {
        throw new ProviderError(`${label}: missing timestamp`);
      }
      const rawRates = json.rates;
      const rates = buildRates((c) => rawRates[c], label);
      const quote: RateQuote = {
        base: "USD",
        rates,
        asOf: new Date(ts * 1000).toISOString(),
        provider: "openexchangerates",
        fetchedAt: now().toISOString(),
      };
      return quote;
    },
  };
}
