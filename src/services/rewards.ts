/**
 * Cards & rewards: load the user's cards as engine inputs, best-card advice, rotating quarters,
 * activations and promotions. Writes go through change history.
 */
import { and, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import type { DB } from "@/db/client";
import { recordChanges } from "@/db/history";
import { accounts, balanceSnapshots, cardProducts, cardPromotions, creditCards, rewardRules, transactions } from "@/db/schema";
import { latestBalances } from "@/core/networth";
import { quarterOf, type ISODate } from "@/core/dates";
import { CATEGORY_KEYS, type CategoryKey } from "@/core/categories";
import { bestCardsFor, quoteContext, rewardState, type CardForRewards, type RewardRule } from "@/core/rewards";

type ProductRow = typeof cardProducts.$inferSelect;
type RuleRow = typeof rewardRules.$inferSelect;

function toRule(r: RuleRow): RewardRule {
  return {
    id: r.id,
    kind: r.kind,
    category: r.category,
    eligibleCategories: r.eligibleCategories,
    rate: r.rate,
    capCents: r.capCents,
    capPeriod: r.capPeriod,
    capGroup: r.capGroup,
    startsOn: r.startsOn,
    endsOn: r.endsOn,
    requiresActivation: r.requiresActivation,
  };
}

export async function loadRewards(db: DB, today: ISODate) {
  const [cards, accts, products, rules, promos, snaps] = await Promise.all([
    db.select().from(creditCards),
    db.select().from(accounts),
    db.select().from(cardProducts),
    db.select().from(rewardRules),
    db.select().from(cardPromotions),
    db.select().from(balanceSnapshots),
  ]);
  const acctById = new Map(accts.filter((a) => !a.archived).map((a) => [a.id, a]));
  const productById = new Map(products.map((p) => [p.id, p]));
  const latest = latestBalances(snaps);
  const mine = cards.filter((c) => acctById.has(c.accountId));

  // Spending this year on each card (enough history for quarter/year caps and billing cycles).
  const yearStart = `${today.slice(0, 4)}-01-01`;
  const accountIds = mine.map((c) => c.accountId);
  const txns = accountIds.length
    ? await db
        .select()
        .from(transactions)
        .where(and(inArray(transactions.accountId, accountIds), eq(transactions.isTransfer, false)))
    : [];
  const cardByAccount = new Map(mine.map((c) => [c.accountId, c.id]));
  const spend = txns
    .filter((t) => t.date >= yearStart && t.date <= today)
    .map((t) => ({ date: t.date, amountUsdCents: t.amountUsdCents, category: t.category, cardId: cardByAccount.get(t.accountId!)! }));

  const views = mine.map((c) => {
    const product = c.cardProductId ? productById.get(c.cardProductId) : undefined;
    const productRules = product ? rules.filter((r) => r.cardProductId === product.id) : [];
    const cardPromos = promos.filter((p) => p.creditCardId === c.id);
    const activated = new Set(cardPromos.filter((p) => p.kind === "activation" && p.activated && p.rewardRuleId).map((p) => p.rewardRuleId!));
    const engine: CardForRewards = {
      id: c.id,
      name: `${product?.name ?? acctById.get(c.accountId)!.name} ••${c.last4}`,
      baseRate: product?.baseRate ?? 0,
      centsPerPoint: product?.centsPerPoint ?? 1,
      statementDay: c.statementDay,
      rules: productRules.map(toRule),
      activatedRuleIds: activated,
    };
    return {
      card: c,
      account: acctById.get(c.accountId)!,
      balanceCents: latest.get(c.accountId)?.balanceCents ?? 0,
      product,
      rules: productRules,
      promotions: cardPromos,
      engine,
    };
  });

  const state = rewardState(
    views.map((v) => v.engine),
    spend,
  );
  const ctx = quoteContext(state);
  const engines = views.map((v) => v.engine).filter((e) => e.baseRate > 0 || e.rules.length > 0);
  const bestByCategory = CATEGORY_KEYS.filter((k) => k !== "housing" && k !== "insurance").map((category) => ({
    category,
    quotes: bestCardsFor(engines, category, today, ctx),
  }));

  return { views, products, bestByCategory, earnedYtd: state.earned, today };
}
export type RewardsData = Awaited<ReturnType<typeof loadRewards>>;

/** Rotating-program products the user holds (Discover it, Freedom Flex, Dividend…). */
export function rotatingPrograms(data: RewardsData) {
  const seen = new Map<number, { product: ProductRow; cards: RewardsData["views"] }>();
  for (const v of data.views) {
    if (!v.product?.rotating) continue;
    const entry = seen.get(v.product.id) ?? { product: v.product, cards: [] };
    entry.cards.push(v);
    seen.set(v.product.id, entry);
  }
  return [...seen.values()];
}

// ---------------------------------------------------------------- writes

export const QuarterInput = z.object({
  cardProductId: z.number().int(),
  year: z.number().int().min(2000).max(2100),
  quarter: z.number().int().min(1).max(4),
  categories: z.array(z.enum(CATEGORY_KEYS as [CategoryKey, ...CategoryKey[]])).min(1).max(6),
});

/**
 * Add a rotating quarter's categories for a product (from the issuer's announcement), using the
 * product's rotating template for rate/cap. Creates an un-activated activation reminder on each of
 * the user's cards of that product.
 */
export async function addRotatingQuarter(db: DB, input: z.input<typeof QuarterInput>) {
  const v = QuarterInput.parse(input);
  const [product] = await db.select().from(cardProducts).where(eq(cardProducts.id, v.cardProductId));
  if (!product?.rotating) throw new Error("This card has no rotating-category program.");
  const q = quarterOf(`${v.year}-${String((v.quarter - 1) * 3 + 1).padStart(2, "0")}-01`);
  const t = product.rotating;
  const holders = await db.select().from(creditCards).where(eq(creditCards.cardProductId, product.id));
  const existing = await db
    .select()
    .from(rewardRules)
    .where(and(eq(rewardRules.cardProductId, product.id), eq(rewardRules.kind, "rotating"), eq(rewardRules.startsOn, q.start)));
  const already = new Set(existing.map((r) => r.category));

  return recordChanges(db, `Added Q${v.quarter} ${v.year} categories: ${product.name}`, async (rec) => {
    for (const category of v.categories) {
      if (already.has(category)) continue;
      const rule = await rec.insert(rewardRules, {
        cardProductId: product.id,
        kind: "rotating",
        category,
        rate: t.rate,
        // A quarter's categories share one cap unless the program defines its own group (e.g. yearly).
        capCents: t.capCents ?? null,
        capPeriod: t.capPeriod ?? null,
        capGroup: t.capGroup ?? `${product.slug ?? product.id}-${v.year}q${v.quarter}`,
        startsOn: q.start,
        endsOn: q.end,
        requiresActivation: t.requiresActivation,
        source: "manual",
      });
      for (const c of holders) {
        await rec.insert(cardPromotions, {
          creditCardId: c.id,
          kind: "activation",
          rewardRuleId: rule.id,
          activated: false,
          startsOn: q.start,
          endsOn: q.end,
          description: `Activate Q${v.quarter} ${v.year}: ${category}`,
        });
      }
    }
  });
}

/** Mark a quarter activated (all of that quarter's category reminders on the card). */
export async function setQuarterActivated(db: DB, creditCardId: number, startsOn: ISODate, activated: boolean) {
  const rows = await db
    .select()
    .from(cardPromotions)
    .where(and(eq(cardPromotions.creditCardId, creditCardId), eq(cardPromotions.kind, "activation"), eq(cardPromotions.startsOn, startsOn)));
  return recordChanges(db, `${activated ? "Activated" : "Un-activated"} quarter starting ${startsOn}`, async (rec) => {
    for (const r of rows) await rec.update(cardPromotions, r.id, { activated });
  });
}

export async function updatePromotion(
  db: DB,
  id: number,
  patch: { spendProgressCents?: number | null; completed?: boolean },
) {
  return recordChanges(db, patch.completed ? "Completed promotion" : "Updated promotion progress", (rec) =>
    rec.update(cardPromotions, id, patch),
  );
}
