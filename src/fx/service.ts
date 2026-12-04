import { convert as convertCents, crossRate } from "../core/fx";
import type { Currency } from "../core/fx";
import type { RatePoint, RateProvider, RateQuote, RateStore } from "./types";
import { FxUnavailableError } from "./types";

export interface FxServiceOptions {
  providers: RateProvider[];
  store: RateStore;
  now?: () => Date;
  /** Cache lifetime, measured from quote.fetchedAt. Default 1 hour. */
  maxAgeMs?: number;
  /** Passed to every provider call (tests inject a fake). */
  fetchImpl?: typeof fetch;
}

export type LatestResult = RateQuote & { stale: boolean; error?: string };

export interface ConvertResult {
  amountCents: number;
  rate: number;
  asOf: string;
  provider: string;
  stale: boolean;
}

export interface FxService {
  getLatest(): Promise<LatestResult>;
  convert(amountCents: number, from: Currency, to: Currency): Promise<ConvertResult>;
  history(quote: Currency, days: number): Promise<RatePoint[]>;
}

const DAY_MS = 86_400_000;
const msg = (e: unknown) => (e instanceof Error ? e.message : String(e));
const isoDay = (d: Date) => d.toISOString().slice(0, 10);

export function createFxService(opts: FxServiceOptions): FxService {
  const { providers, store, fetchImpl } = opts;
  const now = opts.now ?? (() => new Date());
  const maxAgeMs = opts.maxAgeMs ?? 3_600_000;
  const call = fetchImpl ? { fetchImpl } : undefined;
  let inflight: Promise<LatestResult> | null = null;

  async function refresh(cached: RateQuote | null): Promise<LatestResult> {
    const errors: string[] = [];
    for (const p of providers) {
      try {
        const q = await p.latest(call);
        await store.save(q);
        return { ...q, stale: false };
      } catch (e) {
        errors.push(`${p.id}: ${msg(e)}`);
      }
    }
    const error = errors.length ? errors.join("; ") : "no providers configured";
    if (cached) return { ...cached, stale: true, error };
    throw new FxUnavailableError(`Exchange rates unavailable (${error})`, errors);
  }

  async function getLatest(): Promise<LatestResult> {
    if (inflight) return inflight;
    const cached = await store.latest();
    if (cached && now().getTime() - new Date(cached.fetchedAt).getTime() < maxAgeMs) {
      return { ...cached, stale: false };
    }
    // Re-check: another caller may have started a refresh while we awaited the store.
    if (!inflight) {
      inflight = refresh(cached).finally(() => {
        inflight = null;
      });
    }
    return inflight;
  }

  return {
    getLatest,
    async convert(amountCents, from, to) {
      const q = await getLatest();
      return {
        amountCents: convertCents(amountCents, from, to, q.rates),
        rate: crossRate(from, to, q.rates),
        asOf: q.asOf,
        provider: q.provider,
        stale: q.stale,
      };
    },
    async history(quote, days) {
      if (quote === "USD") return [];
      const today = now();
      const to = isoDay(today);
      const from = isoDay(new Date(today.getTime() - days * DAY_MS));
      const stored = await store.history(quote, from, to);
      // Weekends/holidays leave gaps, so allow a few days of slack at either end.
      const slack = 4 * DAY_MS;
      const covers =
        stored.length > 0 &&
        new Date(stored[0].date).getTime() - new Date(from).getTime() <= slack &&
        new Date(to).getTime() - new Date(stored[stored.length - 1].date).getTime() <= slack;
      if (covers) return stored;
      const errors: string[] = [];
      for (const p of providers) {
        if (!p.history) continue;
        try {
          const pts = await p.history(quote, from, to, call);
          if (pts.length === 0) continue;
          await store.saveHistory?.(quote, pts);
          return pts;
        } catch (e) {
          errors.push(`${p.id}: ${msg(e)}`);
        }
      }
      if (stored.length) return stored;
      if (errors.length) throw new FxUnavailableError(`Rate history unavailable (${errors.join("; ")})`, errors);
      return [];
    },
  };
}
