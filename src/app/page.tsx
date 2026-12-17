import Link from "next/link";
import { Suspense, type ReactNode } from "react";
import { requireProfile } from "@/server/profile-context";
import { loadPlan } from "@/services/plan";
import { loadSetupProgress } from "@/services/setup-progress";
import { isMustPayNote } from "@/core/stand-ins";
import { today } from "@/core/dates";
import { statementToEnter } from "@/core/statements";
import { loadOverview } from "@/services/overview";
import { addDays, daysBetween, formatDate } from "@/core/dates";
import { formatMoney } from "@/core/money";
import { isPaidDue, type Plan, type PlanDue, type PlanView, type RothOutlook } from "@/core/plan";
import { ButtonLink, Card, cx, Disclosure, Empty, PageHeader } from "@/components/ui";
import { PageSkeleton } from "@/components/page-skeleton";
import { DuesList, PeriodPlan } from "./_plan/period";
import type { PayFrom } from "@/components/mark-paid";
import { payFromOf } from "@/services/payments";
import { ZeroOffers } from "./_plan/zero-offers";
import { balanceStrip, STALE_DAYS, type StripItem } from "@/core/balance-strip";
import { loadDashboard } from "@/services/dashboard";
import { loadHousing } from "@/services/housing";
import { categoryLabel } from "@/core/categories";
import type { Alert } from "@/core/alerts";
import { NetWorthChart } from "@/components/net-worth-chart";
import { ActivationToggle } from "@/components/activation-toggle";
import { CreditScore } from "./_plan/credit-score";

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
        "inline-flex items-center rounded-md px-3 py-1.5 pointer-coarse:min-h-11 text-sm font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600/40",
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
  const [plan, overview, standing, housing] = await Promise.all([loadPlan(db, view, { birthYear: profile.birthYear }), loadOverview(db), loadDashboard(db), loadHousing(db)]);
  const progress = await loadSetupProgress(db, overview);
  const now = today();
  const closed = overview.cards.flatMap((c) => {
    const on = statementToEnter(c, now);
    return on ? [{ id: c.id, name: `${c.account.name} ••${c.last4}`, on }] : [];
  });

  const header = (
    <PageHeader
      title="Dashboard"
      subtitle={view === "paycheck" ? "What to do with each paycheck, in order. It updates whenever you change a balance or a bill." : "What to do each month, in order. It updates whenever you change a balance or a bill."}
      actions={
        <>
          <Link href="/plan-settings" className="-ml-2 inline-flex items-center rounded-md px-2 py-1.5 pointer-coarse:min-h-11 text-sm font-medium text-blue-800 underline hover:text-blue-950 dark:text-blue-300 dark:hover:text-blue-100">
            How it works &amp; settings
          </Link>
          <ViewToggle view={view} />
        </>
      }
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

  const payFrom = payFromOf(overview, now);
  const [first, ...rest] = plan.periods;
  return (
    <>
      {header}
      <BalanceStrip items={balanceStrip(overview.accounts, now)} />
      {/* The next payment leads on every screen size, above the attention panel. */}
      <NextUp dues={[...plan.beforeNextPay.dues, ...(first?.dues ?? [])]} now={now} />
      {/* Wide screens: the plan on the left, what needs attention beside it. Narrower: attention first. */}
      <div className="grid items-start gap-6 xl:has-[>[data-attention]]:grid-cols-[minmax(0,1fr)_20rem]">
        <Alerts plan={plan} progress={progress} closed={closed} cardAlerts={standing.alerts.filter((a) => !PLAN_COVERS.has(a.kind))} budgetAlerts={standing.budgetAlerts} />

        <div className="grid min-w-0 gap-6 xl:col-start-1 xl:row-start-1">
          <BeforeNextPay plan={plan} payFrom={payFrom} />

          {first && (
            <section className="rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
              <PeriodPlan title={first.label} p={first} view={view} payFrom={payFrom} />
            </section>
          )}

          {rest.length > 0 && (
            <section aria-labelledby="later" className="grid gap-3">
              <h2 id="later" className="text-lg font-semibold">
                {view === "paycheck" ? "Next paychecks" : "Next months"}
              </h2>
              {rest.map((p) => (
                <div key={p.key} className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
                  <Disclosure
                    className="[&>summary]:flex"
                    summary={
                      <span className="flex flex-1 flex-wrap items-baseline justify-between gap-x-4">
                        <span className="text-base font-semibold">{p.label}</span>
                        <span className={cx("font-normal tabular-nums", p.spareCents < 0 ? "text-rose-700 dark:text-rose-300" : "text-slate-600 dark:text-slate-400")}>
                          {formatMoney(p.incomeCents)} in, {p.spareCents < 0 ? `${formatMoney(-p.spareCents)} short` : `${formatMoney(p.spareCents)} left over`}
                        </span>
                      </span>
                    }
                  >
                    <PeriodPlan p={p} view={view} payFrom={payFrom} />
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

          <WhereYouStand d={standing} housing={housing} />
          <CreditScore db={db} />
          {standing.netWorthSeries.length >= 2 && (
            <Card title="Net worth over time">
              <NetWorthChart data={standing.netWorthSeries} />
            </Card>
          )}
        </div>
      </div>
    </>
  );
}

type Progress = Awaited<ReturnType<typeof loadSetupProgress>>;

/** Page-level alerts, most urgent first: money short now (red), 0% ending soon (amber), then setup and accuracy notes (blue). */
function Alerts({
  plan,
  progress,
  closed,
  cardAlerts,
  budgetAlerts,
}: {
  plan: Plan & { rothOutlook: RothOutlook | null };
  progress: Progress;
  closed: { id: number; name: string; on: string }[];
  cardAlerts: Alert[];
  budgetAlerts: Standing["budgetAlerts"];
}) {
  const roth = plan.rothOutlook;
  const b = plan.beforeNextPay;
  const noSpending = plan.spending.source === "limits" || plan.spending.source === "none";
  const showSetup = !progress.complete && progress.nextStep;
  const toAdd = progress.stillToAdd.length;
  // Missing amounts the plan leaves out of Must pay: worth more than an accuracy note.
  const mustPayNotes = plan.notes.filter(isMustPayNote);
  const notes = plan.notes.filter((n) => !isMustPayNote(n));
  const notInMustPay = progress.stillToAdd.filter((f) => (f.kind === "loan" && f.field === "payment") || (f.kind === "recurring" && f.field === "amount"));
  if (!(b.until && b.shortCents > 0) && plan.flags.length === 0 && !roth && !showSetup && !toAdd && plan.notes.length === 0 && !noSpending && closed.length === 0 && cardAlerts.length === 0 && budgetAlerts.length === 0) return null;
  return (
    <section data-attention aria-labelledby="attention" className="rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900 xl:col-start-2 xl:row-start-1">
      <h2 id="attention" className="border-b border-slate-200 px-5 py-3 text-lg font-semibold dark:border-slate-800">
        Needs attention
      </h2>
      <div className="divide-y divide-slate-100 dark:divide-slate-800">
        {b.until && b.shortCents > 0 && (
          <Notice tone="urgent" role="alert">
            <span className="font-semibold">Checking has {formatMoney(b.checkingCents)} but {formatMoney(b.knownCents)} is due.</span> Move {formatMoney(b.shortCents)} from savings, or pay the minimum on a card for now.
          </Notice>
        )}
        {plan.flags.length > 0 && (
          <Notice tone="warn" role="status">
            <p className="font-semibold">0% ending soon</p>
            {plan.flags.map((f) => (
              <p key={f}>{f}</p>
            ))}
          </Notice>
        )}
        {roth && (
          <Notice tone={roth.shortCents > 0 ? "warn" : "good"} role="status">
            <span className="font-semibold">
              {roth.taxYear} Roth IRA: {formatMoney(roth.contributedCents)} of {formatMoney(roth.limitCents)} so far.
            </span>{" "}
            {roth.shortCents > 0
              ? `Following this plan adds ${formatMoney(roth.plannedCents)} by ${formatDate(roth.deadline)}: ${formatMoney(roth.shortCents)} short. Cover the rest from savings or extra pay.`
              : `On track: this plan fills it on ${formatDate(roth.fullBy)}, before the ${formatDate(roth.deadline)} deadline.`}{" "}
            <Link className="underline" href="/retirement">
              Update what you&apos;ve put in
            </Link>
          </Notice>
        )}
        {cardAlerts.map((a, i) => (
          <Notice key={`${a.kind}-${a.refId ?? i}`} tone={ALERT_TONE[a.severity]} role="status">
            {a.message}
            {a.activation && (
              <span className="mt-2 flex flex-wrap items-center gap-2">
                {a.activation.url ? (
                  <a href={a.activation.url} target="_blank" rel="noopener noreferrer" className="font-medium underline">
                    Activate on the card&apos;s site ↗
                  </a>
                ) : (
                  <Link href="/cards#rotating" className="font-medium underline">
                    How to activate
                  </Link>
                )}
                <ActivationToggle creditCardId={a.activation.creditCardId} startsOn={a.activation.startsOn} activated={false} label={a.activation.label} />
              </span>
            )}
          </Notice>
        ))}
        {budgetAlerts.length > 0 && (
          <Notice
            tone={budgetAlerts.some((b) => b.over) ? "urgent" : "warn"}
            role="status"
            action={
              <Link className="underline" href="/expenses?tab=limits">
                Spending limits
              </Link>
            }
          >
            {budgetAlerts.map((b) => (
              <p key={b.category}>
                {categoryLabel(b.category)}: {formatMoney(b.spentCents)} of {formatMoney(b.limitCents)} ({Math.round(b.ratio * 100)}%{b.over ? ", over" : ""})
              </p>
            ))}
          </Notice>
        )}
        {mustPayNotes.length > 0 && (
          <Notice
            tone="warn"
            role="status"
            action={
              <ButtonLink size="sm" variant="secondary" href={notInMustPay.length === 1 ? notInMustPay[0].href : "/setup?step=review"}>
                {notInMustPay.length === 1 ? "Add it" : "Add them"}
              </ButtonLink>
            }
          >
            <p className="font-semibold">Not in Must pay yet</p>
            {mustPayNotes.map((n) => (
              <p key={n}>{n}</p>
            ))}
          </Notice>
        )}
        {closed.length > 0 && (
          <Notice
            role="status"
            action={
              <div className="flex flex-wrap items-center gap-3">
                <Link className="underline" href="/import">
                  Import spending
                </Link>
                <ButtonLink size="sm" href="/balances?edit=1">
                  Update balances
                </ButtonLink>
              </div>
            }
          >
            <p className="font-semibold">New card statement{closed.length === 1 ? "" : "s"} to enter</p>
            {closed.map((c) => (
              <p key={c.id}>
                {c.name} closed {formatDate(c.on)}.
              </p>
            ))}
          </Notice>
        )}
        {showSetup && (
          <Notice
            action={
              <ButtonLink size="sm" href={`/setup?step=${progress.nextStep}`}>
                Continue setup
              </ButtonLink>
            }
          >
            <span className="font-semibold">
              Finish setup ({progress.doneCount}/{progress.totalCount})
            </span>
            . The more you add, the more accurate this plan is.
            {toAdd > 0 && ` Plus ${toAdd} detail${toAdd === 1 ? "" : "s"} still to add.`}
          </Notice>
        )}
        {!showSetup && toAdd > 0 && (
          <Notice
            action={
              <ButtonLink size="sm" variant="secondary" href="/setup?step=review">
                See what&apos;s left
              </ButtonLink>
            }
          >
            <span className="font-semibold">
              {toAdd} detail{toAdd === 1 ? "" : "s"} still to add
            </span>
            , left for later in setup.
          </Notice>
        )}
        {noSpending && (
          <Notice>
            Everyday spending is $0 until you log some or set a figure. <Link className="underline" href="/expenses">Add spending</Link> or <Link className="underline" href="/plan-settings">set your own figure</Link>.
          </Notice>
        )}
        {notes.length > 0 && (
          <Notice>
            <p className="font-semibold">To make this plan more accurate</p>
            {notes.map((n) => (
              <p key={n}>{n}</p>
            ))}
          </Notice>
        )}
      </div>
    </section>
  );
}

type Standing = Awaited<ReturnType<typeof loadDashboard>>;

/** Card reminders the plan already shows as due payments or 0% heads-ups: not repeated here. */
const PLAN_COVERS = new Set<Alert["kind"]>(["payment_due", "statement_due", "intro_apr_ending", "subscription_charge"]);
const ALERT_TONE = { critical: "urgent", warning: "warn", info: "note" } as const;

/** Net worth, debt and credit use: the slower-moving numbers, below the plan. */
function WhereYouStand({ d, housing }: { d: Standing; housing: Awaited<ReturnType<typeof loadHousing>> }) {
  if (d.isEmpty) return null;
  const stat = (label: string, value: string, hint: string) => (
    <div className="min-w-0">
      <dt className="text-sm text-slate-600 dark:text-slate-400">{label}</dt>
      <dd className="figure text-2xl font-semibold tabular-nums">{value}</dd>
      <dd className="text-sm text-slate-600 dark:text-slate-400">{hint}</dd>
    </div>
  );
  const loans = d.loanCount;
  return (
    <Card title="Where you stand">
      <dl className="grid gap-x-8 gap-y-4 sm:grid-cols-3">
        {stat("Net worth", formatMoney(d.netWorth.netWorthCents), `${formatMoney(d.netWorth.assetsCents)} in assets`)}
        {stat("Total debt", formatMoney(d.netWorth.liabilitiesCents), `${d.cards.length} card${d.cards.length === 1 ? "" : "s"} · ${loans} loan${loans === 1 ? "" : "s"}`)}
        {stat("Credit used", `${Math.round(d.utilization.overall * 100)}%`, `${formatMoney(d.utilization.totalBalanceCents)} of ${formatMoney(d.utilization.totalLimitCents)}; under 30% helps your score`)}
      </dl>
      {(housing || d.thisQuarter.length > 0) && (
        <div className="mt-4 grid gap-1 border-t border-slate-100 pt-4 text-sm dark:border-slate-800">
          {housing && (
            <p className={housing.pctOfTakeHome != null && housing.pctOfTakeHome > 0.3 ? "text-amber-800 dark:text-amber-300" : undefined}>
              Housing: {formatMoney(housing.monthlyCostCents)} a month
              {housing.pctOfTakeHome != null && ` · ${Math.round(housing.pctOfTakeHome * 100)}% of take-home`}
              {housing.leaseDaysLeft != null &&
                housing.leaseDaysLeft <= 60 &&
                ` · ${housing.leaseDaysLeft >= 0 ? `lease ends in ${housing.leaseDaysLeft} day${housing.leaseDaysLeft === 1 ? "" : "s"}` : "lease has ended"}`}
            </p>
          )}
          {d.thisQuarter.map((q) => (
            <p key={q.cardName}>
              5% this season on {q.cardName}: {q.categories.join(", ")}{" "}
              {q.activated ? (
                <span className="text-green-800 dark:text-green-300">· activated</span>
              ) : (
                <Link href="/cards#rotating" className="text-amber-800 underline dark:text-amber-300">
                  · turn it on{q.activateBy ? ` by ${formatDate(q.activateBy)}` : ""}
                </Link>
              )}
            </p>
          ))}
        </div>
      )}
    </Card>
  );
}

const NOTICE_MARK = { urgent: "bg-rose-600", warn: "bg-amber-400", good: "bg-blue-500", note: "bg-slate-300 dark:bg-slate-600" };

/** One row under "Needs attention": a mark showing how urgent it is, the message, and its button. */
function Notice({ tone = "note", role, action, children }: { tone?: keyof typeof NOTICE_MARK; role?: "alert" | "status"; action?: ReactNode; children: ReactNode }) {
  return (
    <div role={role} className={cx("flex flex-wrap items-center justify-between gap-3 px-5 py-3 text-sm", tone === "urgent" && "bg-rose-50 text-rose-900 dark:bg-rose-950 dark:text-rose-200")}>
      <div className="flex min-w-0 flex-1 basis-72 gap-3">
        <span aria-hidden className={cx("mt-1.5 h-2.5 w-2.5 shrink-0 rounded-[2px]", NOTICE_MARK[tone])} />
        <div className="min-w-0">{children}</div>
      </div>
      {action}
    </div>
  );
}

/** What's in checking and savings and what's owed on cards right now, and how fresh each figure is. */
function BalanceStrip({ items }: { items: StripItem[] }) {
  if (items.length === 0) return null;
  return (
    <section aria-label="Balances" className="mb-6 flex flex-wrap items-center gap-x-8 gap-y-3 rounded-xl border border-slate-200 bg-white px-4 py-3 dark:border-slate-800 dark:bg-slate-900">
      <dl className="flex flex-wrap items-end gap-x-8 gap-y-3">
        {items.map((i) => (
          <div key={i.key} className="min-w-0">
            <dt className="text-sm text-slate-600 dark:text-slate-400">
              {i.label}
              {i.accounts > 1 && <span> ({i.accounts} accounts)</span>}
            </dt>
            <dd className="text-xl font-semibold tabular-nums text-slate-900 dark:text-slate-100">{formatMoney(i.cents)}</dd>
            <dd
              className={cx("text-sm", i.stale ? "text-amber-800 dark:text-amber-300" : "text-slate-600 dark:text-slate-400")}
              title={i.stale ? `At least one balance here is missing or more than ${STALE_DAYS} days old.` : undefined}
            >
              {i.freshness}
            </dd>
          </div>
        ))}
      </dl>
      <Link href="/balances?edit=1" className="ml-auto inline-flex items-center rounded-md px-2 py-1.5 pointer-coarse:min-h-11 text-sm font-medium text-blue-800 underline hover:text-blue-950 dark:text-blue-300 dark:hover:text-blue-100">
        Update balances
      </Link>
    </section>
  );
}

/** "today", "tomorrow", "in 3 days, Dec 16"; past dates read "was due Dec 12". */
function whenDue(date: string, now: string) {
  const days = daysBetween(now, date);
  if (days < 0) return `was due ${formatDate(date, { year: false })}`;
  if (days === 0) return "due today";
  if (days === 1) return "due tomorrow";
  return `due in ${days} days, ${formatDate(date, { year: false })}`;
}

/** The page's lead: the next unpaid payment(s) by date, so the first thing read is the first thing to do. */
function NextUp({ dues, now }: { dues: PlanDue[]; now: string }) {
  const open = dues.filter((d) => !isPaidDue(d)).sort((a, b) => a.date.localeCompare(b.date));
  if (open.length === 0) return null;
  const date = open[0].date;
  const group = open.filter((d) => d.date === date);
  const later = open.slice(group.length);
  const names = group.length === 1 ? group[0].name : group.length === 2 ? `${group[0].name} and ${group[1].name}` : `${group[0].name} and ${group.length - 1} more`;
  const known = group.every((d) => d.amountCents != null);
  const total = group.reduce((sum, d) => sum + (d.amountCents ?? 0), 0);
  return (
    <section aria-labelledby="next-up" className="mb-6 grid max-w-3xl gap-1">
      <h2 id="next-up" className="text-2xl font-semibold text-balance sm:text-3xl">
        <span className="text-slate-600 dark:text-slate-400">Next:</span> {names}
        {known && (
          <>
            , <span className="figure tabular-nums">{formatMoney(total)}</span>
          </>
        )}
        , {whenDue(date, now)}
      </h2>
      {later.length > 0 && (
        <p className="text-sm text-slate-600 dark:text-slate-400">
          Then {later.length} more by {formatDate(later[later.length - 1].date, { year: false })}. All listed below.
        </p>
      )}
    </section>
  );
}

function BeforeNextPay({ plan, payFrom }: { plan: Plan; payFrom: PayFrom }) {
  const b = plan.beforeNextPay;
  if (!b.until) return null;
  const hasSomething = b.dues.length > 0 || b.moveToSavingsCents > 0;
  return (
    <Card title={`Now – ${formatDate(addDays(b.until, -1), { year: false })}: paid from checking`}>
      <DuesList dues={b.dues} empty="Nothing with a due date in this stretch." payFrom={payFrom} />
      {b.moveToSavingsCents > 0 && (
        <p className="mt-3 rounded-lg bg-green-50 px-3 py-2 text-sm text-green-900 dark:bg-green-950 dark:text-green-200">
          Checking has more than you need. Move <strong>{formatMoney(b.moveToSavingsCents)}</strong> to savings. That still leaves your {formatMoney(plan.cushion.targetCents)} cushion and what&apos;s due above.
        </p>
      )}
      {hasSomething && b.shortCents === 0 && <p className="mt-2 text-sm text-slate-600 dark:text-slate-400">Paid from what&apos;s in checking now ({formatMoney(b.checkingCents)}).</p>}
    </Card>
  );
}
