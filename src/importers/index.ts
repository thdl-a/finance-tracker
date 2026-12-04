/**
 * CSV importer entry point. Pure parsing/normalization: no database access.
 *
 *   importCsv(text, { accountKey })                 auto-detect a preset from the header
 *   importCsv(text, { accountKey, presetId })       force a preset
 *   importCsv(text, { accountKey, mapping })        manual column mapping (always works)
 *
 * UI flow: call `inspectCsv` first; if `detection.preset` is set, offer it, otherwise show the
 * mapping form prefilled from `suggestedMapping`, then call `importCsv` with `mapping`.
 */
import type { CategoryKey } from "@/core/categories";
import { detectDelimiter, findHeaderRow, parseRecords, type CsvRecord } from "./csv";
import { assignExternalIds } from "./dedupe";
import { detectPreset, detectPresetInRecords, type Detection } from "./detect";
import {
  applyMapping,
  missingColumns,
  suggestMapping,
  uniqueHeaders,
  type ColumnMapping,
  type Table,
} from "./mapping";
import { getPreset, type CsvPreset } from "./presets";
import { ImportConfigError, type Importer, type ImportResult } from "./types";

export * from "./types";
export type { ColumnMapping, TransferRules, DateFormat, SignStrategy } from "./mapping";
export { applyMapping, suggestMapping, resolveColumn, missingColumns } from "./mapping";
export { PRESETS, getPreset, type CsvPreset } from "./presets";
export { detectPreset, DETECTION_THRESHOLD, type Detection } from "./detect";
export { parseCsv } from "./csv";
export { normalizeDate, parseAmount, cleanMerchant } from "./normalize";

export const csvImporter: Importer = { id: "csv", label: "CSV file", source: "csv" };

export interface ImportCsvOptions {
  /** Stable identifier for the account the file belongs to (feeds externalId hashing). */
  accountKey: string;
  /** Force a preset by id instead of auto-detecting. */
  presetId?: string;
  /** Manual mapping. Takes precedence over `presetId` and auto-detection. */
  mapping?: ColumnMapping;
  /** Issuer category → app category for manual mappings (a forced preset's own map is the default). */
  categoryMap?: Record<string, CategoryKey>;
  /** Override delimiter auto-detection. */
  delimiter?: string;
}

function toTable(records: CsvRecord[], headerIndex: number | null, dataStart: number, width: number): Table {
  if (headerIndex === null) {
    return { headers: Array.from({ length: width }, (_, i) => `Column ${i + 1}`), rows: records.slice(dataStart) };
  }
  return { headers: records[headerIndex].fields, rows: records.slice(headerIndex + 1) };
}

/** Find the header row that satisfies `mapping` (scan, to survive preamble), else fall back to the generic guess. */
function locateForMapping(records: CsvRecord[], mapping: ColumnMapping): Table {
  const generic = findHeaderRow(records);
  if (mapping.hasHeader === false) {
    const rows = records.slice(generic.headerIndex === null ? generic.dataStart : 0);
    return { headers: Array.from({ length: generic.width }, (_, i) => `Column ${i + 1}`), rows };
  }
  for (let i = 0; i < Math.min(records.length, 50); i++) {
    if (missingColumns(records[i].fields, mapping).length === 0) {
      return toTable(records, i, i + 1, records[i].fields.length);
    }
  }
  return toTable(records, generic.headerIndex, generic.dataStart, generic.width);
}

/** What the UI needs to render the preset-confirmation / manual-mapping step. */
export interface CsvInspection {
  delimiter: string;
  /** Header names as found, or "Column N" placeholders if the file has no header row. */
  headers: string[];
  hasHeader: boolean;
  /** 1-based line of the header row (or first data row when headerless). */
  headerLine: number;
  /** First data rows (trimmed cells), for previews and sign guessing. */
  sampleRows: string[][];
  rowCount: number;
  detection: Detection;
  /** Starting point for manual mapping; null when no date/description/amount columns could be guessed. */
  suggestedMapping: ColumnMapping | null;
}

export function inspectCsv(text: string, options: { delimiter?: string; sampleSize?: number } = {}): CsvInspection {
  const delimiter = options.delimiter ?? detectDelimiter(text);
  const records = parseRecords(text, delimiter);
  if (records.length === 0) throw new ImportConfigError("EMPTY", "The file has no data");

  const presetHit = detectPresetInRecords(records);
  const generic = findHeaderRow(records);
  const headerIndex = presetHit ? presetHit.headerIndex : generic.headerIndex;
  const dataStart = presetHit ? presetHit.headerIndex + 1 : generic.dataStart;
  const table = toTable(records, headerIndex, dataStart, generic.width);
  const sampleRows = table.rows.slice(0, options.sampleSize ?? 5).map((r) => r.fields);

  return {
    delimiter,
    headers: table.headers,
    hasHeader: headerIndex !== null,
    headerLine: headerIndex !== null ? records[headerIndex].line : (records[dataStart]?.line ?? 1),
    sampleRows,
    rowCount: table.rows.length,
    detection: presetHit?.detection ?? detectPreset(table.headers),
    suggestedMapping: suggestMapping(table.headers, table.rows.slice(0, 50).map((r) => r.fields)),
  };
}

export function importCsv(text: string, options: ImportCsvOptions): ImportResult {
  const { accountKey } = options;
  const records = parseRecords(text, options.delimiter ?? detectDelimiter(text));
  if (records.length === 0) throw new ImportConfigError("EMPTY", "The file has no data");

  let preset: CsvPreset | undefined;
  let mapping: ColumnMapping;
  let categoryMap = options.categoryMap;
  let table: Table;

  if (options.mapping) {
    mapping = options.mapping;
    table = locateForMapping(records, mapping);
  } else if (options.presetId) {
    preset = getPreset(options.presetId);
    if (!preset) throw new ImportConfigError("UNKNOWN_PRESET", `Unknown preset "${options.presetId}"`);
    mapping = preset.mapping;
    categoryMap ??= preset.categoryMap;
    table = locateForMapping(records, mapping);
  } else {
    const hit = detectPresetInRecords(records);
    if (!hit?.detection.preset) {
      const generic = findHeaderRow(records);
      const headers = toTable(records, generic.headerIndex, generic.dataStart, generic.width).headers;
      throw new ImportConfigError(
        "NO_PRESET",
        "No known bank format matched this file's columns; map the columns manually",
        { headers },
      );
    }
    preset = hit.detection.preset;
    mapping = preset.mapping;
    categoryMap ??= preset.categoryMap;
    table = toTable(records, hit.headerIndex, hit.headerIndex + 1, 0);
  }

  const missing = missingColumns(table.headers, mapping);
  if (missing.length) {
    throw new ImportConfigError(
      "MISSING_COLUMNS",
      `Columns not found in the file: ${missing.join(", ")}`,
      { headers: uniqueHeaders(table.headers), missing },
    );
  }

  const { transactions: parsed, errors } = applyMapping(table, mapping, { categoryMap });
  const { ids, duplicates } = assignExternalIds(parsed, accountKey);
  const transactions = parsed.map((t, i) => ({ ...t, externalId: ids[i] }));

  return {
    transactions,
    errors,
    ...(preset ? { preset: preset.id } : {}),
    stats: {
      total: table.rows.length,
      imported: transactions.length,
      skipped: errors.length,
      duplicatesInFile: duplicates,
    },
  };
}
