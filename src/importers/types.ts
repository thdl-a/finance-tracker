import type { CategoryKey } from "@/core/categories";

/**
 * A normalized transaction produced by any importer (CSV today, Plaid later).
 * Sign convention (matches the `transactions` table): POSITIVE = money out
 * (purchase/expense/payment out), NEGATIVE = money in (refund, deposit, payment credit).
 */
export interface ParsedTransaction {
  /** ISO `YYYY-MM-DD`. */
  date: string;
  /** Integer cents, signed per the convention above. */
  amountCents: number;
  currency: "USD";
  /** Cleaned display merchant (whitespace collapsed, store numbers/locations stripped). */
  merchant: string;
  /** Description exactly as exported (trimmed). Used for dedupe hashing. */
  description: string;
  /** Mapped app category. Undefined for transfers and for unmapped issuer categories. */
  category?: CategoryKey;
  /** The issuer's own category string, untouched. */
  rawCategory?: string;
  /** True for card payments / account transfers: not spending, not income. */
  isTransfer: boolean;
  /** Stable id for de-duplication (see dedupe.ts). */
  externalId: string;
  /** Every source column, keyed by header name (trimmed). */
  raw: Record<string, string>;
  /** 1-based line in the source file where this record starts. */
  rowNumber: number;
}

export interface ImportRowError {
  rowNumber: number;
  reason: string;
  raw: Record<string, string>;
}

export interface ImportStats {
  /** Non-blank data records seen (excludes preamble and header). */
  total: number;
  /** Transactions returned. */
  imported: number;
  /** Rows reported in `errors`. */
  skipped: number;
  /**
   * Rows identical (same date, amount, description) to an earlier row in the same file.
   * They are NOT dropped: each gets a distinct externalId via its occurrence index.
   */
  duplicatesInFile: number;
}

export interface ImportResult {
  transactions: ParsedTransaction[];
  errors: ImportRowError[];
  /** Preset id when one was used (auto-detected or requested). Undefined for manual mappings. */
  preset?: string;
  stats: ImportStats;
}

/** Common surface for every importer. The CSV importer and a future Plaid importer both fit it. */
export interface Importer {
  id: string;
  label: string;
  source: "csv" | "plaid" | "simplefin";
}

/**
 * Thrown for configuration-level problems (no usable header, unknown preset, mapped
 * columns missing, nothing detected). Row-level problems never throw; they land in `errors`.
 */
export class ImportConfigError extends Error {
  constructor(
    public readonly code:
      | "EMPTY"
      | "UNKNOWN_PRESET"
      | "NO_PRESET"
      | "NO_HEADER"
      | "MISSING_COLUMNS"
      | "INVALID_MAPPING",
    message: string,
    public readonly details: { headers?: string[]; missing?: string[] } = {},
  ) {
    super(message);
    this.name = "ImportConfigError";
  }
}
