/**
 * Validation for a card-product draft (AI lookup result or manual entry). Client-safe: no server imports.
 * It is the catalog's card schema, except `sourceUrl` may be blank (manual drafts have no source) and a
 * card may only be marked `verified` when it has a source URL and a verification date.
 */
import { z } from "zod";
import { catalogSchema, type CatalogCard } from "@/catalog/schema";

/** The strict catalog card schema (what an AI lookup must return). */
export const catalogCardSchema = catalogSchema.shape.cards.element;

export const cardDraftSchema = catalogCardSchema
  .extend({ sourceUrl: z.string().url().nullish().or(z.literal("")) })
  .refine((c) => c.confidence !== "verified" || (!!c.sourceUrl && !!c.verifiedAt), {
    message: "A verified card needs a source URL and a verification date",
    path: ["confidence"],
  });

export type CardDraft = z.infer<typeof cardDraftSchema>;
export type { CatalogCard };

export function slugify(text: string): string {
  return text
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

export function formatIssues(error: z.ZodError): string[] {
  return error.issues.map((i) => `${i.path.length ? i.path.join(".") : "(card)"}: ${i.message}`);
}
