/** Credit score ranges and rewards balances. Pure. */

export type ScoreBand = "poor" | "fair" | "good" | "very_good" | "exceptional";

/** FICO's ranges (VantageScore's are close enough for a label): 300–579 poor … 800–850 exceptional. */
export function scoreBand(score: number): { band: ScoreBand; label: string } {
  if (score >= 800) return { band: "exceptional", label: "Exceptional" };
  if (score >= 740) return { band: "very_good", label: "Very good" };
  if (score >= 670) return { band: "good", label: "Good" };
  if (score >= 580) return { band: "fair", label: "Fair" };
  return { band: "poor", label: "Poor" };
}

/** Latest score, and the change since the one before it from the same bureau and model (scores from different places aren't comparable). */
export function scoreTrend<T extends { checkedOn: string; score: number; bureau?: string | null; model?: string | null; id: number }>(rows: T[]) {
  const sorted = [...rows].sort((a, b) => b.checkedOn.localeCompare(a.checkedOn) || b.id - a.id);
  const latest = sorted[0];
  if (!latest) return null;
  const prev = sorted.slice(1).find((r) => (r.bureau ?? null) === (latest.bureau ?? null) && (r.model ?? null) === (latest.model ?? null));
  return { latest, previous: prev ?? null, change: prev ? latest.score - prev.score : null, ...scoreBand(latest.score) };
}

/** What a rewards balance is worth in cents: points × cents per point (cash back is stored in cents, 1¢ each). */
export function rewardsValueCents(balance: number, centsPerPoint: number): number {
  return Math.round(balance * centsPerPoint);
}
