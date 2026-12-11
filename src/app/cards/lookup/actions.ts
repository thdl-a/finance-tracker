"use server";

import { revalidatePath } from "next/cache";
import { CardLookupError, lookupCard } from "@/ai/card-lookup";
import { cardDraftSchema, formatIssues } from "@/ai/draft-schema";
import { CardProductError, findProductBySlug, saveDraftAsProduct } from "@/services/card-products";
import { requireProfile } from "@/server/profile-context";
import { requireSession } from "@/server/auth";
import type { LookupActionResult, SaveActionResult } from "./types";

/** Runs a Claude lookup. Read-only: returns a draft for the user to review; nothing is saved. */
export async function lookupCardAction(query: string): Promise<LookupActionResult> {
  await requireSession();
  try {
    const r = await lookupCard({ query: String(query ?? "") });
    return { ok: true, draft: r.draft, sources: r.sources, warnings: r.warnings, model: r.model, usage: r.usage };
  } catch (err) {
    if (err instanceof CardLookupError) return { ok: false, code: err.code, error: err.message, issues: err.issues };
    console.error("Card lookup failed:", err instanceof Error ? err.message : "unknown error");
    return { ok: false, code: "api_error", error: "The lookup failed unexpectedly. Check the terminal for details." };
  }
}

/** Saves the reviewed draft (one undoable change batch). */
export async function saveDraftAction(input: { draft: unknown; source: "ai" | "manual"; overwrite?: boolean }): Promise<SaveActionResult> {
  const source = input.source === "ai" ? "ai" : "manual";
  const draft = (input.draft && typeof input.draft === "object" ? { ...(input.draft as Record<string, unknown>) } : {}) as Record<string, unknown>;
  // verifiedAt is only meaningful for verified cards; stamp today when the reviewer marks one verified.
  if (draft.confidence === "verified") draft.verifiedAt = draft.verifiedAt || new Date().toISOString().slice(0, 10);
  else draft.verifiedAt = null;

  const parsed = cardDraftSchema.safeParse(draft);
  if (!parsed.success) return { ok: false, error: "Please fix the highlighted problems.", issues: formatIssues(parsed.error) };

  try {
    const { db } = await requireProfile();
    const existing = await findProductBySlug(db, parsed.data.slug);
    if (existing && !input.overwrite) {
      return {
        ok: false,
        error: `A card product "${existing.name}" (${existing.source}) already uses the slug “${parsed.data.slug}”. Saving will replace its details and bonus rules (your cards keep pointing at it).`,
        conflict: { name: existing.name, source: existing.source },
      };
    }
    const saved = await saveDraftAsProduct(db, parsed.data, { source });
    revalidatePath("/cards");
    revalidatePath("/history");
    return { ok: true, name: parsed.data.name, created: saved.created, rulesWritten: saved.rulesWritten };
  } catch (err) {
    if (err instanceof CardProductError) return { ok: false, error: err.message, issues: err.issues };
    // requireProfile() redirects by throwing; let Next handle that.
    throw err;
  }
}
