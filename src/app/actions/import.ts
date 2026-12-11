"use server";

import { revalidatePath } from "next/cache";
import { unstable_rethrow } from "next/navigation";
import { z } from "zod";
import { ImportConfigError, getPreset, type ColumnMapping } from "@/importers";
import {
  ImportServiceError,
  commitImport,
  importPresetOptions,
  inspectImport,
  previewImport,
  type ImportOptions,
  type ImportOutcome,
  type ImportPreview,
} from "@/services/import";
import { requireProfile } from "@/server/profile-context";

// ---------------------------------------------------------------- input validation (client data is untrusted)

const col = z.string().trim().min(1, "Choose a column").max(200);
const mappingSchema = z.object({
  dateColumn: col,
  dateFormat: z.enum(["auto", "MDY", "DMY", "YMD"]).optional(),
  descriptionColumn: col,
  categoryColumn: z.string().trim().max(200).optional(),
  hasHeader: z.boolean().optional(),
  amount: z.discriminatedUnion("kind", [
    z.object({ kind: z.literal("single"), column: col, invert: z.boolean().optional() }),
    z.object({ kind: z.literal("debitCredit"), debitColumn: col, creditColumn: col }),
    z.object({
      kind: z.literal("typeColumn"),
      amountColumn: col,
      typeColumn: col,
      outValues: z.array(z.string().max(100)).max(50),
      inValues: z.array(z.string().max(100)).max(50),
    }),
  ]),
});

const inputSchema = z.object({
  text: z.string(),
  fileName: z.string().max(300).optional(),
  accountId: z.number().int(),
  mode: z.discriminatedUnion("kind", [
    z.object({ kind: z.literal("auto") }),
    z.object({ kind: z.literal("preset"), presetId: z.string().max(100) }),
    z.object({ kind: z.literal("manual"), mapping: mappingSchema }),
  ]),
});

export type ImportInput = z.input<typeof inputSchema>;

// ---------------------------------------------------------------- results

export interface InspectionDto {
  headers: string[];
  hasHeader: boolean;
  sampleRows: string[][];
  rowCount: number;
  detection: {
    presetId: string | null;
    presetLabel: string | null;
    confidence: number;
    ambiguous: boolean;
  };
  suggestedMapping: ColumnMapping | null;
}

export type PreviewActionResult =
  | {
      ok: true;
      inspection: InspectionDto;
      presets: { id: string; label: string; institution: string }[];
      /** The preset that was used for `preview`, if any. */
      usedPresetId: string | null;
      /** Undefined when the file needs a manual mapping (or the chosen mapping did not work, see `problem`). */
      preview?: ImportPreview;
      problem?: string;
    }
  | { ok: false; error: string };

export type CommitActionResult = { ok: true; outcome: ImportOutcome } | { ok: false; error: string };

function describe(err: unknown): string {
  // A redirect (e.g. to sign-in) is not an error to show: let Next.js handle it.
  unstable_rethrow(err);
  if (err instanceof ImportServiceError || err instanceof ImportConfigError) return err.message;
  if (err instanceof z.ZodError) return err.issues[0]?.message ?? "Invalid request.";
  console.error("CSV import failed", err);
  return "Something went wrong while reading that file.";
}

function parseInput(raw: unknown) {
  const { mode, ...rest } = inputSchema.parse(raw);
  const opts: ImportOptions = { accountId: rest.accountId, fileName: rest.fileName };
  if (mode.kind === "manual") opts.mapping = mode.mapping;
  if (mode.kind === "preset") opts.presetId = mode.presetId;
  return { text: rest.text, opts, mode };
}

// ---------------------------------------------------------------- actions

export async function previewImportAction(raw: ImportInput): Promise<PreviewActionResult> {
  try {
    const { db } = await requireProfile();
    const { text, opts, mode } = parseInput(raw);
    const inspected = inspectImport(text);
    const detected = inspected.detection.preset;
    const inspection: InspectionDto = {
      headers: inspected.headers,
      hasHeader: inspected.hasHeader,
      sampleRows: inspected.sampleRows,
      rowCount: inspected.rowCount,
      detection: {
        presetId: detected?.id ?? null,
        presetLabel: detected?.label ?? null,
        confidence: inspected.detection.confidence,
        ambiguous: inspected.detection.ambiguous,
      },
      suggestedMapping: inspected.suggestedMapping,
    };
    const base = { ok: true as const, inspection, presets: importPresetOptions() };

    let usedPresetId: string | null = null;
    if (mode.kind === "auto") {
      if (!detected) return { ...base, usedPresetId };
      opts.presetId = usedPresetId = detected.id;
    } else if (mode.kind === "preset") {
      if (!getPreset(mode.presetId)) return { ok: false, error: `Unknown format "${mode.presetId}".` };
      usedPresetId = mode.presetId;
    }

    try {
      return { ...base, usedPresetId, preview: await previewImport(db, text, opts) };
    } catch (err) {
      // The file is readable but this format/mapping does not fit: let the user adjust it.
      if (err instanceof ImportConfigError) return { ...base, usedPresetId, problem: err.message };
      throw err;
    }
  } catch (err) {
    return { ok: false, error: describe(err) };
  }
}

export async function commitImportAction(raw: ImportInput): Promise<CommitActionResult> {
  try {
    const { db } = await requireProfile();
    const { text, opts, mode } = parseInput(raw);
    if (mode.kind === "auto") {
      const detected = inspectImport(text).detection.preset;
      if (!detected) return { ok: false, error: "This file needs a manual column mapping." };
      opts.presetId = detected.id;
    }
    const outcome = await commitImport(db, text, opts);
    revalidatePath("/", "layout");
    return { ok: true, outcome };
  } catch (err) {
    return { ok: false, error: describe(err) };
  }
}
