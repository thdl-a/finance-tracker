import Link from "next/link";
import { Suspense } from "react";
import { requireProfile } from "@/server/profile-context";
import { loadPlan, loadSetAside } from "@/services/plan";
import { loadSetupProgress } from "@/services/setup-progress";
import { addDays, formatDate } from "@/core/dates";
import { formatMoney, formatPct } from "@/core/money";
import { STARTER_EMERGENCY_MONTHS, type Plan, type PlanView } from "@/core/plan";
import { ButtonLink, Card, cx, Disclosure, Empty, PageHeader } from "@/components/ui";
import { PageSkeleton } from "@/components/page-skeleton";
import { DuesList, PeriodPlan } from "./_plan/period";
import { PlanSettingsForm } from "./_plan/settings-form";
import { ZeroOffers } from "./_plan/zero-offers";

export default function PlanPage({ searchParams }: PageProps<"/">) {
  return (
    <Suspense fallback={<PageSkeleton cards={3} />}>
      <PlanContent searchParams={searchParams} />
    </Suspense>
  );
}

function ViewToggle({ view }: { view: PlanView }) {
  const item = (v: PlanView, label: string) => (
    <Link
      href={v === "paycheck" ? "/" : "/?view=month"}
      aria-current={view === v ? "page" : undefined}
      className={cx(
        "rounded-md px-3 py-1.5 text-sm font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600/40",
        view === v ? "bg-white text-slate-900 shadow-sm dark:bg-slate-700 dark:text-white" : "text-slate-700 hover:text-slate-900 dark:text-slate-300 dark:hover:text-white",
      )}
    >
      {label}
    </Link>
  );
  return (
    <nav aria-label="Plan view" className="inline-flex rounded-lg bg-slate-100 p-1 dark:bg-slate-800">
      {item("paycheck", "Per paycheck")}
      {item("month", "Per month")}
    </nav>
  );
}

async function PlanContent({ searchParams }: { searchParams: PageProps<"/">["searchParams"] }) {
  const view: PlanView = (await searchParams).view === "month" ? "month" : "paycheck";
  const { profile, db } = await requireProfile();
  const [plan, progress, aside] = await Promise.all([loadPlan(db, view, { birthYear: profile.birthYear }), loadSetupProgress(db), loadSetAside(db)]);

  const header = (
    <PageHeader
      title="Dashboard"
      subtitle={view === "paycheck" ? "What to do with each paycheck, in order. It updates whenever you change a balance or a bill." : "What to do each month, in order. It updates whenever you change a balance or a bill."}
      actions={<ViewToggle view={view} />}
    />
  );

  if (plan.monthlyIncomeCents === 0) {
    return (
      <>
        {header}
        <Empty action={<ButtonLink size="lg" href={progress.doneCount === 0 ? "/setup" : "/setup?step=income"}>{progress.doneCount === 0 ? "Start setup" : "Add your pay"}</ButtonLink>}>
          Your plan shows where each paycheck should go: bills first, then a cushion, savings, debt and investing, in the order that helps you most. Start by adding your accounts and take-home pay. It takes about 15 minutes, and you can stop any time.
        </Empty>
      </>
    );
  }

  const [first, ...rest] = plan.periods;
  return (
    <>
      {header}
      <div className="grid gap-6">
        {!progress.complete && progress.nextStep && (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-blue-200 bg-blue-50 px-4 py-3 dark:border-blue-900 dark:bg-blue-950">
            <p className="text-sm text-blue-950 dark:text-blue-100">
              <span className="font-semibold">
                Finish setup ({progress.doneCount}/{progress.totalCount})
              </span>{" "}
              — the more you add, the more accurate this plan is.
            </p>
            <ButtonLink size="sm" href={`/setup?step=${progress.nextStep}`}>
              Continue setup
            </ButtonLink>
          </div>
        )}

        {plan.notes.length > 0 && (
          <Card title="To make this plan more accurate">
            <ul className="list-disc space-y-1 pl-5 text-sm text-slate-700 dark:text-slate-300">
              {plan.notes.map((n) => (
                <li key={n}>{n}</li>
              ))}
            </ul>
          </Card>
        )}

        {plan.flags.length > 0 && (
          <div role="status" className="rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-950 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-100">
            <p className="font-semibold">0% ending soon</p>
            <ul className="mt-1 list-disc space-y-1 pl-5">
              {plan.flags.map((f) => (
                <li key={f}>{f}</li>
              ))}
            </ul>
          </div>
        )}

        <BeforeNextPay plan={plan} />

        {first && (
          <Card title={first.label}>
            <PeriodPlan p={first} view={view} />
          </Card>
        )}

        {rest.length > 0 && (
          <section aria-labelledby="later" className="grid gap-3">
            <h2 id="later" className="text-lg font-semibold">
              {view === "paycheck" ? "Next paychecks" : "Next months"}
            </h2>
            {rest.map((p) => (
              <div key={p.key} className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
                <Disclosure
                  summary={
                    <span>
                      {p.label} · {formatMoney(p.incomeCents)} in
                      <span className={cx("font-normal tabular-nums", p.spareCents < 0 ? "text-rose-700 dark:text-rose-300" : "text-slate-600 dark:text-slate-400")}>
                        {p.spareCents < 0 ? ` · ${formatMoney(-p.spareCents)} short` : ` · ${formatMoney(p.spareCents)} left over`}
                      </span>
                    </span>
                  }
                >
                  <PeriodPlan p={p} view={view} />
                </Disclosure>
              </div>
            ))}
          </section>
        )}

        {plan.zeroOffers.length > 0 && (
          <Card title="0% offers">
            <ZeroOffers offers={plan.zeroOffers} />
          </Card>
        )}

        <HowItDecides plan={plan} />

        <Card title="Your monthly numbers">
          <dl className="grid gap-x-8 gap-y-2 text-sm sm:grid-cols-2">
            <Row label="Take-home pay" value={formatMoney(plan.monthlyIncomeCents)} />
            <Row label="Bills & subscriptions" value={formatMoney(plan.expenseParts.billsCents)} />
            <Row label="Everyday spending" value={formatMoney(plan.expenseParts.spendingCents)} hint={plan.spending.detail} />
            <Row label="Minimum payments on debts" value={formatMoney(plan.expenseParts.minimumsCents)} />
            <Row label="Monthly expenses" value={formatMoney(plan.monthlyExpensesCents)} strong />
            <Row label="Left over" value={formatMoney(plan.monthlyIncomeCents - plan.monthlyExpensesCents)} strong />
          </dl>
          {aside.count > 0 && (
            <p className="mt-4 text-sm text-slate-700 dark:text-slate-300">
              Save {formatMoney(aside.monthlyCents)} a month for yearly and quarterly bills
              {aside.next && ` (next: ${aside.next.name}, ${formatMoney(aside.next.amountCents)} on ${formatDate(aside.next.date)})`}. It&apos;s already part of the bills line above.
            </p>
          )}
          {plan.spending.source !== "history" && plan.spending.source !== "override" && (
            <p className="mt-3 text-sm text-slate-600 dark:text-slate-400">
              Everyday spending is a guess until you log some spending. <Link className="underline" href="/expenses">Add spending</Link> or set your own figure in Plan settings below.
            </p>
          )}
        </Card>

        <Card title="Plan settings">
          <PlanSettingsForm settings={plan.settings} estimateText={plan.spending.source === "override" ? "" : `Estimate now: ${formatMoney(plan.spending.monthlyCents)}. ${plan.spending.detail}.`} />
        </Card>
      </div>
    </>
  );
}

function Row({ label, value, hint, strong }: { label: string; value: string; hint?: string; strong?: boolean }) {
  return (
    <div className="flex items-baseline justify-between gap-4 border-b border-slate-100 py-1.5 dark:border-slate-800">
      <dt className={cx("text-slate-700 dark:text-slate-300", strong && "font-semibold text-slate-900 dark:text-slate-100")}>
        {label}
        {hint && <span className="block text-xs text-slate-600 dark:text-slate-400">{hint}</span>}
      </dt>
      <dd className={cx("tabular-nums", strong && "font-semibold")}>{value}</dd>
    </div>
  );
}

function BeforeNextPay({ plan }: { plan: Plan }) {
  const b = plan.beforeNextPay;
  if (!b.until) return null;
  const hasSomething = b.dues.length > 0 || b.moveToSavingsCents > 0;
  return (
    <Card title={`Now – ${formatDate(addDays(b.until, -1), { year: false })}: paid from checking`}>
      {b.shortCents > 0 && (
        <p role="alert" className="mb-3 rounded-lg border border-rose-300 bg-rose-50 px-3 py-2 text-sm text-rose-900 dark:border-rose-800 dark:bg-rose-950 dark:text-rose-200">
          Checking has {formatMoney(b.checkingCents)} but {formatMoney(b.knownCents)} is due. Move {formatMoney(b.shortCents)} from savings, or pay the minimum on a card for now.
        </p>
      )}
      <DuesList dues={b.dues} empty="Nothing with a due date in this stretch." />
      {b.moveToSavingsCents > 0 && (
        <p className="mt-3 rounded-lg bg-green-50 px-3 py-2 text-sm text-green-900 dark:bg-green-950 dark:text-green-200">
          Checking has more than you need. Move <strong>{formatMoney(b.moveToSavingsCents)}</strong> to savings. That still leaves your {formatMoney(plan.cushion.targetCents)} cushion and what&apos;s due above.
        </p>
      )}
      {hasSomething && b.shortCents === 0 && <p className="mt-2 text-sm text-slate-600 dark:text-slate-400">Paid from what&apos;s in checking now ({formatMoney(b.checkingCents)}).</p>}
    </Card>
  );
}

function HowItDecides({ plan }: { plan: Plan }) {
  const s = plan.settings;
  const months = (n: number) => `${+n.toFixed(2)} month${n === 1 ? "" : "s"}`;
  const debts = (list: Plan["highRateDebts"]) => list.map((d) => `${d.name} (${formatPct(d.apr)})`).join(", ");
  return (
    <Card title="How the plan decides">
      <p className="text-sm text-slate-700 dark:text-slate-300">
        <strong>Must-pay first</strong>, so nothing is late: bills, everyday spending, every minimum payment, a 0% balance on its payoff date (less what you&apos;ve set aside), and store financing that charges back-interest, cleared before its deadline. Only these count when a paycheck is short.
      </p>
      <p className="mt-3 text-sm font-medium text-slate-900 dark:text-slate-100">What&apos;s left goes down this list:</p>
      <ol className="mt-1 list-decimal space-y-2 pl-5 text-sm text-slate-700 dark:text-slate-300">
        <li>
          <strong>Your 401(k) employer match</strong>: free money, usually a 50–100% return.
        </li>
        <li>
          <strong>Checking cushion</strong>: {months(s.cushionMonths)} of expenses
          {plan.cushion.fromMinimum ? `, raised to your bank's ${formatMoney(plan.cushion.minBalanceCents)} minimum` : ""} = {formatMoney(plan.cushion.targetCents)}. You have {formatMoney(plan.cushion.balanceCents)}.
        </li>
        <li>
          <strong>Starter emergency fund</strong>: the first {months(Math.min(STARTER_EMERGENCY_MONTHS, s.emergencyMonths))} of expenses in savings.
        </li>
        <li>
          <strong>Debts charging more than {formatPct(s.expectedReturn)}</strong> (what investing is expected to earn), highest rate first
          {plan.highRateDebts.length ? `: ${debts(plan.highRateDebts)}` : ": none right now"}.
        </li>
        <li>
          <strong>A Roth IRA year that&apos;s running out</strong>: when its deadline is under 6 months away and it&apos;s behind schedule, it gets everything until it&apos;s full.
        </li>
        <li>
          <strong>The rest of the emergency fund</strong>: {months(s.emergencyMonths)} of expenses = {formatMoney(plan.emergency.targetCents)}. You have {formatMoney(plan.emergency.balanceCents)}.
        </li>
        <li>
          <strong>0% offers</strong>: a set-aside in savings, kept apart from your emergency fund, so the whole balance can be paid off a month before the offer ends. Only the minimum goes to the card until then. A skipped set-aside makes the later ones bigger. You get a heads-up 3 months ahead.
        </li>
        <li>
          <strong>Your own savings goals.</strong>
        </li>
        <li>
          <strong>Roth IRA</strong>, spread evenly from Apr 16 to each year&apos;s Apr 15 deadline.
        </li>
        <li>
          <strong>More 401(k)</strong>, up to the yearly limit (set at work).
        </li>
        <li>
          <strong>Debts charging {formatPct(s.savingsRate)}–{formatPct(s.expectedReturn)}</strong>
          {plan.lowRateDebts.length ? `: ${debts(plan.lowRateDebts)}` : ": none right now"}. Investing is expected to earn more than they cost, so extra goes here only after investing.
        </li>
        <li>
          <strong>Anything left</strong> goes to savings.
          {plan.cheapDebts.length > 0 && ` ${debts(plan.cheapDebts)} ${plan.cheapDebts.length === 1 ? "charges" : "charge"} no more than your savings pays (${formatPct(s.savingsRate)}), so ${plan.cheapDebts.length === 1 ? "it gets" : "they get"} only the minimum.`}
        </li>
      </ol>
      <p className="mt-3 text-sm text-slate-600 dark:text-slate-400">Change the expected growth, savings rate, cushion or emergency fund in Plan settings. This is a guide, not financial advice.</p>
    </Card>
  );
}
