import type { CsvRecord } from "./csv";
import { missingColumns, normalizeHeader } from "./mapping";
import { PRESETS, type CsvPreset } from "./presets";

/** Minimum confidence for auto-selecting a preset. Below this the UI asks for manual mapping. */
export const DETECTION_THRESHOLD = 0.8;

export interface PresetMatch {
  preset: CsvPreset;
  confidence: number;
}

export interface Detection {
  /** Best preset at or above the threshold, else undefined. */
  preset?: CsvPreset;
  /** Confidence of the best candidate (even if below threshold), 0..1. */
  confidence: number;
  /** True when a second preset scored within 0.05 of the best (both at/above threshold). */
  ambiguous: boolean;
  /** All presets with confidence > 0, best first. */
  candidates: PresetMatch[];
}

/**
 * Confidence 0..1 that `headers` came from `preset`. Header matching ignores case, spacing and
 * punctuation. A preset whose mapping needs a column the file lacks scores 0 (it could not parse
 * the file). Otherwise: 0.7 * share of the signature found + 0.3 * share of the file's headers
 * that the signature explains.
 */
export function scorePreset(headers: string[], preset: CsvPreset): number {
  if (missingColumns(headers, preset.mapping).length > 0) return 0;
  const have = new Set(headers.map(normalizeHeader).filter(Boolean));
  const sig = new Set(preset.headerSignature.map(normalizeHeader));
  let matched = 0;
  for (const s of sig) if (have.has(s)) matched++;
  if (matched === 0 || have.size === 0) return 0;
  return 0.7 * (matched / sig.size) + 0.3 * (matched / have.size);
}

export function detectPreset(headers: string[], presets: readonly CsvPreset[] = PRESETS): Detection {
  const candidates = presets
    .map((preset) => ({ preset, confidence: scorePreset(headers, preset) }))
    .filter((c) => c.confidence > 0)
    .sort((a, b) => b.confidence - a.confidence);
  const best = candidates[0];
  const ok = best !== undefined && best.confidence >= DETECTION_THRESHOLD;
  return {
    preset: ok ? best.preset : undefined,
    confidence: best?.confidence ?? 0,
    ambiguous: ok && candidates[1] !== undefined && candidates[1].confidence >= DETECTION_THRESHOLD && best.confidence - candidates[1].confidence < 0.05,
    candidates,
  };
}

/**
 * Scan the first records for a header row that matches a preset (handles preamble lines).
 * Returns the best-scoring row at/above threshold, or null.
 */
export function detectPresetInRecords(
  records: CsvRecord[],
  presets: readonly CsvPreset[] = PRESETS,
  maxScan = 50,
): { headerIndex: number; detection: Detection } | null {
  let best: { headerIndex: number; detection: Detection } | null = null;
  for (let i = 0; i < Math.min(records.length, maxScan); i++) {
    const detection = detectPreset(records[i].fields, presets);
    if (detection.preset && (!best || detection.confidence > best.detection.confidence)) {
      best = { headerIndex: i, detection };
    }
  }
  return best;
}
