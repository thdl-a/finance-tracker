/**
 * Rotating-category quarters (Discover it, Freedom Flex, Citi Dividend…): turning a quarter's
 * categories into reward rules, syncing the bundled calendar, and keeping per-card activation
 * reminders in step.
 */
import { and, eq } from "drizzle-orm";
import type { DB } from "@/db/client";
import { cardProducts, cardPromotions, creditCards, rewardRules } from "@/db/schema";
import { quarterOf } from "@/core/dates";
import calendarJson from "../../data/catalog/rotating-calendar.json";
import { loadRotatingCalendar, type CalendarQuarter } from "./schema";

export const rotatingCalendar = loadRotatingCalendar(calendarJson);

type Product = typeof cardProducts.$inferSelect;
type RuleInsert = typeof rewardRules.$inferInsert;
type Source = NonNullable<RuleInsert["source"]>;

export interface QuarterMeta {
  activationOpensOn?: string | null;
  activateBy?: string | null;
  activationRetroactive?: boolean;
  notes?: string | null;
  verifiedAt?: string | null;
}

export function quarterBounds(year: number, quarter: number) {
  return quarterOf(`${year}-${String((quarter - 1) * 3 + 1).padStart(2, "0")}-01`);
}

/** Reward-rule row for one category of a product's quarter, from the product's rotating template. */
export function quarterRuleValues(
  product: Product,
  year: number,
  quarter: number,
  category: string,
  source: Source,
  meta: QuarterMeta = {},
): RuleInsert {
  const t = product.rotating!;
  const q = quarterBounds(year, quarter);
  return {
    cardProductId: product.id,
    kind: "rotating",
    category,
    rate: t.rate,
    capCents: t.capCents ?? null,
    capPeriod: t.capPeriod ?? null,
    // A quarter's categories share one cap unless the program defines its own group (e.g. yearly).
    capGroup: t.capGroup ?? `${product.slug ?? product.id}-${year}q${quarter}`,
    startsOn: q.start,
    endsOn: q.end,
    requiresActivation: t.requiresActivation,
    activationOpensOn: meta.activationOpensOn ?? null,
    activateBy: meta.activateBy ?? null,
    activationRetroactive: meta.activationRetroactive ?? t.activationRetroactive ?? true,
    notes: meta.notes ?? null,
    verifiedAt: meta.verifiedAt ?? null,
    source,
  };
}

/**
 * Apply the bundled calendar. A quarter the user (or an approved AI draft) already entered is left
 * alone; catalog-owned quarters are updated in place so activation state survives corrections.
 */
export async function syncRotatingCalendar(db: DB, quarters: CalendarQuarter[] = rotatingCalendar.quarters) {
  await db.transaction(async (tx) => {
    for (const q of quarters) {
      const [product] = await tx.select().from(cardProducts).where(eq(cardProducts.slug, q.product));
      if (!product?.rotating) continue;
      const { start } = quarterBounds(q.year, q.quarter);
      const existing = await tx
        .select()
        .from(rewardRules)
        .where(and(eq(rewardRules.cardProductId, product.id), eq(rewardRules.kind, "rotating"), eq(rewardRules.startsOn, start)));
      if (existing.some((r) => r.source !== "catalog")) continue;
      const meta: QuarterMeta = {
        activationOpensOn: q.activationOpensOn,
        activateBy: q.activateBy,
        activationRetroactive: q.activationRetroactive,
        notes: q.notes,
      };
      for (const r of existing) {
        if (!q.categories.includes(r.category)) {
          await tx.delete(rewardRules).where(eq(rewardRules.id, r.id));
        } else {
          const { activationOpensOn, activateBy, activationRetroactive, notes } = quarterRuleValues(product, q.year, q.quarter, r.category, "catalog", meta);
          await tx.update(rewardRules).set({ activationOpensOn, activateBy, activationRetroactive, notes }).where(eq(rewardRules.id, r.id));
        }
      }
      const have = new Set(existing.map((r) => r.category));
      const missing = q.categories.filter((c) => !have.has(c));
      if (missing.length) {
        await tx.insert(rewardRules).values(missing.map((c) => quarterRuleValues(product, q.year, q.quarter, c, "catalog", meta)));
      }
    }
  });
  await ensureActivationReminders(db);
}

/**
 * Every card of a rotating product gets one activation reminder per category rule. A new reminder
 * copies the card's existing activation for that quarter (so adding a category keeps "activated").
 */
export async function ensureActivationReminders(db: DB) {
  const [rules, cards, promos] = await Promise.all([
    db.select().from(rewardRules).where(and(eq(rewardRules.kind, "rotating"), eq(rewardRules.requiresActivation, true))),
    db.select().from(creditCards),
    db.select().from(cardPromotions).where(eq(cardPromotions.kind, "activation")),
  ]);
  const rows: (typeof cardPromotions.$inferInsert)[] = [];
  for (const rule of rules) {
    for (const card of cards.filter((c) => c.cardProductId === rule.cardProductId)) {
      const mine = promos.filter((p) => p.creditCardId === card.id);
      if (mine.some((p) => p.rewardRuleId === rule.id)) continue;
      const sibling = mine.find((p) => p.startsOn === rule.startsOn && p.activated);
      rows.push(activationReminder(card.id, rule, sibling?.activated ?? false, sibling?.activatedOn ?? null));
    }
  }
  if (rows.length) await db.insert(cardPromotions).values(rows);
}

export function activationReminder(
  creditCardId: number,
  rule: Pick<typeof rewardRules.$inferSelect, "id" | "category" | "startsOn" | "endsOn">,
  activated = false,
  activatedOn: string | null = null,
): typeof cardPromotions.$inferInsert {
  return {
    creditCardId,
    kind: "activation",
    rewardRuleId: rule.id,
    activated,
    activatedOn,
    startsOn: rule.startsOn,
    endsOn: rule.endsOn,
    description: `Activate ${rule.startsOn?.slice(0, 7)} quarter: ${rule.category}`,
  };
}
