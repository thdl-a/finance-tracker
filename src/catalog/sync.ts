/**
 * Copy the bundled card catalog into a profile's database. Idempotent; safe to run on every startup.
 * Only rows still owned by the catalog (`source = "catalog"`) are updated, so products the user
 * edited or approved from an AI lookup are left alone. Rotating quarters are never touched here.
 */
import { and, eq, inArray } from "drizzle-orm";
import type { DB } from "@/db/client";
import { cardProducts, rewardRules } from "@/db/schema";
import catalogJson from "../../data/catalog/cards.json";
import { loadCatalog, type CatalogCard } from "./schema";

export const catalog = loadCatalog(catalogJson);

function productValues(c: CatalogCard) {
  return {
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
    introOffers: c.introOffers ?? null,
    openToNewApplicants: c.openToNewApplicants,
    source: "catalog" as const,
    verifiedAt: c.verifiedAt,
    confidence: c.confidence,
    sourceUrl: c.sourceUrl,
    notes: c.notes ?? null,
  };
}

export async function syncCatalog(db: DB): Promise<{ inserted: number; updated: number }> {
  let inserted = 0;
  let updated = 0;
  await db.transaction(async (tx) => {
    for (const card of catalog.cards) {
      const [existing] = await tx.select().from(cardProducts).where(eq(cardProducts.slug, card.slug));
      let productId: number;
      if (!existing) {
        [{ id: productId }] = await tx.insert(cardProducts).values(productValues(card)).returning({ id: cardProducts.id });
        inserted++;
      } else if (existing.source === "catalog") {
        productId = existing.id;
        await tx.update(cardProducts).set(productValues(card)).where(eq(cardProducts.id, productId));
        updated++;
      } else {
        continue; // user-owned now
      }
      // Replace catalog-defined (non-rotating) rules.
      await tx
        .delete(rewardRules)
        .where(and(eq(rewardRules.cardProductId, productId), inArray(rewardRules.kind, ["fixed", "top_category"])));
      if (card.rules.length) {
        await tx.insert(rewardRules).values(
          card.rules.map((r) => ({
            cardProductId: productId,
            kind: r.kind,
            category: r.category,
            eligibleCategories: r.kind === "top_category" ? r.eligibleCategories : null,
            rate: r.rate,
            capCents: r.capCents ?? null,
            capPeriod: r.capPeriod ?? null,
            capGroup: r.capGroup ?? null,
            notes: r.notes ?? null,
            source: "catalog" as const,
            verifiedAt: card.verifiedAt,
          })),
        );
      }
    }
  });
  return { inserted, updated };
}
