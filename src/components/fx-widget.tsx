import { io } from "next/cache";
import Link from "next/link";
import { Card } from "@/components/ui";
import { formatAsOf, formatRate } from "@/app/currency/helpers";
import { getFxService } from "@/fx/server";

const TARGETS = ["CAD", "GBP", "EUR"] as const;

/** Compact USD → CAD/GBP/EUR rates. Request-time data: render inside <Suspense>. */
export async function FxWidget() {
  await io(); // rates depend on the current time: render at request time
  let latest;
  try {
    latest = await getFxService().getLatest();
  } catch {
    return (
      <Card title="Exchange rates">
        <p className="text-sm text-slate-500 dark:text-slate-400">Rates unavailable right now.</p>
      </Card>
    );
  }
  return (
    <Card title="Exchange rates" actions={<Link href="/currency" className="text-xs font-medium underline">Convert</Link>}>
      <ul className="grid gap-1 text-sm tabular-nums">
        {TARGETS.map((c) => (
          <li key={c} className="flex justify-between">
            <span className="text-slate-500 dark:text-slate-400">1 USD</span>
            <span className="font-medium">{formatRate(latest.rates[c])} {c}</span>
          </li>
        ))}
      </ul>
      <p className="mt-3 text-xs text-slate-500 dark:text-slate-400">As of {formatAsOf(latest.asOf)}</p>
      {latest.stale && <p className="mt-1 text-xs text-amber-700 dark:text-amber-400">Offline / out of date — last saved rates</p>}
    </Card>
  );
}
