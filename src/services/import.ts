/**
 * CSV import service: preview (read-only) and commit (one undoable change batch).
 *
 * The CSV text is parsed in memory and never written to disk. Rows are de-duplicated against the
 * database by (source = "csv", externalId); the externalId is a content hash that includes the
 * account key (`acct:<accountId>`), so re-importing the same file into the same account is a no-op.
 */
import { and, eq, inArray } from "drizzle-orm";
import type { CategoryKey } from "@/core/categories";
import type { DB } from "@/db/client";
import { recordChanges } from "@/db/history";
import { guessMerchantCategory, merchantKey } from "@/core/merchant-categories";
import { NOT_SPENDING } from "@/core/spending-analysis";
import { loadMerchantRules } from "./spending-analysis";
import { accounts, changeBatches, transactions } from "@/db/schema";
import {
  PRESETS,
  importCsv,
  inspectCsv,
  type ColumnMapping,
  type CsvInspection,
  type ImportResult,
  type ImportRowError,
  type ParsedTransaction,
} from "@/importers";

export const MAX_IMPORT_BYTES = 5 * 1024 * 1024;
export const MAX_IMPORT_ROWS = 10_000;
export const PREVIEW_ROWS = 50;
export const PREVIEW_ERRORS = 25;

export type ImportServiceErrorCode = "FILE_TOO_LARGE" | "TOO_MANY_ROWS" | "ACCOUNT_NOT_FOUND" | "UNSUPPORTED_CURRENCY";

/** Problems with the request itself (as opposed to `ImportConfigError`, which is about the CSV's shape). */
export class ImportServiceError extends Error {
  constructor(
    readonly code: ImportServiceErrorCode,
    message: string,
  ) {
    super(message);
    this.name = "ImportServiceError";
  }
}

export interface ImportOptions {
  accountId: number;
  /** Original file name, used in the history label. */
  fileName?: string;
  /** Force a preset instead of auto-detecting. */
  presetId?: string;
  /** Manual mapping. Takes precedence over `presetId`. */
  mapping?: ColumnMapping;
}

export interface PreviewRow {
  date: string;
  merchant: string;
  description: string;
  amountCents: number;
  category: CategoryKey;
  rawCategory: string | null;
  isTransfer: boolean;
  duplicate: boolean;
  rowNumber: number;
}

export interface ImportPreview {
  account: { id: number; name: string };
  preset: string | null;
  /** First rows of the parsed file (`PREVIEW_ROWS`), in file order. */
  rows: PreviewRow[];
  counts: {
    /** Data rows in the file. */
    total: number;
    /** Rows that would be inserted. */
    new: number;
    /** Rows already in the database (skipped). */
    duplicates: number;
    transfers: number;
    /** Rows the parser could not read. */
    errors: number;
  };
  errors: ImportRowError[];
}

export interface ImportOutcome {
  batchId: number | null;
  inserted: number;
  duplicatesSkipped: number;
  errors: number;
  label: string;
}

// ---------------------------------------------------------------- guards & lookups

function guardText(text: string) {
  // UTF-8 length without allocating a buffer; most files are ASCII so this is cheap and exact enough.
  if (Buffer.byteLength(text, "utf8") > MAX_IMPORT_BYTES) {
    throw new ImportServiceError("FILE_TOO_LARGE", `That file is larger than ${MAX_IMPORT_BYTES / 1024 / 1024} MB. Split it into smaller date ranges.`);
  }
}

async function loadAccount(db: DB, accountId: number) {
  const [account] = Number.isInteger(accountId) ? await db.select().from(accounts).where(eq(accounts.id, accountId)) : [];
  if (!account) throw new ImportServiceError("ACCOUNT_NOT_FOUND", "That account does not exist.");
  if (account.currency !== "USD") {
    throw new ImportServiceError("UNSUPPORTED_CURRENCY", `Importing into ${account.currency} accounts is not supported yet.`);
  }
  return account;
}

function parse(text: string, accountId: number, opts: ImportOptions): ImportResult {
  const result = importCsv(text, {
    accountKey: `acct:${accountId}`,
    ...(opts.mapping ? { mapping: opts.mapping } : opts.presetId ? { presetId: opts.presetId } : {}),
  });
  if (result.stats.total > MAX_IMPORT_ROWS) {
    throw new ImportServiceError("TOO_MANY_ROWS", `That file has ${result.stats.total.toLocaleString("en-US")} rows; the limit is ${MAX_IMPORT_ROWS.toLocaleString("en-US")}. Split it into smaller date ranges.`);
  }
  return result;
}

const CHUNK = 500;

async function existingIds(db: Pick<DB, "select">, ids: string[]): Promise<Set<string>> {
  const found = new Set<string>();
  for (let i = 0; i < ids.length; i += CHUNK) {
    const rows = await db
      .select({ externalId: transactions.externalId })
      .from(transactions)
      .where(and(eq(transactions.source, "csv"), inArray(transactions.externalId, ids.slice(i, i + CHUNK))));
    for (const r of rows) if (r.externalId) found.add(r.externalId);
  }
  return found;
}

// ---------------------------------------------------------------- UI helpers

/** Presets the UI can offer as an override. */
export const importPresetOptions = () => PRESETS.map((p) => ({ id: p.id, label: p.label, institution: p.institution }));

/** Inspect a file: headers, sample rows, detected preset and a suggested manual mapping. */
export function inspectImport(text: string): CsvInspection {
  guardText(text);
  return inspectCsv(text);
}

// ---------------------------------------------------------------- categories

/**
 * A row's category: your rule for that merchant, else the file's own category, else a guess from the
 * description (checking-account files have no category column). Transfers keep "other".
 */
export function categorizer(rules: Record<string, string>) {
  return (t: ParsedTransaction): CategoryKey => {
    if (t.isTransfer) return t.category ?? "other";
    const rule = rules[merchantKey(t.merchant || t.description)];
    if (rule && rule !== NOT_SPENDING) return rule as CategoryKey;
    if (t.category && t.category !== "other") return t.category;
    return guessMerchantCategory(`${t.merchant} ${t.description}`);
  };
}

// ---------------------------------------------------------------- preview

export async function previewImport(db: DB, text: string, opts: ImportOptions): Promise<ImportPreview> {
  guardText(text);
  const account = await loadAccount(db, opts.accountId);
  const result = parse(text, account.id, opts);
  const dupes = await existingIds(db, result.transactions.map((t) => t.externalId));
  const categoryOf = categorizer(await loadMerchantRules(db));

  const toRow = (t: ParsedTransaction): PreviewRow => ({
    date: t.date,
    merchant: t.merchant,
    description: t.description,
    amountCents: t.amountCents,
    category: categoryOf(t),
    rawCategory: t.rawCategory ?? null,
    isTransfer: t.isTransfer,
    duplicate: dupes.has(t.externalId),
    rowNumber: t.rowNumber,
  });

  const duplicates = result.transactions.filter((t) => dupes.has(t.externalId)).length;
  return {
    account: { id: account.id, name: account.name },
    preset: result.preset ?? null,
    rows: result.transactions.slice(0, PREVIEW_ROWS).map(toRow),
    counts: {
      total: result.stats.total,
      new: result.transactions.length - duplicates,
      duplicates,
      transfers: result.transactions.filter((t) => t.isTransfer).length,
      errors: result.errors.length,
    },
    errors: result.errors.slice(0, PREVIEW_ERRORS),
  };
}

// ---------------------------------------------------------------- commit

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const cleanName = (name?: string) => (name ?? "").replace(/[\r\n\t]+/g, " ").trim().slice(0, 120) || "pasted CSV";

export async function commitImport(db: DB, text: string, opts: ImportOptions): Promise<ImportOutcome> {
  guardText(text);
  const account = await loadAccount(db, opts.accountId);
  const result = parse(text, account.id, opts);
  const source = cleanName(opts.fileName);
  const categoryOf = categorizer(await loadMerchantRules(db));

  let duplicatesSkipped = 0;
  const label = (n: number) => `Imported ${plural(n, "transaction")} from ${source}`;
  const { result: inserted, batchId } = await recordChanges(db, label(0), async (rec) => {
    // Check inside the transaction so nothing can slip in between the check and the inserts.
    const dupes = await existingIds(rec.db, result.transactions.map((t) => t.externalId));
    let n = 0;
    for (const t of result.transactions) {
      if (dupes.has(t.externalId)) {
        duplicatesSkipped++;
        continue;
      }
      await rec.insert(transactions, {
        date: t.date,
        amountCents: t.amountCents,
        currency: "USD",
        amountUsdCents: t.amountCents,
        fxRate: null,
        merchant: t.merchant,
        description: t.description,
        category: categoryOf(t),
        rawCategory: t.rawCategory ?? null,
        isTransfer: t.isTransfer,
        accountId: account.id,
        source: "csv",
        externalId: t.externalId,
      });
      n++;
    }
    // The count is only known now; set the final label in the same transaction.
    if (n > 0) await rec.db.update(changeBatches).set({ label: label(n) }).where(eq(changeBatches.id, rec.batchId));
    return n;
  });

  return { batchId: batchId || null, inserted, duplicatesSkipped, errors: result.errors.length, label: label(inserted) };
}
