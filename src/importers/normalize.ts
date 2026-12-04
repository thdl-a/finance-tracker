/** Pure value normalizers: dates, amounts, sign strategies, merchant cleanup. */
import { toCents } from "@/core/money";

// ------------------------------------------------------------------ dates

/**
 * How to read ambiguous numeric dates. `auto` = US `M/D/Y` (every supported source is US);
 * 4-digit-first dates are always `Y-M-D`. Use `DMY` for day-first exports.
 */
export type DateFormat = "auto" | "MDY" | "DMY" | "YMD";

const MONTH_NAMES = [
  "january",
  "february",
  "march",
  "april",
  "may",
  "june",
  "july",
  "august",
  "september",
  "october",
  "november",
  "december",
];

function monthFromName(word: string): number | null {
  const w = word.toLowerCase();
  const idx = MONTH_NAMES.findIndex((m) => m === w || m.slice(0, 3) === w || (m === "september" && w === "sept"));
  return idx === -1 ? null : idx + 1;
}

function expandYear(y: string): number | null {
  if (y.length === 4) return Number(y);
  if (y.length === 2) {
    const n = Number(y);
    return n < 70 ? 2000 + n : 1900 + n;
  }
  return null;
}

function buildIso(y: number | null, m: number, d: number): string | null {
  if (y === null || y < 1900 || y > 2100 || m < 1 || m > 12 || d < 1) return null;
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  if (d > last) return null;
  return `${String(y).padStart(4, "0")}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}

const TIME_SUFFIX = /[T\s]+\d{1,2}:\d{2}(?::\d{2}(?:\.\d+)?)?\s*(?:[AP]M)?\s*(?:Z|[+-]\d{2}:?\d{2})?$/i;

/**
 * Parse a date cell to ISO `YYYY-MM-DD`, or null if unparseable or impossible
 * (e.g. 02/30/2026). Accepts MM/DD/YYYY, M/D/YY, YYYY-MM-DD, DD Mon YYYY, Mon DD, YYYY,
 * with an optional trailing time which is ignored.
 */
export function normalizeDate(input: string, format: DateFormat = "auto"): string | null {
  const s = input.trim().replace(TIME_SUFFIX, "").trim();
  if (!s) return null;

  const numeric = /^(\d{1,4})[-/.](\d{1,2})[-/.](\d{1,4})$/.exec(s);
  if (numeric) {
    const [, p1, p2, p3] = numeric;
    if (p1.length === 4) return p3.length <= 2 ? buildIso(Number(p1), Number(p2), Number(p3)) : null;
    if (p1.length > 2 || (p3.length !== 2 && p3.length !== 4)) return null;
    if (format === "YMD") return p3.length <= 2 ? buildIso(expandYear(p1), Number(p2), Number(p3)) : null;
    if (format === "DMY") return buildIso(expandYear(p3), Number(p2), Number(p1));
    return buildIso(expandYear(p3), Number(p1), Number(p2));
  }

  const dayFirst = /^(\d{1,2})(?:st|nd|rd|th)?[\s\-/]+([A-Za-z]{3,9})\.?,?[\s\-/]+(\d{4}|\d{2})$/.exec(s);
  if (dayFirst) {
    const m = monthFromName(dayFirst[2]);
    return m === null ? null : buildIso(expandYear(dayFirst[3]), m, Number(dayFirst[1]));
  }

  const monthFirst = /^([A-Za-z]{3,9})\.?\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(\d{4}|\d{2})$/.exec(s);
  if (monthFirst) {
    const m = monthFromName(monthFirst[1]);
    return m === null ? null : buildIso(expandYear(monthFirst[3]), m, Number(monthFirst[2]));
  }
  return null;
}

// ------------------------------------------------------------------ amounts

/**
 * Parse an amount cell to signed integer cents (sign exactly as written: `-12.00`, `(12.00)`
 * and `12.00-` are all -1200). Returns null for an empty cell; throws on garbage.
 * Accepts `$1,234.56`, `USD 5`, `+5`. Rejects ambiguous forms such as `1.234,56`.
 */
export function parseAmount(input: string): number | null {
  const original = input;
  let s = input.trim();
  if (s === "") return null;
  s = s.replace(/USD/gi, "").replace(/[$\s]/g, "");

  let markers = 0;
  if (/^\(.*\)$/.test(s)) {
    markers++;
    s = s.slice(1, -1);
  }
  if (s.startsWith("-")) {
    markers++;
    s = s.slice(1);
  } else if (s.startsWith("+")) {
    s = s.slice(1);
  }
  if (s.endsWith("-")) {
    markers++;
    s = s.slice(0, -1);
  }
  // `$-5.00` and `-$5.00` both end up here with the `$` already removed.
  if (markers > 1 || !/\d/.test(s) || !/^(?:\d{1,3}(?:,\d{3})+|\d+)?(?:\.\d+)?$/.test(s)) {
    throw new Error(`Invalid amount "${original.trim()}"`);
  }
  const cents = toCents(s);
  if (cents === 0) return 0;
  return markers === 1 ? -cents : cents;
}

// ------------------------------------------------------------------ sign strategies

/**
 * How to turn amount columns into the app convention (positive = money out).
 *
 * - `single`: one signed column, taken as-is (source positive = money out). Set `invert` when
 *   the source shows spending as negative (e.g. Chase: purchases are negative).
 * - `debitCredit`: two columns. Debit = out, credit = in. Magnitudes are used, so exports that
 *   print debits as negative numbers still work.
 * - `typeColumn`: an unsigned or signed amount plus a type column. Values listed in `outValues`
 *   are money out, `inValues` money in (case/whitespace-insensitive). Unknown types are errors.
 */
export type SignStrategy =
  | { kind: "single"; column: string; invert?: boolean }
  | { kind: "debitCredit"; debitColumn: string; creditColumn: string }
  | { kind: "typeColumn"; amountColumn: string; typeColumn: string; outValues: string[]; inValues: string[] };

export function signStrategyColumns(s: SignStrategy): string[] {
  switch (s.kind) {
    case "single":
      return [s.column];
    case "debitCredit":
      return [s.debitColumn, s.creditColumn];
    case "typeColumn":
      return [s.amountColumn, s.typeColumn];
  }
}

const norm = (v: string) => v.trim().toLowerCase().replace(/\s+/g, " ");

/** Resolve a row's amount to cents in app convention. `get` reads a cell by column reference. */
export function resolveAmount(strategy: SignStrategy, get: (column: string) => string): number {
  switch (strategy.kind) {
    case "single": {
      const v = parseAmount(get(strategy.column));
      if (v === null) throw new Error(`Missing amount in "${strategy.column}"`);
      return strategy.invert ? (v === 0 ? 0 : -v) : v;
    }
    case "debitCredit": {
      const debit = parseAmount(get(strategy.debitColumn));
      const credit = parseAmount(get(strategy.creditColumn));
      if (debit === null && credit === null) {
        throw new Error(`Missing amount: both "${strategy.debitColumn}" and "${strategy.creditColumn}" are empty`);
      }
      const net = Math.abs(debit ?? 0) - Math.abs(credit ?? 0);
      return net === 0 ? 0 : net;
    }
    case "typeColumn": {
      const v = parseAmount(get(strategy.amountColumn));
      if (v === null) throw new Error(`Missing amount in "${strategy.amountColumn}"`);
      const type = norm(get(strategy.typeColumn));
      if (strategy.outValues.some((o) => norm(o) === type)) return Math.abs(v);
      if (strategy.inValues.some((o) => norm(o) === type)) return Math.abs(v) === 0 ? 0 : -Math.abs(v);
      throw new Error(`Unrecognized transaction type "${get(strategy.typeColumn)}" in "${strategy.typeColumn}"`);
    }
  }
}

// ------------------------------------------------------------------ merchants

/**
 * Conservative display cleanup. Always collapses whitespace. Additionally strips:
 * a leading `SQ *` / `TST*` processor prefix; a fixed-width trailing location block
 * (fields separated by 2+ spaces ending in a state code); trailing `#1234` / `STORE 1234`
 * store numbers; trailing bare numbers of 4+ digits. Never returns an empty string for
 * non-empty input.
 */
export function cleanMerchant(description: string): string {
  const collapsed = description.replace(/\s+/g, " ").trim();
  if (!collapsed) return "";

  let s = description.trim();
  const segments = s.split(/\s{2,}/);
  if (segments.length >= 2 && /(?:^|\s)[A-Z]{2}$/.test(segments[segments.length - 1]) && segments[0].length >= 3) {
    s = segments[0];
  }
  s = s.replace(/\s+/g, " ").trim();
  s = s.replace(/^(?:SQ|TST)\s?\*\s*/i, "");
  s = s.replace(/\s+(?:#\s?\d+|(?:STORE|STR|NO\.?|UNIT)\s?#?\s?\d+)$/i, "");
  const withoutNumber = s.replace(/\s+\d{4,}$/, "");
  if (/[A-Za-z]/.test(withoutNumber)) s = withoutNumber;
  s = s.trim();
  return s.length >= 2 ? s : collapsed;
}
