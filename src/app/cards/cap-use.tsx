import { cx } from "@/components/ui";
import { formatDate } from "@/core/dates";
import { formatMoney, formatPct } from "@/core/money";
import type { CapUsage } from "@/core/rewards";

/** "$900.00 of $1,500.00 used", and once it's all used, "…used, back Jan 1". */
export function capUseText(u: Pick<CapUsage, "usedCents" | "capCents">, backOn: string | null): string {
  const used = `${formatMoney(u.usedCents)} of ${formatMoney(u.capCents)} used`;
  return u.usedCents >= u.capCents && backOn ? `${used}, back ${formatDate(backOn, { year: false }).replace(" ", "\u00a0")}` : used;
}

/** How much of a capped bonus is used so far; stands out once it has run out. */
export function CapUse({ use, rate, className }: { use: CapUsage; /** The bonus rate, e.g. 0.05. */ rate: number; className?: string }) {
  const out = use.usedCents >= use.capCents;
  return (
    <p className={cx("tabular-nums", out ? "font-medium text-amber-800 dark:text-amber-300" : "text-slate-600 dark:text-slate-400", className)}>
      {formatPct(rate)} bonus: {capUseText(use, use.resetsOn)}
    </p>
  );
}
