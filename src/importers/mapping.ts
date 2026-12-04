/**
 * Column mapping: the single description of "how to read this CSV". Presets embed one;
 * the manual fallback UI builds one. A mapping is plain JSON (no functions/regex objects)
 * so it can be stored and replayed.
 *
 * Column references are header names, matched case/space/punctuation-insensitively
 * ("Card No." matches "card no"). For headerless files use positional refs: "#1", "#2", ...
 */
import type { CategoryKey } from "@/core/categories";
import type { CsvRecord } from "./csv";
import {
  cleanMerchant,
  normalizeDate,
  resolveAmount,
  signStrategyColumns,
  type DateFormat,
  type SignStrategy,
} from "./normalize";
import type { ImportRowError, ParsedTransaction } from "./types";

export type { DateFormat, SignStrategy } from "./normalize";

/** Which rows are transfers / card payments (not spending, not income). All matching is case-insensitive. */
export interface TransferRules {
  /** Column holding a transaction type (e.g. Chase "Type"). */
  typeColumn?: string;
  /** Type values (exact, case-insensitive) that mark a transfer, e.g. ["Payment"]. */
  typeValues?: string[];
  /** Regex sources tested against the description. */
  descriptionPatterns?: string[];
  /** Also apply GENERIC_TRANSFER_PATTERNS (default true). */
  useGenericPatterns?: boolean;
}

export interface ColumnMapping {
  dateColumn: string;
  /** Override for ambiguous numeric dates; default `auto` (US month-first). */
  dateFormat?: DateFormat;
  amount: SignStrategy;
  descriptionColumn: string;
  categoryColumn?: string;
  transfer?: TransferRules;
  /** Set false for files with no header row; columns are then "#1", "#2", ... Default: auto-detect. */
  hasHeader?: boolean;
}

/** A parsed transaction before dedupe ids are assigned. */
export type UnidentifiedTransaction = Omit<ParsedTransaction, "externalId">;

export interface Table {
  headers: string[];
  rows: CsvRecord[];
}

/** Bank-safe patterns applied to every mapping unless `useGenericPatterns` is false. */
export const GENERIC_TRANSFER_PATTERNS = [
  String.raw`^(?:online |mobile |internal |external |account |wire )?(?:transfer|xfer)\b`,
  String.raw`\b(?:transfer|xfer)\s+(?:to|from)\b`,
  String.raw`\bpayment\s*[-–]?\s*thank\s*you\b`,
];

// ------------------------------------------------------------------ columns

export function normalizeHeader(h: string): string {
  return h.toLowerCase().replace(/[^a-z0-9]/g, "");
}

/** Header names for display/raw: trimmed, blanks become "Column N", duplicates get " (2)". */
export function uniqueHeaders(headers: string[]): string[] {
  const seen = new Map<string, number>();
  return headers.map((h, i) => {
    const base = h.trim() || `Column ${i + 1}`;
    const n = (seen.get(base) ?? 0) + 1;
    seen.set(base, n);
    return n === 1 ? base : `${base} (${n})`;
  });
}

/** Index of the column `ref` points to, or -1. */
export function resolveColumn(headers: string[], ref: string): number {
  const positional = /^#(\d+)$/.exec(ref.trim());
  if (positional) {
    const i = Number(positional[1]) - 1;
    return i >= 0 && i < headers.length ? i : -1;
  }
  const target = normalizeHeader(ref);
  if (!target) return -1;
  return headers.findIndex((h) => normalizeHeader(h) === target);
}

/** Columns the mapping cannot work without (date, description, amount columns). */
export function requiredColumns(mapping: ColumnMapping): string[] {
  return [mapping.dateColumn, mapping.descriptionColumn, ...signStrategyColumns(mapping.amount)];
}

/** Required columns absent from `headers`. */
export function missingColumns(headers: string[], mapping: ColumnMapping): string[] {
  return requiredColumns(mapping).filter((c) => resolveColumn(headers, c) === -1);
}

// ------------------------------------------------------------------ apply

export interface ApplyOptions {
  /** Issuer category (case-insensitive) → app category. */
  categoryMap?: Record<string, CategoryKey>;
}

function compile(patterns: string[]): RegExp[] {
  const out: RegExp[] = [];
  for (const p of patterns) {
    try {
      out.push(new RegExp(p, "i"));
    } catch {
      // A bad user-supplied pattern must not break the import; it simply never matches.
    }
  }
  return out;
}

/**
 * Apply `mapping` to data rows. Never throws on bad rows: each failure becomes an
 * entry in `errors` (ragged rows, bad dates, bad amounts, unterminated quotes) and the
 * rest continue. Throws only if the mapping references columns that do not exist; check
 * `missingColumns` first for a friendlier error.
 */
export function applyMapping(
  table: Table,
  mapping: ColumnMapping,
  options: ApplyOptions = {},
): { transactions: UnidentifiedTransaction[]; errors: ImportRowError[] } {
  const { headers } = table;
  const missing = missingColumns(headers, mapping);
  if (missing.length) throw new Error(`Mapped columns not found: ${missing.join(", ")}`);

  const names = uniqueHeaders(headers);
  const idx = (ref: string) => resolveColumn(headers, ref);
  const categoryIdx = mapping.categoryColumn ? idx(mapping.categoryColumn) : -1;
  const transferTypeIdx = mapping.transfer?.typeColumn ? idx(mapping.transfer.typeColumn) : -1;
  const typeValues = new Set((mapping.transfer?.typeValues ?? []).map((v) => v.trim().toLowerCase()));
  const patterns = compile([
    ...(mapping.transfer?.useGenericPatterns === false ? [] : GENERIC_TRANSFER_PATTERNS),
    ...(mapping.transfer?.descriptionPatterns ?? []),
  ]);
  const categoryMap = new Map(
    Object.entries(options.categoryMap ?? {}).map(([k, v]) => [k.trim().toLowerCase(), v] as const),
  );

  const transactions: UnidentifiedTransaction[] = [];
  const errors: ImportRowError[] = [];

  for (const rec of table.rows) {
    let fields = rec.fields;
    const toRaw = (): Record<string, string> => {
      const raw: Record<string, string> = {};
      fields.forEach((v, i) => (raw[names[i] ?? `Column ${i + 1}`] = v));
      return raw;
    };
    const fail = (reason: string) => errors.push({ rowNumber: rec.line, reason, raw: toRaw() });

    if (rec.unterminatedQuote) {
      fail("Unterminated quoted field; the rest of the file was swallowed by this row");
      continue;
    }
    if (fields.length > headers.length && fields.slice(headers.length).every((f) => f === "")) {
      fields = fields.slice(0, headers.length); // trailing delimiter some banks add to data rows
    }
    if (fields.length !== headers.length) {
      fail(`Row has ${fields.length} fields, expected ${headers.length}`);
      continue;
    }

    const cell = (ref: string) => fields[idx(ref)] ?? "";
    const dateText = cell(mapping.dateColumn);
    const date = normalizeDate(dateText, mapping.dateFormat);
    if (!date) {
      fail(dateText ? `Invalid date "${dateText}"` : "Missing date");
      continue;
    }

    let amountCents: number;
    try {
      amountCents = resolveAmount(mapping.amount, cell);
    } catch (e) {
      fail(e instanceof Error ? e.message : String(e));
      continue;
    }

    const description = cell(mapping.descriptionColumn);
    const rawCategory = categoryIdx >= 0 && fields[categoryIdx] ? fields[categoryIdx] : undefined;
    const typeText = transferTypeIdx >= 0 ? fields[transferTypeIdx].toLowerCase() : "";
    const isTransfer =
      (typeText !== "" && typeValues.has(typeText)) || patterns.some((p) => p.test(description));
    const category = isTransfer || !rawCategory ? undefined : categoryMap.get(rawCategory.toLowerCase());

    transactions.push({
      date,
      amountCents,
      currency: "USD",
      merchant: cleanMerchant(description) || "Unknown",
      description,
      ...(category ? { category } : {}),
      ...(rawCategory ? { rawCategory } : {}),
      isTransfer,
      raw: toRaw(),
      rowNumber: rec.line,
    });
  }
  return { transactions, errors };
}

// ------------------------------------------------------------------ suggestions

const pick = (headers: string[], candidates: string[]): string | undefined => {
  for (const c of candidates) {
    const h = headers.find((x) => normalizeHeader(x) === c);
    if (h !== undefined) return h;
  }
  return undefined;
};

/**
 * Best-effort starting mapping for the manual UI when no preset matches. Pure heuristics on
 * header names; with `sampleRows` it also guesses the sign of a single amount column (mostly
 * negative values => spending is negative => invert). Returns null if no date, description,
 * and amount column can be found. The UI must let the user confirm the sign.
 */
export function suggestMapping(headers: string[], sampleRows: string[][] = []): ColumnMapping | null {
  const dateColumn =
    pick(headers, ["transactiondate", "transdate", "date", "postingdate", "posteddate", "postdate", "settleddate"]) ??
    headers.find((h) => normalizeHeader(h).includes("date"));
  const descriptionColumn = pick(headers, [
    "description",
    "transactiondescription",
    "merchant",
    "payee",
    "name",
    "memo",
    "details",
  ]);
  if (!dateColumn || !descriptionColumn) return null;

  const debit = pick(headers, ["debit", "withdrawal", "withdrawals", "moneyout", "paidout"]);
  const credit = pick(headers, ["credit", "deposit", "deposits", "moneyin", "paidin"]);
  const categoryColumn = pick(headers, ["category"]);
  const base = { dateColumn, descriptionColumn, ...(categoryColumn ? { categoryColumn } : {}) };

  if (debit && credit) return { ...base, amount: { kind: "debitCredit", debitColumn: debit, creditColumn: credit } };

  const amountColumn = pick(headers, ["amount", "transactionamount", "amt", "value"]);
  if (!amountColumn) return null;
  const col = resolveColumn(headers, amountColumn);
  let negatives = 0;
  let positives = 0;
  for (const row of sampleRows) {
    const t = (row[col] ?? "").trim();
    if (/^[-(]|-$/.test(t.replace(/^\$/, ""))) negatives++;
    else if (t !== "") positives++;
  }
  return { ...base, amount: { kind: "single", column: amountColumn, invert: negatives > positives } };
}
