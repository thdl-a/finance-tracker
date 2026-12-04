import { createHash } from "node:crypto";

/** Lowercase, collapse whitespace. Deliberately NOT the cleaned merchant, so cleanup tweaks never change ids. */
export function normalizeDescription(description: string): string {
  return description.toLowerCase().replace(/\s+/g, " ").trim();
}

export function externalIdFor(parts: {
  accountKey: string;
  date: string;
  amountCents: number;
  description: string;
  occurrenceIndex: number;
}): string {
  const input = [
    parts.accountKey,
    parts.date,
    parts.amountCents,
    normalizeDescription(parts.description),
    parts.occurrenceIndex,
  ].join("|");
  return createHash("sha256").update(input).digest("hex");
}

/**
 * Assign stable ids to rows in file order. Genuinely identical rows (same date, amount,
 * description: e.g. two $5 coffees the same day) get occurrence indexes 0, 1, 2... so each
 * has a distinct id, while re-importing the same file, or an overlapping export containing
 * the same rows, reproduces the same ids. `duplicates` counts rows with occurrenceIndex > 0.
 */
export function assignExternalIds(
  rows: { date: string; amountCents: number; description: string }[],
  accountKey: string,
): { ids: string[]; duplicates: number } {
  const seen = new Map<string, number>();
  let duplicates = 0;
  const ids = rows.map((r) => {
    const key = `${r.date}|${r.amountCents}|${normalizeDescription(r.description)}`;
    const occurrenceIndex = seen.get(key) ?? 0;
    seen.set(key, occurrenceIndex + 1);
    if (occurrenceIndex > 0) duplicates++;
    return externalIdFor({ accountKey, ...r, occurrenceIndex });
  });
  return { ids, duplicates };
}
