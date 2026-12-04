/**
 * Dependency-free RFC 4180 CSV reader, tolerant of real-world bank exports:
 * UTF-8 BOM, CRLF/LF/CR, quoted fields with embedded newlines and `""`, blank lines,
 * comma/semicolon/tab delimiters, preamble lines before the header.
 */
import { normalizeDate, parseAmount } from "./normalize";

export interface CsvRecord {
  /** Trimmed field values. */
  fields: string[];
  /** 1-based line where the record starts. */
  line: number;
  /** True if EOF was hit inside a quoted field (the record holds the swallowed remainder). */
  unterminatedQuote?: boolean;
}

export const DELIMITERS = [",", ";", "\t"] as const;

/** Parse text into records using `delimiter`. Blank records are dropped. */
export function parseRecords(text: string, delimiter: string, maxRecords = Infinity): CsvRecord[] {
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
  const records: CsvRecord[] = [];
  const n = text.length;

  let fields: string[] = [];
  let field = "";
  let inQuotes = false;
  let line = 1;
  let recordLine = 1;
  let touched = false; // anything consumed for the current record

  const endField = () => {
    fields.push(field.trim());
    field = "";
  };
  const endRecord = (unterminated = false) => {
    endField();
    if (unterminated || fields.some((f) => f !== "")) {
      records.push({ fields, line: recordLine, ...(unterminated ? { unterminatedQuote: true } : {}) });
    }
    fields = [];
    touched = false;
  };

  for (let i = 0; i < n && records.length < maxRecords; i++) {
    const c = text[i];
    if (!touched) {
      recordLine = line;
      touched = true;
    }
    if (inQuotes) {
      if (c === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else if (c === "\r") {
        if (text[i + 1] === "\n") i++;
        line++;
        field += "\n";
      } else {
        if (c === "\n") line++;
        field += c;
      }
      continue;
    }
    if (c === '"' && field.trim() === "") {
      field = "";
      inQuotes = true;
    } else if (c === delimiter) {
      endField();
    } else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      line++;
      endRecord();
    } else {
      field += c;
    }
  }
  if (records.length < maxRecords && (touched || fields.length > 0)) endRecord(inQuotes);
  return records;
}

/** Pick the delimiter that yields the most rows of one consistent (>=2) width. Ties favour `,`, `;`, tab. */
export function detectDelimiter(text: string): string {
  let best: string = ",";
  let bestScore = 0;
  for (const d of DELIMITERS) {
    const recs = parseRecords(text, d, 100);
    const counts = new Map<number, number>();
    for (const r of recs) counts.set(r.fields.length, (counts.get(r.fields.length) ?? 0) + 1);
    let score = 0;
    for (const [width, rows] of counts) if (width >= 2 && rows > score) score = rows;
    if (score > bestScore) {
      best = d;
      bestScore = score;
    }
  }
  return best;
}

/** Convenience: auto-detect the delimiter and parse. */
export function parseCsv(text: string, delimiter?: string): { delimiter: string; records: CsvRecord[] } {
  const d = delimiter ?? detectDelimiter(text);
  return { delimiter: d, records: parseRecords(text, d) };
}

function modalWidth(records: CsvRecord[]): number {
  const counts = new Map<number, number>();
  for (const r of records) if (r.fields.length >= 2) counts.set(r.fields.length, (counts.get(r.fields.length) ?? 0) + 1);
  let best = 1;
  let bestRows = 0;
  for (const [width, rows] of counts) {
    if (rows > bestRows || (rows === bestRows && width > best)) {
      best = width;
      bestRows = rows;
    }
  }
  return best;
}

function isNumeric(s: string): boolean {
  try {
    return parseAmount(s) !== null;
  } catch {
    return false;
  }
}

function nonEmpty(r: CsvRecord): string[] {
  return r.fields.filter((f) => f !== "");
}

/** A header row has labels only: >=2 non-empty cells, none a date or a number. */
function isHeaderLike(r: CsvRecord): boolean {
  const cells = nonEmpty(r);
  return cells.length >= 2 && cells.every((c) => normalizeDate(c) === null && !isNumeric(c));
}

function isDataLike(r: CsvRecord): boolean {
  const cells = nonEmpty(r);
  return cells.length >= 2 && cells.some((c) => normalizeDate(c) !== null);
}

export interface HeaderLocation {
  /** Index into `records` of the header row, or null when the file has no header. */
  headerIndex: number | null;
  /** Index of the first data record (after preamble and header). */
  dataStart: number;
  /** Width of the main table. */
  width: number;
}

/**
 * Locate the header among preamble lines. Heuristic: the table width is the most common
 * field count; the header is the last label-only row of about that width before the first
 * row that looks like data (has a date). If the first record is already data, there is no header.
 */
export function findHeaderRow(records: CsvRecord[]): HeaderLocation {
  const width = modalWidth(records);
  const near = (r: CsvRecord) => Math.abs(r.fields.length - width) <= 1;
  const firstData = records.findIndex((r) => near(r) && isDataLike(r));

  if (firstData === 0) return { headerIndex: null, dataStart: 0, width };
  if (firstData > 0) {
    for (let i = firstData - 1; i >= 0; i--) {
      if (near(records[i]) && isHeaderLike(records[i])) return { headerIndex: i, dataStart: i + 1, width };
    }
    return { headerIndex: null, dataStart: firstData, width };
  }
  // No row looks like data: take the first header-like row of the table width.
  const i = records.findIndex((r) => near(r) && isHeaderLike(r));
  if (i >= 0) return { headerIndex: i, dataStart: i + 1, width };
  return { headerIndex: 0, dataStart: 1, width };
}
