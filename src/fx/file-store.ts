/**
 * RateStore persisted as a small JSON file shared by all profiles (exchange rates aren't personal data):
 * <DATA_DIR>/fx-cache.json. Written atomically (temp file + rename).
 */
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { Currency, RatePoint, RateQuote, RateStore } from "./types";
import { withFileRetry } from "@/profiles/fs-retry";

interface FileShape {
  version: 1;
  latest: RateQuote | null;
  history: Partial<Record<Currency, Record<string, number>>>;
}

const QUOTES = ["CAD", "GBP", "EUR"] as const;
/** Keep roughly a year of daily points per currency. */
const MAX_DAYS = 400;

export function createFileRateStore(file: string): RateStore {
  const read = (): FileShape => {
    if (!existsSync(file)) return { version: 1, latest: null, history: {} };
    try {
      return JSON.parse(readFileSync(file, "utf8")) as FileShape;
    } catch {
      return { version: 1, latest: null, history: {} }; // corrupt cache: start over
    }
  };
  const write = (data: FileShape) => {
    for (const c of QUOTES) {
      const h = data.history[c];
      if (!h) continue;
      const dates = Object.keys(h).sort();
      for (const d of dates.slice(0, Math.max(0, dates.length - MAX_DAYS))) delete h[d];
    }
    mkdirSync(path.dirname(file), { recursive: true });
    const tmp = `${file}.${process.pid}.tmp`;
    writeFileSync(tmp, JSON.stringify(data));
    withFileRetry(() => renameSync(tmp, file)); // Windows: antivirus may hold the file for a moment
  };
  const put = (data: FileShape, c: Currency, date: string, rate: number) => {
    (data.history[c] ??= {})[date] = rate;
  };

  return {
    async save(q) {
      const data = read();
      data.latest = q;
      for (const c of QUOTES) put(data, c, q.asOf.slice(0, 10), q.rates[c]);
      write(data);
    },
    async latest() {
      return read().latest;
    },
    async history(c, from, to): Promise<RatePoint[]> {
      const h = read().history[c] ?? {};
      return Object.entries(h)
        .filter(([d]) => d >= from && d <= to)
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([date, rate]) => ({ date, rate }));
    },
    async saveHistory(c, points) {
      const data = read();
      for (const p of points) put(data, c, p.date, p.rate);
      write(data);
    },
  };
}
