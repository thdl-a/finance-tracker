import type { CardLookupErrorCode, LookupSource } from "@/ai/card-lookup";
import type { CatalogCard } from "@/ai/draft-schema";

export type LookupActionResult =
  | {
      ok: true;
      draft: CatalogCard;
      sources: LookupSource[];
      warnings: string[];
      model: string;
      usage: { inputTokens: number; outputTokens: number; webSearches: number };
    }
  | { ok: false; code: CardLookupErrorCode; error: string; issues?: string[] };

export type SaveActionResult =
  | { ok: true; name: string; created: boolean; rulesWritten: number }
  | { ok: false; error: string; issues?: string[]; conflict?: { name: string; source: string } };
