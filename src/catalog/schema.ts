import { z } from "zod";
import { CATEGORIES } from "../core/categories";

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "expected YYYY-MM-DD");
export const MERCHANT_CATEGORY_RE = /^merchant:[a-z0-9]+(_[a-z0-9]+)*$/;

/** A category key from CATEGORIES, or an issuer-specific `merchant:<snake_case>` key. */
export function isKnownCategory(key: string): boolean {
  return Object.hasOwn(CATEGORIES, key) || MERCHANT_CATEGORY_RE.test(key);
}
const category = z.string().refine(isKnownCategory, { message: "unknown category key" });

const capPeriod = z.enum(["month", "quarter", "year", "billing_cycle"]);
const rate = z.number().min(0).max(0.2);

const baseRule = {
  rate,
  capCents: z.number().int().positive().optional(),
  capPeriod: capPeriod.optional(),
  capGroup: z.string().min(1).optional(),
  notes: z.string().optional(),
};
const capPair = {
  message: "capCents and capPeriod must be given together",
};

const fixedRule = z.object({ kind: z.literal("fixed"), category, ...baseRule });
const topCategoryRule = z.object({
  kind: z.literal("top_category"),
  category: z.literal("top_eligible"),
  eligibleCategories: z.array(category).min(1),
  ...baseRule,
});
const rule = z
  .discriminatedUnion("kind", [fixedRule, topCategoryRule])
  .refine((r) => (r.capCents == null) === (r.capPeriod == null), capPair);

const rotating = z
  .object({
    rate,
    capCents: z.number().int().positive().optional(),
    capPeriod: capPeriod.optional(),
    requiresActivation: z.boolean(),
    /** false: bonus applies only from the activation date (Discover). Default true. */
    activationRetroactive: z.boolean().optional(),
    capGroup: z.string().min(1).optional(),
    notes: z.string().optional(),
    /** The card company's page for turning on the bonus each quarter. */
    activationUrl: z.string().url().optional(),
  })
  .refine((r) => (r.capCents == null) === (r.capPeriod == null), capPair);

const introOffer = z.object({
  kind: z.enum(["intro_apr", "balance_transfer"]),
  promoApr: z.number().min(0),
  months: z.number().int().positive(),
  feePct: z.number().min(0).max(1).optional(),
  notes: z.string().optional(),
});

const card = z.object({
  slug: z.string().regex(/^[a-z0-9]+(-[a-z0-9]+)*$/),
  issuer: z.string().min(1),
  name: z.string().min(1),
  network: z.enum(["visa", "mastercard", "amex", "discover", "store"]),
  annualFeeCents: z.number().int().min(0),
  annualFeeNotes: z.string().optional(),
  rewardCurrency: z.enum(["cash", "points", "miles"]),
  centsPerPoint: z.number().positive(),
  baseRate: rate,
  rules: z.array(rule),
  rotating: rotating.optional(),
  introOffers: z.array(introOffer).optional(),
  openToNewApplicants: z.boolean(),
  sourceUrl: z.string().url(),
  verifiedAt: isoDate.nullable(),
  confidence: z.enum(["verified", "likely", "uncertain"]),
  notes: z.string().optional(),
});

export const catalogSchema = z.object({
  version: z.literal(1),
  generatedAt: isoDate,
  cards: z.array(card),
});

export type Catalog = z.infer<typeof catalogSchema>;
export type CatalogCard = z.infer<typeof card>;
export type CatalogRule = z.infer<typeof rule>;
export type CatalogRotating = z.infer<typeof rotating>;
export type CatalogIntroOffer = z.infer<typeof introOffer>;

/** Validate untrusted JSON into a typed catalog; throws ZodError on any violation. */
export function loadCatalog(json: unknown): Catalog {
  return catalogSchema.parse(json);
}

// ---------------------------------------------------------------- rotating-category calendar

const calendarQuarter = z.object({
  product: z.string().min(1),
  year: z.number().int().min(2000).max(2100),
  quarter: z.number().int().min(1).max(4),
  categories: z.array(category).min(1).max(8),
  activationOpensOn: isoDate.optional(),
  activateBy: isoDate.optional(),
  activationRetroactive: z.boolean().default(true),
  confidence: z.enum(["verified", "likely", "uncertain"]),
  sourceUrl: z.string().url(),
  notes: z.string().optional(),
});
export const rotatingCalendarSchema = z.object({ version: z.literal(1), quarters: z.array(calendarQuarter) });
export type CalendarQuarter = z.infer<typeof calendarQuarter>;

export function loadRotatingCalendar(json: unknown) {
  return rotatingCalendarSchema.parse(json);
}
