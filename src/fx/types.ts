import type { Currency, UsdRates } from "../core/fx";

export type { Currency, UsdRates };

export interface RateQuote {
  base: "USD";
  /** Units of each currency per 1 USD (USD = 1). */
  rates: UsdRates;
  /** Provider's own ISO timestamp for the rates. */
  asOf: string;
  provider: string;
  /** When we fetched it (ISO). Cache freshness is measured against this. */
  fetchedAt: string;
}

export interface RatePoint {
  /** ISO date, YYYY-MM-DD */
  date: string;
  /** Units of `quote` currency per 1 USD. */
  rate: number;
}

export interface ProviderCallOptions {
  fetchImpl?: typeof fetch;
}

export interface RateProvider {
  id: string;
  label: string;
  requiresKey: boolean;
  updateCadence: string;
  latest(opts?: ProviderCallOptions): Promise<RateQuote>;
  history?(
    quote: Currency,
    fromISODate: string,
    toISODate: string,
    opts?: ProviderCallOptions,
  ): Promise<RatePoint[]>;
}

/** Persistence boundary; the DB layer implements this. */
export interface RateStore {
  save(quote: RateQuote): Promise<void>;
  /** Most recently fetched quote, or null. */
  latest(): Promise<RateQuote | null>;
  /** Daily points (USD -> `quote`), ascending by date, inclusive range. */
  history(quote: Currency, fromISODate: string, toISODate: string): Promise<RatePoint[]>;
  /** Optional: cache provider-supplied history. */
  saveHistory?(quote: Currency, points: RatePoint[]): Promise<void>;
}

export class FxUnavailableError extends Error {
  readonly causes: string[];
  constructor(message: string, causes: string[] = []) {
    super(message);
    this.name = "FxUnavailableError";
    this.causes = causes;
  }
}

/** Thrown by providers for HTTP / payload problems. */
export class ProviderError extends Error {
  readonly status?: number;
  constructor(message: string, status?: number) {
    super(message);
    this.name = "ProviderError";
    this.status = status;
  }
}

/** In-memory store for tests/dev. History = one point per UTC asOf day from saved quotes, plus saved points. */
export function createMemoryRateStore(): RateStore {
  let last: RateQuote | null = null;
  const days = new Map<Currency, Map<string, number>>();
  const put = (c: Currency, date: string, rate: number) => {
    let m = days.get(c);
    if (!m) days.set(c, (m = new Map()));
    m.set(date, rate);
  };
  return {
    async save(q) {
      last = q;
      const date = q.asOf.slice(0, 10);
      for (const c of ["CAD", "GBP", "EUR"] as const) put(c, date, q.rates[c]);
    },
    async latest() {
      return last;
    },
    async history(c, from, to) {
      const m = days.get(c);
      if (!m) return [];
      return [...m.entries()]
        .filter(([d]) => d >= from && d <= to)
        .sort(([a], [b]) => (a < b ? -1 : 1))
        .map(([date, rate]) => ({ date, rate }));
    },
    async saveHistory(c, points) {
      for (const p of points) put(c, p.date, p.rate);
    },
  };
}
