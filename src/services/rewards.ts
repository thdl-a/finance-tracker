/**
 * Cards & rewards: load the user's cards as engine inputs, best-card advice, rotating quarters,
 * activations and promotions. Writes go through change history.
 */
import { resolvePayStrategy } from "@/core/statements";
import { cardAprOf } from "@/core/stand-ins";
import { and, eq, gte } from "drizzle-orm";
import { z } from "zod";
import type { DB } from "@/db/client";
import { loadSpendingRows } from "./spending-analysis";
import { recordChanges } from "@/db/history";
import { accounts, balanceSnapshots, cardProducts, cardPromotions, creditCards, payments, rewardRules } from "@/db/schema";
import { latestBalances } from "@/core/networth";
import { addDays, formatDate, today, type ISODate } from "@/core/dates";
import { isKnownCategory } from "@/catalog/schema";
import { PromotionInput } from "./setup";
import { PAYMENTS_LOOKBACK_DAYS } from "./overview";
import { activationReminder, quarterBounds, quarterRuleValues } from "@/catalog/rotating";

const isoDateOpt = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional();
import { CATEGORY_KEYS } from "@/core/categories";
import { bestCardsFor, capUsageOf, isRuleActive, quoteContext, rewardState, type CapUsage, type CardForRewards, type RewardRule } from "@/core/rewards";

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
    activationRetroactive: r.activationRetroactive,
  };
}

export async function loadRewards(db: DB, today: ISODate) {
  const [cards, accts, products, rules, promos, snaps, paid] = await Promise.all([
    db.select().from(creditCards),
    db.select().from(accounts),
    db.select().from(cardProducts),
    db.select().from(rewardRules),
    db.select().from(cardPromotions),
    db.select().from(balanceSnapshots),
    db.select().from(payments).where(gte(payments.dueOn, addDays(today, -PAYMENTS_LOOKBACK_DAYS))),
  ]);
  const acctById = new Map(accts.filter((a) => !a.archived).map((a) => [a.id, a]));
  const productById = new Map(products.map((p) => [p.id, p]));
  const latest = latestBalances(snaps);
  const mine = cards
    .filter((c) => acctById.has(c.accountId))
    .map((c) => ({
      ...c,
      payStrategySetting: c.payStrategy ?? "auto",
      // Marked paid: the card's panel shows the next payment as paid, or what's left.
      payments: paid.filter((p) => p.creditCardId === c.id).map((p) => ({ dueOn: p.dueOn, paidOn: p.paidOn, amountCents: p.amountCents })),
      payStrategy: resolvePayStrategy(
        c.payStrategy,
        cardAprOf(c).apr,
        promos.filter((p) => p.creditCardId === c.id),
        today,
      ),
    }));

  // Spending this year on each card (enough history for quarter/year caps and billing cycles).
  const yearStart = `${today.slice(0, 4)}-01-01`;
  const accountIds = mine.map((c) => c.accountId);
  const cardAccounts = new Set(accountIds);
  const txns = accountIds.length
    ? (await loadSpendingRows(db, { from: yearStart, to: today })).filter((t) => t.moved == null && t.accountId != null && cardAccounts.has(t.accountId))
    : [];
  const cardByAccount = new Map(mine.map((c) => [c.accountId, c.id]));
  const spend = txns
    .filter((t) => t.date >= yearStart && t.date <= today)
    .map((t) => ({ date: t.date, amountUsdCents: t.amountUsdCents, category: t.category, cardId: cardByAccount.get(t.accountId!)! }));

  const views = mine.map((c) => {
    const product = c.cardProductId ? productById.get(c.cardProductId) : undefined;
    const productRules = product ? rules.filter((r) => r.cardProductId === product.id) : [];
    const cardPromos = promos.filter((p) => p.creditCardId === c.id);
    const activations = cardPromos.filter((p) => p.kind === "activation" && p.activated && p.rewardRuleId);
    const activated = new Set(activations.map((p) => p.rewardRuleId!));
    const activatedOn = new Map(activations.filter((p) => p.activatedOn).map((p) => [p.rewardRuleId!, p.activatedOn!]));
    const engine: CardForRewards = {
      id: c.id,
      name: `${acctById.get(c.accountId)!.name} ••${c.last4}`,
      baseRate: product?.baseRate ?? 0,
      centsPerPoint: product?.centsPerPoint ?? 1,
      statementDay: c.statementDay,
      rules: productRules.map(toRule),
      activatedRuleIds: activated,
      activatedOn,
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

  // How much of each capped bonus running today is used, by reward-rule id (a bonus not turned on yet counts as 0).
  const withCaps = views.map((v) => {
    const capUsage = new Map<number, CapUsage>();
    for (const r of v.engine.rules) {
      const use = isRuleActive(r, today) ? capUsageOf(r, today, ctx.spent, v.engine.statementDay) : null;
      if (use) capUsage.set(r.id, use);
    }
    return { ...v, capUsage };
  });

  return { views: withCaps, products, bestByCategory, earnedYtd: state.earned, today };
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
  categories: z.array(z.string().refine(isKnownCategory, "unknown category")).min(1).max(8),
  activationOpensOn: isoDateOpt,
  activateBy: isoDateOpt,
  activationRetroactive: z.boolean().optional(),
  notes: z.string().max(500).optional(),
  source: z.enum(["manual", "ai"]).default("manual"),
});

/**
 * Add a rotating quarter's categories for a product (typed in, or an approved AI draft), using the
 * product's rotating template for rate/cap. Activation reminders are created for each card held.
 */
export async function addRotatingQuarter(db: DB, input: z.input<typeof QuarterInput>) {
  const v = QuarterInput.parse(input);
  const [product] = await db.select().from(cardProducts).where(eq(cardProducts.id, v.cardProductId));
  if (!product?.rotating) throw new Error("This card has no rotating-category program.");
  const q = quarterBounds(v.year, v.quarter);
  const holders = await db.select().from(creditCards).where(eq(creditCards.cardProductId, product.id));
  const existing = await db
    .select()
    .from(rewardRules)
    .where(and(eq(rewardRules.cardProductId, product.id), eq(rewardRules.kind, "rotating"), eq(rewardRules.startsOn, q.start)));
  const already = new Set(existing.map((r) => r.category));
  const meta = {
    activationOpensOn: v.activationOpensOn,
    activateBy: v.activateBy,
    activationRetroactive: v.activationRetroactive ?? existing[0]?.activationRetroactive ?? product.rotating.activationRetroactive ?? true,
    notes: v.notes,
  };

  return recordChanges(db, `Added Q${v.quarter} ${v.year} categories: ${product.name}`, async (rec) => {
    for (const category of v.categories) {
      if (already.has(category)) continue;
      const rule = await rec.insert(rewardRules, quarterRuleValues(product, v.year, v.quarter, category, v.source, meta));
      for (const c of holders) await rec.insert(cardPromotions, activationReminder(c.id, rule));
    }
  });
}

/** Mark a quarter activated (all of that quarter's category reminders on the card). */
export async function setQuarterActivated(db: DB, creditCardId: number, startsOn: ISODate, activated: boolean, activatedOn?: ISODate) {
  const rows = await db
    .select()
    .from(cardPromotions)
    .where(and(eq(cardPromotions.creditCardId, creditCardId), eq(cardPromotions.kind, "activation"), eq(cardPromotions.startsOn, startsOn)));
  // A card can be missing its reminder rows (e.g. its card type was changed after the quarter was
  // entered): add them for the quarter's bonus categories.
  const [card] = await db.select().from(creditCards).where(eq(creditCards.id, creditCardId));
  const quarterRules = card?.cardProductId
    ? await db
        .select()
        .from(rewardRules)
        .where(and(eq(rewardRules.cardProductId, card.cardProductId), eq(rewardRules.kind, "rotating"), eq(rewardRules.startsOn, startsOn), eq(rewardRules.requiresActivation, true)))
    : [];
  const missing = quarterRules.filter((r) => !rows.some((p) => p.rewardRuleId === r.id));
  if (rows.length === 0 && missing.length === 0) throw new Error("This card has no bonus to turn on for that quarter. Check its categories under Rotating categories.");
  const on = activated ? (activatedOn ?? today()) : null;
  return recordChanges(db, `${activated ? "Activated" : "Un-activated"} quarter starting ${formatDate(startsOn)}`, async (rec) => {
    for (const r of rows) await rec.update(cardPromotions, r.id, { activated, activatedOn: on });
    for (const r of missing) await rec.insert(cardPromotions, activationReminder(creditCardId, r, activated, on));
  });
}

export async function updatePromotion(
  db: DB,
  id: number,
  patch: { spendProgressCents?: number | null; balanceCents?: number | null; completed?: boolean },
) {
  return recordChanges(db, patch.completed ? "Completed promotion" : "Updated promotion", (rec) => rec.update(cardPromotions, id, patch));
}

/** Add a promotion to an existing card (0% purchases, balance transfer, deferred-interest financing, sign-up bonus). */
export async function addCardPromotion(db: DB, creditCardId: number, input: z.input<typeof PromotionInput>) {
  const v = PromotionInput.parse(input);
  const [card] = await db.select().from(creditCards).where(eq(creditCards.id, creditCardId));
  if (!card) throw new Error("Card not found.");
  const label = { intro_apr: "0% APR", balance_transfer: "balance transfer", deferred_interest: "financing", signup_bonus: "sign-up bonus" }[v.kind];
  return recordChanges(db, `Added ${label} on ••${card.last4}`, (rec) => rec.insert(cardPromotions, { creditCardId, ...v }));
}
