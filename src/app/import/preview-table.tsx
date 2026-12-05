import { CATEGORIES } from "@/core/categories";
import { formatDate } from "@/core/dates";
import { formatMoney } from "@/core/money";
import { cx } from "@/components/ui";
import type { ImportPreview } from "@/services/import";

function Badge({ children, tone }: { children: React.ReactNode; tone: "amber" | "sky" }) {
  return (
    <span
      className={cx(
        "rounded-full px-2 py-0.5 text-xs font-medium",
        tone === "amber" && "bg-amber-100 text-amber-900 dark:bg-amber-950 dark:text-amber-200",
        tone === "sky" && "bg-sky-100 text-sky-900 dark:bg-sky-950 dark:text-sky-200",
      )}
    >
      {children}
    </span>
  );
}

/** Positive amounts are money out (shown plain); negative are money in (shown green with a plus). */
function Amount({ cents }: { cents: number }) {
  return cents < 0 ? (
    <span className="text-green-700 dark:text-green-400">+{formatMoney(-cents)}</span>
  ) : (
    <span>{formatMoney(cents)}</span>
  );
}

export function PreviewTable({ preview }: { preview: ImportPreview }) {
  const shown = preview.rows.length;
  return (
    <div className="grid gap-3">
      <div className="overflow-x-auto rounded-lg border border-slate-200 dark:border-slate-800">
        <table className="w-full text-sm">
          <thead className="bg-slate-50 text-left text-xs uppercase tracking-wide text-slate-500 dark:text-slate-400 dark:bg-slate-900">
            <tr>
              <th className="px-3 py-2">Date</th>
              <th className="px-3 py-2">Description</th>
              <th className="px-3 py-2 text-right">Amount</th>
              <th className="px-3 py-2">Category</th>
              <th className="px-3 py-2">Notes</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
            {preview.rows.map((r) => (
              <tr key={r.rowNumber} className={cx(r.duplicate && "text-slate-500 dark:text-slate-500")}>
                <td className="whitespace-nowrap px-3 py-1.5 tabular-nums">{formatDate(r.date)}</td>
                <td className="max-w-xs truncate px-3 py-1.5" title={r.description}>
                  {r.merchant || r.description}
                </td>
                <td className="whitespace-nowrap px-3 py-1.5 text-right tabular-nums">
                  <Amount cents={r.amountCents} />
                </td>
                <td className="px-3 py-1.5" title={r.rawCategory ? `Bank category: ${r.rawCategory}` : undefined}>
                  {r.isTransfer ? "Transfer" : CATEGORIES[r.category]}
                </td>
                <td className="space-x-1 whitespace-nowrap px-3 py-1.5">
                  {r.isTransfer && <Badge tone="sky">Transfer</Badge>}
                  {r.duplicate && <Badge tone="amber">Already imported</Badge>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {shown < preview.counts.total - preview.counts.errors && (
        <p className="text-xs text-slate-500 dark:text-slate-400">
          Showing the first {shown} of {preview.counts.total - preview.counts.errors} readable rows.
        </p>
      )}

      {preview.counts.errors > 0 && (
        <div className="rounded-lg border border-rose-300 bg-rose-50 p-3 text-sm text-rose-900 dark:border-rose-900 dark:bg-rose-950 dark:text-rose-100">
          <p className="font-medium">
            {preview.counts.errors} row{preview.counts.errors === 1 ? "" : "s"} could not be read and will be skipped
          </p>
          <ul className="mt-1 list-disc pl-5 text-xs">
            {preview.errors.map((e) => (
              <li key={e.rowNumber}>
                Line {e.rowNumber}: {e.reason}
              </li>
            ))}
          </ul>
          {preview.counts.errors > preview.errors.length && (
            <p className="mt-1 text-xs">…and {preview.counts.errors - preview.errors.length} more.</p>
          )}
        </div>
      )}
    </div>
  );
}
