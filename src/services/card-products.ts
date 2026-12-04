/**
 * Saving approved card-product drafts (from an AI lookup or manual entry).
 * One `recordChanges` batch per save, so the whole product + its rules can be undone from History.
 * Rows written here have source "ai" or "manual", which catalog sync never overwrites.
 */
import { and, eq, inArray } from "drizzle-orm";
import type { DB } from "@/db/client";
import { recordChanges } from "@/db/history";
import { cardProducts, rewardRules } from "@/db/schema";
import { cardDraftSchema, formatIssues } from "@/ai/draft-schema";

export class CardProductError extends Error {
  constructor(
    message: string,
    readonly issues: string[] = [],
  ) {
    super(message);
    this.name = "CardProductError";
  }
}

export interface SavedProduct {
  productId: number;
  batchId: number;
  created: boolean;
  rulesWritten: number;
}

export async function findProductBySlug(db: DB, slug: string): Promise<{ id: number; name: string; source: "catalog" | "ai" | "manual" } | null> {
  const [row] = await db.select({ id: cardProducts.id, name: cardProducts.name, source: cardProducts.source }).from(cardProducts).where(eq(cardProducts.slug, slug));
  return row ?? null;
}

/**
 * Insert the draft as a card product with its rules, or, if a product with the same slug exists, replace its
 * fields and its fixed/top_category rules (rotating-quarter rules are kept). Throws CardProductError when the
 * draft is invalid.
 */
export async function saveDraftAsProduct(db: DB, draft: unknown, opts: { source?: "ai" | "manual" } = {}): Promise<SavedProduct> {
  const source = opts.source ?? "ai";
  const parsed = cardDraftSchema.safeParse(draft);
  if (!parsed.success) throw new CardProductError("The card draft is invalid.", formatIssues(parsed.error));
  const c = parsed.data;

  const values = {
    slug: c.slug,
    issuer: c.issuer,
    name: c.name,
    network: c.network,
    annualFeeCents: c.annualFeeCents,
    annualFeeNotes: c.annualFeeNotes ?? null,
    rewardCurrency: c.rewardCurrency,
    centsPerPoint: c.centsPerPoint,
    baseRate: c.baseRate,
    rotating: c.rotating ?? null,
    introOffers: c.introOffers?.length ? c.introOffers : null,
    openToNewApplicants: c.openToNewApplicants,
    source,
    verifiedAt: c.verifiedAt,
    confidence: c.confidence,
    sourceUrl: c.sourceUrl || null,
    notes: c.notes ?? null,
  };
  const how = source === "ai" ? "AI lookup" : "manual entry";

  const before = await findProductBySlug(db, c.slug);
  const label = `${before ? "Updated" : "Added"} card product: ${c.name} (${how})`;

  const { result, batchId } = await recordChanges(db, label, async (rec) => {
    const [existing] = await rec.db.select().from(cardProducts).where(eq(cardProducts.slug, c.slug));
    let productId: number;
    if (existing) {
      productId = existing.id;
      await rec.update(cardProducts, productId, values);
      const old = await rec.db
        .select({ id: rewardRules.id })
        .from(rewardRules)
        .where(and(eq(rewardRules.cardProductId, productId), inArray(rewardRules.kind, ["fixed", "top_category"])));
      for (const r of old) await rec.delete(rewardRules, r.id);
    } else {
      productId = (await rec.insert(cardProducts, values)).id;
    }
    for (const r of c.rules) {
      await rec.insert(rewardRules, {
        cardProductId: productId,
        kind: r.kind,
        category: r.category,
        eligibleCategories: r.kind === "top_category" ? r.eligibleCategories : null,
        rate: r.rate,
        capCents: r.capCents ?? null,
        capPeriod: r.capPeriod ?? null,
        capGroup: r.capGroup ?? null,
        notes: r.notes ?? null,
        source,
        verifiedAt: c.verifiedAt,
      });
    }
    return { productId, created: !existing };
  });
  return { productId: result.productId, batchId, created: result.created, rulesWritten: c.rules.length };
}
