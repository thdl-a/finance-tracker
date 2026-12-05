import { io } from "next/cache";
import { Suspense } from "react";
import { Card, Empty, PageHeader } from "@/components/ui";
import { getFxService } from "@/fx/server";
import { FxUnavailableError, type RatePoint } from "@/fx/types";
import { AutoRefresh } from "./auto-refresh";
import { Converter } from "./converter";
import { formatAsOf, providerLabel, TREND_CURRENCIES } from "./helpers";
import { RefreshButton } from "./refresh-button";
import { TrendChart, type Histories } from "./trend-chart";
import { FxWidget } from "@/components/fx-widget";
import { PageSkeleton } from "@/components/page-skeleton";

export default function CurrencyPage() {
  return (
    <>
      <PageHeader title="Currency converter" subtitle="USD, CAD, GBP and EUR. Rates are not tied to any profile." />
      <Suspense fallback={<PageSkeleton />}>
        <CurrencyContent />
      </Suspense>
    </>
  );
}

async function CurrencyContent() {
  await io(); // rates depend on the current time: render at request time
  const fx = getFxService();
  let latest;
  try {
    latest = await fx.getLatest();
  } catch (e) {
    if (!(e instanceof FxUnavailableError)) throw e;
    return (
      <>
        <AutoRefresh />
        <Card>
          <Empty>No exchange rates available yet. Connect to the internet and try again.</Empty>
          <div className="mt-4 flex justify-center">
            <RefreshButton />
          </div>
        </Card>
      </>
    );
  }

  const histories: Histories = {};
  await Promise.all(
    TREND_CURRENCIES.map(async (c) => {
      let pts: RatePoint[] = [];
      try {
        pts = await fx.history(c, 90);
      } catch {
        // History is optional; the chart shows an empty state.
      }
      histories[c] = pts;
    }),
  );

  return (
    <div className="grid gap-6">
      <AutoRefresh />
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <p className="text-sm text-slate-600 dark:text-slate-300">
            Rates as of {formatAsOf(latest.asOf)} · {providerLabel(latest.provider)}
          </p>
          {latest.stale && (
            <p role="status" className="mt-2 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:border-amber-700 dark:bg-amber-950 dark:text-amber-200">
              You&apos;re offline or the rates are out of date — showing the last saved rates
            </p>
          )}
        </div>
        <RefreshButton />
      </div>
      <Converter rates={latest.rates} />
      <FxWidget />
      <TrendChart histories={histories} />
    </div>
  );
}
