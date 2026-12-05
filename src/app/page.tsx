import Link from "next/link";
import { StatementDue } from "@/components/statement-due";
import { Suspense } from "react";
import { requireProfile } from "@/server/profile-context";
import { loadDashboard } from "@/services/dashboard";
import { loadHousing } from "@/services/housing";
import { formatDate, today as todayFn } from "@/core/dates";
import { formatMoney } from "@/core/money";
import { categoryLabel } from "@/core/categories";
import { ButtonLink, Card, Empty, PageHeader } from "@/components/ui";
import { FxWidget } from "@/components/fx-widget";
import { NetWorthChart } from "@/components/net-worth-chart";
import { PageSkeleton } from "@/components/page-skeleton";

export default function DashboardPage() {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <Dashboard />
    </Suspense>
  );
}

function Stat({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <Card>
      <p className="text-xs font-medium uppercase tracking-wide text-slate-500 dark:text-slate-400">{label}</p>
      <p className="mt-1 text-2xl font-semibold tabular-nums">{value}</p>
      {hint && <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">{hint}</p>}
    </Card>
  );
}

const SEVERITY = { critical: "border-rose-300 bg-rose-50 dark:bg-rose-950", warning: "border-amber-300 bg-amber-50 dark:bg-amber-950", info: "border-slate-200 bg-white dark:bg-slate-900" };

async function Dashboard() {
  const { profile, db } = await requireProfile();
  const d = await loadDashboard(db);
  const housing = await loadHousing(db, todayFn());

  return (
    <>
      <PageHeader title={`Hi, ${profile.name}`} subtitle="Based on the balances you last entered." />
      {d.isEmpty ? (
        <Empty action={<ButtonLink size="lg" href="/setup">Start setup</ButtonLink>}>
          Let&apos;s get started. Add your income, accounts, cards, loans and bills — about 15–20 minutes, and you can stop and come back any time.
        </Empty>
      ) : (
        <div className="grid gap-6">
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <Stat label="Net worth" value={formatMoney(d.netWorth.netWorthCents)} hint={`${formatMoney(d.netWorth.assetsCents)} assets`} />
            <Stat label="Total debt" value={formatMoney(d.netWorth.liabilitiesCents)} hint={`${d.cards.length} cards · ${d.loanCount} loans`} />
            <Stat
              label="Credit used"
              value={`${Math.round(d.utilization.overall * 100)}%`}
              hint={`${formatMoney(d.utilization.totalBalanceCents)} of ${formatMoney(d.utilization.totalLimitCents)} in total limits — under 30% helps your credit score`}
            />
            <Stat label="Left over each month" value={formatMoney(d.cashFlow.leftoverCents)} hint={`after bills, from ${formatMoney(d.cashFlow.incomeCents)} take-home`} />
          </div>
          <p className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
            {housing && (
              <span className={housing.pctOfTakeHome != null && housing.pctOfTakeHome > 0.3 ? "text-amber-700 dark:text-amber-400" : undefined}>
                Housing: {formatMoney(housing.monthlyCostCents)}/mo
                {housing.pctOfTakeHome != null && ` · ${Math.round(housing.pctOfTakeHome * 100)}% of take-home`}
                {housing.leaseDaysLeft != null && housing.leaseDaysLeft <= 60 && (
                  <span className="ml-2 font-medium text-amber-700 dark:text-amber-400">
                    {housing.leaseDaysLeft >= 0 ? `Lease ends in ${housing.leaseDaysLeft} day${housing.leaseDaysLeft === 1 ? "" : "s"}` : "Lease has ended"}
                  </span>
                )}
              </span>
            )}
            <Link href="/expenses" className="font-medium underline">
              Add spending
            </Link>
          </p>
          {d.thisQuarter.length > 0 && (
            <p className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
              <Link href="/cards" className="font-medium underline">
                5% bonus this season:
              </Link>
              {d.thisQuarter.map((q) => (
                <span key={q.cardName}>
                  {q.cardName}: {q.categories.join(", ")}{" "}
                  {q.activated ? (
                    <span className="text-green-700 dark:text-green-400">✓</span>
                  ) : (
                    <span className="text-amber-700 dark:text-amber-400">(turn it on{q.activateBy ? ` by ${formatDate(q.activateBy)}` : ""})</span>
                  )}
                </span>
              ))}
            </p>
          )}
          {d.netWorthSeries.length >= 2 && (
            <Card title="Net worth over time">
              <NetWorthChart data={d.netWorthSeries} />
            </Card>
          )}
          <Suspense fallback={null}>
            <FxWidget />
          </Suspense>
          {d.setAside.monthlyCents > 0 && (
            <p className="text-sm">
              Save <span className="font-medium tabular-nums">{formatMoney(d.setAside.monthlyCents)} a month</span> for yearly and quarterly bills
              {d.setAside.next && (
                <>
                  {" "}
                  · next: {d.setAside.next.name} {formatMoney(d.setAside.next.amountCents)} on {formatDate(d.setAside.next.date)}
                </>
              )}
            </p>
          )}
          {d.cards.some((c) => c.statementPayment) && (
            <Card title="Card payments due">
              <ul className="grid gap-1 text-sm">
                {d.cards
                  .filter((c) => c.statementPayment)
                  .map((c) => (
                    <li key={c.id}>
                      {c.name}: <StatementDue p={c.statementPayment!} autopay={c.autopay} />
                    </li>
                  ))}
              </ul>
            </Card>
          )}
          {d.budgetAlerts.length > 0 && (
            <Card title="Spending limits" actions={<Link href="/expenses" className="text-xs underline">All spending limits</Link>}>
              <ul className="grid gap-1 text-sm">
                {d.budgetAlerts.map((b) => (
                  <li key={b.category} className={b.over ? "text-rose-600" : "text-amber-700 dark:text-amber-400"}>
                    {categoryLabel(b.category)}: {formatMoney(b.spentCents)} of {formatMoney(b.limitCents)} ({Math.round(b.ratio * 100)}%{b.over ? ", over" : ""})
                  </li>
                ))}
              </ul>
            </Card>
          )}
          <Card title="Alerts">
            {d.alerts.length === 0 ? (
              <p className="text-sm text-slate-500 dark:text-slate-400">Nothing needs attention right now.</p>
            ) : (
              <ul className="grid gap-2">
                {d.alerts.map((a, i) => (
                  <li key={i} className={`rounded-lg border px-3 py-2 text-sm ${SEVERITY[a.severity]}`}>
                    <span className="font-semibold">{a.severity === "critical" ? "Urgent: " : a.severity === "warning" ? "Heads up: " : ""}</span>
                    {a.message}
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>
      )}
    </>
  );
}
