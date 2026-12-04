/**
 * AI drafts for upcoming rotating quarters. When the next quarter is close (or the current one is
 * missing), the cards page asks for a lookup; the result waits in app_settings for approval.
 * Lookups are throttled to one per product-quarter per day.
 */
import { eq, like } from "drizzle-orm";
import type { DB } from "@/db/client";
import { appSettings, cardProducts } from "@/db/schema";
import { lookupRotatingQuarter, type QuarterDraft } from "@/ai/rotating-lookup";
import { CardLookupError } from "@/ai/card-lookup";
import { addRotatingQuarter } from "./rewards";

const PREFIX = "rotating-draft:";
const RETRY_AFTER_MS = 24 * 60 * 60 * 1000;
/** Look up the next quarter this many days before it starts. */
export const LOOKAHEAD_DAYS = 30;

export type DraftRecord =
  | { status: "found"; fetchedAt: string; draft: QuarterDraft }
  | { status: "not_announced" | "error"; fetchedAt: string; message?: string };

export const draftKey = (productId: number, year: number, quarter: number) => `${PREFIX}${productId}:${year}q${quarter}`;

export function lookupConfigured(): boolean {
  return !!process.env.ANTHROPIC_API_KEY?.trim();
}

export async function loadDrafts(db: DB): Promise<Map<string, DraftRecord>> {
  const rows = await db.select().from(appSettings).where(like(appSettings.key, `${PREFIX}%`));
  return new Map(rows.map((r) => [r.key, JSON.parse(r.value) as DraftRecord]));
}

async function save(db: DB, key: string, rec: DraftRecord) {
  const value = JSON.stringify(rec);
  await db.insert(appSettings).values({ key, value }).onConflictDoUpdate({ target: appSettings.key, set: { value } });
}

export async function fetchQuarterDraft(
  db: DB,
  productId: number,
  year: number,
  quarter: number,
  opts: { force?: boolean; now?: Date } = {},
): Promise<DraftRecord> {
  const now = opts.now ?? new Date();
  const key = draftKey(productId, year, quarter);
  const [prev] = await db.select().from(appSettings).where(eq(appSettings.key, key));
  if (prev && !opts.force) {
    const rec = JSON.parse(prev.value) as DraftRecord;
    if (rec.status === "found" || now.getTime() - Date.parse(rec.fetchedAt) < RETRY_AFTER_MS) return rec;
  }
  const [product] = await db.select().from(cardProducts).where(eq(cardProducts.id, productId));
  if (!product?.rotating) throw new Error("This card has no rotating-category program.");

  let rec: DraftRecord;
  try {
    const draft = await lookupRotatingQuarter({ productName: `${product.issuer} ${product.name}`, year, quarter });
    rec = draft.categories.length
      ? { status: "found", fetchedAt: now.toISOString(), draft }
      : { status: "not_announced", fetchedAt: now.toISOString() };
  } catch (err) {
    rec = { status: "error", fetchedAt: now.toISOString(), message: err instanceof CardLookupError ? err.message : "Lookup failed." };
  }
  await save(db, key, rec);
  return rec;
}

/** Apply an approved draft (optionally with the user's category edits) as an AI-sourced quarter. */
export async function approveQuarterDraft(db: DB, productId: number, year: number, quarter: number, categories?: string[]) {
  const key = draftKey(productId, year, quarter);
  const [row] = await db.select().from(appSettings).where(eq(appSettings.key, key));
  const rec = row && (JSON.parse(row.value) as DraftRecord);
  if (!rec || rec.status !== "found") throw new Error("No draft to approve.");
  const d = rec.draft;
  const res = await addRotatingQuarter(db, {
    cardProductId: productId,
    year,
    quarter,
    categories: categories?.length ? categories : d.categories,
    activationOpensOn: d.activationOpensOn,
    activateBy: d.activateBy,
    activationRetroactive: d.activationRetroactive,
    notes: [d.categoryLabels.join(", "), d.notes, d.sourceUrl && `Source: ${d.sourceUrl}`].filter(Boolean).join(" · ").slice(0, 500),
    source: "ai",
  });
  await db.delete(appSettings).where(eq(appSettings.key, key));
  return res;
}

export async function dismissQuarterDraft(db: DB, productId: number, year: number, quarter: number) {
  await db.delete(appSettings).where(eq(appSettings.key, draftKey(productId, year, quarter)));
}
