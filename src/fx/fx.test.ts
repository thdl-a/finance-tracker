import { describe, expect, it, vi } from "vitest";
import { createFxService, createMemoryRateStore, FxUnavailableError, providersFromEnv } from "./index";
import { createFrankfurterProvider } from "./providers/frankfurter";
import { createOpenExchangeRatesProvider } from "./providers/openexchangerates";
import type { RateQuote } from "./types";

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

const FRANK_LATEST = [
  { date: "2026-12-04", base: "USD", quote: "CAD", rate: 1.4 },
  { date: "2026-12-04", base: "USD", quote: "EUR", rate: 0.9 },
  { date: "2026-12-04", base: "USD", quote: "GBP", rate: 0.8 },
];
const OXR_LATEST = {
  disclaimer: "x",
  license: "x",
  timestamp: 1796385600,
  base: "USD",
  rates: { CAD: 1.41, EUR: 0.91, GBP: 0.79 },
};

const T0 = new Date("2026-12-04T12:00:00.000Z");

function quote(over: Partial<RateQuote> = {}): RateQuote {
  return {
    base: "USD",
    rates: { USD: 1, CAD: 1.5, GBP: 0.75, EUR: 0.9 },
    asOf: "2026-12-04T00:00:00.000Z",
    provider: "frankfurter",
    fetchedAt: T0.toISOString(),
    ...over,
  };
}

describe("frankfurter provider", () => {
  it("parses latest rows and uses the v2 endpoint", async () => {
    const f = vi.fn(async () => json(FRANK_LATEST));
    const p = createFrankfurterProvider({ fetchImpl: f as unknown as typeof fetch, now: () => T0 });
    const q = await p.latest();
    expect(q.rates).toEqual({ USD: 1, CAD: 1.4, EUR: 0.9, GBP: 0.8 });
    expect(q.asOf).toBe("2026-12-04T00:00:00.000Z");
    expect(q.fetchedAt).toBe(T0.toISOString());
    const url = String((f.mock.calls[0] as unknown[])[0]);
    expect(url).toBe("https://api.frankfurter.dev/v2/rates?base=USD&quotes=CAD,GBP,EUR");
  });

  it("parses history time series sorted by date", async () => {
    const f = vi.fn(async () =>
      json([
        { date: "2026-12-02", base: "USD", quote: "GBP", rate: 0.77 },
        { date: "2026-12-01", base: "USD", quote: "GBP", rate: 0.76 },
      ]),
    );
    const p = createFrankfurterProvider({ fetchImpl: f as unknown as typeof fetch });
    const pts = await p.history!("GBP", "2026-12-01", "2026-12-02");
    expect(pts).toEqual([
      { date: "2026-12-01", rate: 0.76 },
      { date: "2026-12-02", rate: 0.77 },
    ]);
    expect(String((f.mock.calls[0] as unknown[])[0])).toContain("from=2026-12-01&to=2026-12-02&base=USD&quotes=GBP");
  });

  it("rejects missing, malformed and non-positive rates", async () => {
    const bad: unknown[] = [
      FRANK_LATEST.slice(0, 2),
      { not: "an array" },
      FRANK_LATEST.map((r) => (r.quote === "EUR" ? { ...r, rate: "0.9" } : r)),
      FRANK_LATEST.map((r) => (r.quote === "EUR" ? { ...r, rate: 0 } : r)),
      FRANK_LATEST.map((r) => (r.quote === "EUR" ? { ...r, rate: null } : r)),
    ];
    for (const body of bad) {
      const p = createFrankfurterProvider({ fetchImpl: (async () => json(body)) as unknown as typeof fetch });
      await expect(p.latest()).rejects.toThrow(/Frankfurter/);
    }
  });

  it("surfaces HTTP 429 and 500", async () => {
    for (const [status, re] of [
      [429, /429/],
      [500, /500/],
    ] as const) {
      const p = createFrankfurterProvider({ fetchImpl: (async () => json({}, status)) as unknown as typeof fetch });
      await expect(p.latest()).rejects.toMatchObject({ status, message: expect.stringMatching(re) });
    }
  });
});

describe("open exchange rates provider", () => {
  it("parses documented shape and sends key as app_id", async () => {
    const f = vi.fn(async () => json(OXR_LATEST));
    const p = createOpenExchangeRatesProvider({ apiKey: "SECRET", fetchImpl: f as unknown as typeof fetch, now: () => T0 });
    const q = await p.latest();
    expect(q.rates).toEqual({ USD: 1, CAD: 1.41, EUR: 0.91, GBP: 0.79 });
    expect(q.asOf).toBe(new Date(1796385600 * 1000).toISOString());
    expect(q.provider).toBe("openexchangerates");
    const url = String((f.mock.calls[0] as unknown[])[0]);
    expect(url).toContain("https://openexchangerates.org/api/latest.json?");
    expect(url).toContain("app_id=SECRET");
    expect(url).toContain("symbols=CAD%2CGBP%2CEUR");
  });

  it("rejects malformed payloads", async () => {
    const bad = [
      { ...OXR_LATEST, rates: { CAD: 1.4, EUR: 0.9 } },
      { ...OXR_LATEST, rates: { ...OXR_LATEST.rates, GBP: -1 } },
      { ...OXR_LATEST, base: "EUR" },
      { ...OXR_LATEST, timestamp: undefined },
      { error: true, status: 401, message: "invalid_app_id" },
    ];
    for (const body of bad) {
      const p = createOpenExchangeRatesProvider({ apiKey: "k", fetchImpl: (async () => json(body)) as unknown as typeof fetch });
      await expect(p.latest()).rejects.toThrow(/Open Exchange Rates/);
    }
  });

  it("handles 429 / 500 without leaking the key", async () => {
    for (const status of [429, 500]) {
      const p = createOpenExchangeRatesProvider({ apiKey: "SECRET", fetchImpl: (async () => json({}, status)) as unknown as typeof fetch });
      const err = await p.latest().catch((e: Error) => e);
      expect((err as Error).message).toContain(String(status));
      expect((err as Error).message).not.toContain("SECRET");
    }
  });

  it("does not leak the key on network errors", async () => {
    const p = createOpenExchangeRatesProvider({
      apiKey: "SECRET",
      fetchImpl: (async () => {
        throw new TypeError("fetch failed https://x?app_id=SECRET");
      }) as unknown as typeof fetch,
    });
    const err = (await p.latest().catch((e: Error) => e)) as Error;
    expect(err.message).not.toContain("SECRET");
  });
});

describe("fx service", () => {
  function setup(handler: (url: string) => Response | Promise<Response>, opts: { keyed?: boolean; maxAgeMs?: number; now?: () => Date } = {}) {
    const fetchImpl = vi.fn(async (input: unknown) => handler(String(input)));
    const store = createMemoryRateStore();
    const now = opts.now ?? (() => T0);
    const providers = [
      ...(opts.keyed ? [createOpenExchangeRatesProvider({ apiKey: "k", now })] : []),
      createFrankfurterProvider({ now }),
    ];
    const svc = createFxService({ providers, store, now, maxAgeMs: opts.maxAgeMs ?? 3_600_000, fetchImpl: fetchImpl as unknown as typeof fetch });
    return { svc, store, fetchImpl };
  }
  const routes = (url: string) =>
    url.includes("openexchangerates") ? json(OXR_LATEST) : json(FRANK_LATEST);

  it("fresh cache -> no fetch", async () => {
    const { svc, store, fetchImpl } = setup(routes);
    await store.save(quote());
    const r = await svc.getLatest();
    expect(r.stale).toBe(false);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("old cache triggers fetch, saves and returns new quote", async () => {
    const { svc, store, fetchImpl } = setup(routes);
    await store.save(quote({ fetchedAt: new Date(T0.getTime() - 2 * 3_600_000).toISOString() }));
    const r = await svc.getLatest();
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(r.rates.CAD).toBe(1.4);
    expect((await store.latest())?.rates.CAD).toBe(1.4);
  });

  it("keyed provider first; failure falls back to Frankfurter", async () => {
    const { svc, fetchImpl } = setup((u) => (u.includes("openexchangerates") ? json({}, 500) : json(FRANK_LATEST)), { keyed: true });
    const r = await svc.getLatest();
    expect(r.provider).toBe("frankfurter");
    expect(r.stale).toBe(false);
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    expect(String(fetchImpl.mock.calls[0][0])).toContain("openexchangerates");
  });

  it("keyed provider success skips Frankfurter", async () => {
    const { svc, fetchImpl } = setup(routes, { keyed: true });
    const r = await svc.getLatest();
    expect(r.provider).toBe("openexchangerates");
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it("429 on keyed provider falls back", async () => {
    const { svc } = setup((u) => (u.includes("openexchangerates") ? json({}, 429) : json(FRANK_LATEST)), { keyed: true });
    expect((await svc.getLatest()).provider).toBe("frankfurter");
  });

  it("all fail -> stale cached quote with error", async () => {
    const { svc, store } = setup(() => json({}, 500), { keyed: true });
    await store.save(quote({ fetchedAt: new Date(T0.getTime() - 5 * 3_600_000).toISOString() }));
    const r = await svc.getLatest();
    expect(r.stale).toBe(true);
    expect(r.error).toMatch(/openexchangerates.*500.*frankfurter.*500/);
    expect(r.rates.CAD).toBe(1.5);
  });

  it("all fail and nothing stored -> FxUnavailableError", async () => {
    const { svc } = setup(() => json({}, 429));
    await expect(svc.getLatest()).rejects.toBeInstanceOf(FxUnavailableError);
  });

  it("malformed payload counts as failure", async () => {
    const { svc } = setup(() => json([{ date: "2026-12-04", base: "USD", quote: "CAD", rate: 1.4 }]));
    await expect(svc.getLatest()).rejects.toBeInstanceOf(FxUnavailableError);
  });

  it("dedupes concurrent fetches", async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const { svc, fetchImpl } = setup(async () => {
      await gate;
      return json(FRANK_LATEST);
    });
    const a = svc.getLatest();
    const b = svc.getLatest();
    release();
    const [ra, rb] = await Promise.all([a, b]);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(ra).toEqual(rb);
    await svc.getLatest(); // now cached
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it("converts CAD -> GBP across USD", async () => {
    const { svc } = setup(routes);
    const r = await svc.convert(14_000, "CAD", "GBP"); // 140.00 CAD
    // 14000 / 1.4 * 0.8 = 8000
    expect(r.amountCents).toBe(8000);
    expect(r.rate).toBeCloseTo(0.8 / 1.4, 10);
    expect(r.provider).toBe("frankfurter");
    expect(r.asOf).toBe("2026-12-04T00:00:00.000Z");
    expect(r.stale).toBe(false);
  });

  it("convert reports stale when serving fallback cache", async () => {
    const { svc, store } = setup(() => json({}, 500));
    await store.save(quote({ fetchedAt: new Date(T0.getTime() - 9e6).toISOString() }));
    expect((await svc.convert(100, "USD", "EUR")).stale).toBe(true);
  });

  it("history: store first, provider fallback, then cached", async () => {
    const series = [
      { date: "2026-11-30", base: "USD", quote: "GBP", rate: 0.76 },
      { date: "2026-12-03", base: "USD", quote: "GBP", rate: 0.77 },
    ];
    const { svc, fetchImpl } = setup(() => json(series));
    const first = await svc.history("GBP", 5);
    expect(first).toHaveLength(2);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const second = await svc.history("GBP", 5);
    expect(second).toEqual(first);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it("history: provider failure with empty store throws FxUnavailableError", async () => {
    const { svc } = setup(() => json({}, 500));
    await expect(svc.history("EUR", 30)).rejects.toBeInstanceOf(FxUnavailableError);
  });
});

describe("providersFromEnv", () => {
  it("defaults to Frankfurter", () => {
    expect(providersFromEnv({}).map((p) => p.id)).toEqual(["frankfurter"]);
    expect(providersFromEnv({ FX_PROVIDER: "frankfurter" }).map((p) => p.id)).toEqual(["frankfurter"]);
  });
  it("keyed first, Frankfurter fallback", () => {
    const ps = providersFromEnv({ FX_PROVIDER: "openexchangerates", FX_API_KEY: "k" });
    expect(ps.map((p) => p.id)).toEqual(["openexchangerates", "frankfurter"]);
  });
  it("unknown provider warns and uses Frankfurter only", () => {
    const warn = vi.fn();
    expect(providersFromEnv({ FX_PROVIDER: "nope", FX_API_KEY: "k" }, { warn }).map((p) => p.id)).toEqual(["frankfurter"]);
    expect(warn).toHaveBeenCalledOnce();
  });
  it("keyed provider without a key warns", () => {
    const warn = vi.fn();
    expect(providersFromEnv({ FX_PROVIDER: "openexchangerates" }, { warn }).map((p) => p.id)).toEqual(["frankfurter"]);
    expect(warn).toHaveBeenCalledOnce();
  });
});
