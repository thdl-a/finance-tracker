/**
 * Frankfurter (ECB reference rates). No API key.
 * Host/paths verified 2026-12-04 against https://frankfurter.dev and live responses:
 *   base    https://api.frankfurter.dev   (frankfurter.app / v1 paths are legacy; not used)
 *   latest  GET /v2/rates?base=USD&quotes=CAD,GBP,EUR
 *   series  GET /v2/rates?from=YYYY-MM-DD&to=YYYY-MM-DD&base=USD&quotes=GBP
 * Response (both): array of { date: "YYYY-MM-DD", base: "USD", quote: "CAD", rate: 1.426 }.
 * Rates are published once per working day (~16:00 CET), so asOf is that date at 00:00Z.
 */
import type { Currency, RatePoint, RateProvider, RateQuote } from "../types";
import { ProviderError } from "../types";
import { FOREIGN, buildRates, getJson, isRecord, validRate } from "./shared";

export interface FrankfurterOptions {
  baseUrl?: string;
  fetchImpl?: typeof fetch;
  now?: () => Date;
}

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

export function createFrankfurterProvider(opts: FrankfurterOptions = {}): RateProvider {
  const baseUrl = opts.baseUrl ?? "https://api.frankfurter.dev";
  const now = opts.now ?? (() => new Date());
  const label = "Frankfurter";

  const rows = (json: unknown): Record<string, unknown>[] => {
    if (!Array.isArray(json)) throw new ProviderError(`${label}: unexpected response shape`);
    return json.filter(isRecord);
  };

  return {
    id: "frankfurter",
    label: "Frankfurter (ECB)",
    requiresKey: false,
    updateCadence: "Daily on ECB working days (~16:00 CET)",
    async latest(call) {
      const f = call?.fetchImpl ?? opts.fetchImpl ?? fetch;
      const json = await getJson(f, `${baseUrl}/v2/rates?base=USD&quotes=${FOREIGN.join(",")}`, label);
      const byQuote = new Map<string, number>();
      let date = "";
      for (const r of rows(json)) {
        if (r.base !== "USD" || typeof r.quote !== "string") continue;
        if (typeof r.date !== "string" || !ISO_DATE.test(r.date)) continue;
        if (validRate(r.rate)) {
          byQuote.set(r.quote, r.rate);
          if (r.date > date) date = r.date;
        }
      }
      const rates = buildRates((c) => byQuote.get(c), label);
      const quote: RateQuote = {
        base: "USD",
        rates,
        asOf: `${date}T00:00:00.000Z`,
        provider: "frankfurter",
        fetchedAt: now().toISOString(),
      };
      return quote;
    },
    async history(quote: Currency, from, to, call): Promise<RatePoint[]> {
      if (quote === "USD") return [];
      const f = call?.fetchImpl ?? opts.fetchImpl ?? fetch;
      const url = `${baseUrl}/v2/rates?from=${from}&to=${to}&base=USD&quotes=${quote}`;
      const points: RatePoint[] = [];
      for (const r of rows(await getJson(f, url, label))) {
        if (r.quote !== quote || typeof r.date !== "string" || !ISO_DATE.test(r.date)) continue;
        if (!validRate(r.rate)) throw new ProviderError(`${label}: invalid history rate`);
        points.push({ date: r.date, rate: r.rate });
      }
      return points.sort((a, b) => (a.date < b.date ? -1 : 1));
    },
  };
}
