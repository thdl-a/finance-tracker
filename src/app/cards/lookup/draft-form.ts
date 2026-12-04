/**
 * Editable form model for a card draft. Inputs are strings in friendly units (percent, dollars) and are
 * converted to/from the catalog's units (fractions, cents). Pure and client-safe.
 */
import { slugify, type CardDraft } from "@/ai/draft-schema";

export interface RuleForm {
  kind: "fixed" | "top_category";
  category: string;
  /** Comma-separated category keys, top_category only. */
  eligible: string;
  ratePct: string;
  capDollars: string;
  capPeriod: "" | "month" | "quarter" | "year" | "billing_cycle";
  capGroup: string;
  notes: string;
}

export interface RotatingForm {
  ratePct: string;
  capDollars: string;
  capPeriod: "" | "month" | "quarter" | "year" | "billing_cycle";
  requiresActivation: boolean;
  capGroup: string;
  notes: string;
}

export interface IntroForm {
  kind: "intro_apr" | "balance_transfer";
  aprPct: string;
  months: string;
  feePct: string;
  notes: string;
}

export interface DraftForm {
  slug: string;
  slugTouched: boolean;
  name: string;
  issuer: string;
  network: CardDraft["network"];
  rewardCurrency: CardDraft["rewardCurrency"];
  annualFeeDollars: string;
  annualFeeNotes: string;
  baseRatePct: string;
  centsPerPoint: string;
  openToNewApplicants: boolean;
  sourceUrl: string;
  confidence: CardDraft["confidence"];
  verifiedAt: string | null;
  rules: RuleForm[];
  rotating: RotatingForm | null;
  introOffers: IntroForm[];
  notes: string;
}

/** Trim float noise: 0.0300000001 -> "3". */
const pct = (fraction: number) => String(Math.round(fraction * 100 * 1e6) / 1e6);
const dollars = (cents: number) => String(cents / 100);

export const blankRule = (): RuleForm => ({ kind: "fixed", category: "other", eligible: "", ratePct: "", capDollars: "", capPeriod: "", capGroup: "", notes: "" });
export const blankRotating = (): RotatingForm => ({ ratePct: "5", capDollars: "1500", capPeriod: "quarter", requiresActivation: true, capGroup: "", notes: "" });
export const blankIntro = (): IntroForm => ({ kind: "intro_apr", aprPct: "0", months: "12", feePct: "", notes: "" });

export function blankForm(): DraftForm {
  return {
    slug: "",
    slugTouched: false,
    name: "",
    issuer: "",
    network: "visa",
    rewardCurrency: "cash",
    annualFeeDollars: "0",
    annualFeeNotes: "",
    baseRatePct: "1",
    centsPerPoint: "1",
    openToNewApplicants: true,
    sourceUrl: "",
    confidence: "uncertain",
    verifiedAt: null,
    rules: [],
    rotating: null,
    introOffers: [],
    notes: "",
  };
}

export function cardToForm(c: CardDraft): DraftForm {
  return {
    slug: c.slug,
    slugTouched: true,
    name: c.name,
    issuer: c.issuer,
    network: c.network,
    rewardCurrency: c.rewardCurrency,
    annualFeeDollars: dollars(c.annualFeeCents),
    annualFeeNotes: c.annualFeeNotes ?? "",
    baseRatePct: pct(c.baseRate),
    centsPerPoint: String(c.centsPerPoint),
    openToNewApplicants: c.openToNewApplicants,
    sourceUrl: c.sourceUrl ?? "",
    confidence: c.confidence,
    verifiedAt: c.verifiedAt,
    rules: c.rules.map((r) => ({
      kind: r.kind,
      category: r.category,
      eligible: r.kind === "top_category" ? r.eligibleCategories.join(", ") : "",
      ratePct: pct(r.rate),
      capDollars: r.capCents != null ? dollars(r.capCents) : "",
      capPeriod: r.capPeriod ?? "",
      capGroup: r.capGroup ?? "",
      notes: r.notes ?? "",
    })),
    rotating: c.rotating
      ? {
          ratePct: pct(c.rotating.rate),
          capDollars: c.rotating.capCents != null ? dollars(c.rotating.capCents) : "",
          capPeriod: c.rotating.capPeriod ?? "",
          requiresActivation: c.rotating.requiresActivation,
          capGroup: c.rotating.capGroup ?? "",
          notes: c.rotating.notes ?? "",
        }
      : null,
    introOffers: (c.introOffers ?? []).map((o) => ({
      kind: o.kind,
      aprPct: pct(o.promoApr),
      months: String(o.months),
      feePct: o.feePct != null ? pct(o.feePct) : "",
      notes: o.notes ?? "",
    })),
    notes: c.notes ?? "",
  };
}

// number-or-undefined helpers: "" -> undefined, junk -> NaN (zod then reports "expected number")
const num = (s: string) => (s.trim() === "" ? undefined : Number(s));
const frac = (s: string) => {
  const n = num(s);
  return n === undefined ? undefined : Math.round(n * 1e4) / 1e6; // percent -> fraction, 4 decimals of a percent
};
const cents = (s: string) => {
  const n = num(s);
  return n === undefined ? undefined : Math.round(n * 100);
};
const opt = (s: string) => (s.trim() === "" ? undefined : s.trim());

/** Convert the form back to an (unvalidated) card draft; the server validates it with the zod schema. */
export function formToCard(f: DraftForm): Record<string, unknown> {
  return {
    slug: f.slug.trim() || slugify(f.name),
    issuer: f.issuer.trim(),
    name: f.name.trim(),
    network: f.network,
    annualFeeCents: cents(f.annualFeeDollars) ?? 0,
    annualFeeNotes: opt(f.annualFeeNotes),
    rewardCurrency: f.rewardCurrency,
    centsPerPoint: num(f.centsPerPoint),
    baseRate: frac(f.baseRatePct),
    rules: f.rules.map((r) => ({
      kind: r.kind,
      category: r.kind === "top_category" ? "top_eligible" : r.category.trim(),
      eligibleCategories: r.kind === "top_category" ? r.eligible.split(",").map((s) => s.trim()).filter(Boolean) : undefined,
      rate: frac(r.ratePct),
      capCents: cents(r.capDollars),
      capPeriod: r.capPeriod || undefined,
      capGroup: opt(r.capGroup),
      notes: opt(r.notes),
    })),
    rotating: f.rotating
      ? {
          rate: frac(f.rotating.ratePct),
          capCents: cents(f.rotating.capDollars),
          capPeriod: f.rotating.capPeriod || undefined,
          requiresActivation: f.rotating.requiresActivation,
          capGroup: opt(f.rotating.capGroup),
          notes: opt(f.rotating.notes),
        }
      : undefined,
    introOffers: f.introOffers.length
      ? f.introOffers.map((o) => ({
          kind: o.kind,
          promoApr: frac(o.aprPct),
          months: num(o.months),
          feePct: frac(o.feePct),
          notes: opt(o.notes),
        }))
      : undefined,
    openToNewApplicants: f.openToNewApplicants,
    sourceUrl: f.sourceUrl.trim(),
    verifiedAt: f.verifiedAt,
    confidence: f.confidence,
    notes: opt(f.notes),
  };
}
