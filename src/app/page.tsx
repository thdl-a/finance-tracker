import Link from "next/link";
import { Suspense, type ReactNode } from "react";
import { requireProfile } from "@/server/profile-context";
import { loadPlan } from "@/services/plan";
import { loadSetupProgress } from "@/services/setup-progress";
import { isMustPayNote } from "@/core/stand-ins";
import { today } from "@/core/dates";
import { statementToEnter } from "@/core/statements";
import { loadOverview } from "@/services/overview";
import { addDays, formatDate } from "@/core/dates";
import { formatMoney } from "@/core/money";
import type { Plan, PlanView, RothOutlook } from "@/core/plan";
import { ButtonLink, Card, cx, Disclosure, Empty, PageHeader } from "@/components/ui";
import { PageSkeleton } from "@/components/page-skeleton";
import { DuesList, PeriodPlan } from "./_plan/period";
import type { PayFrom } from "@/components/mark-paid";
import { payFromOf } from "@/services/payments";
import { ZeroOffers } from "./_plan/zero-offers";
import { balanceStrip, STALE_DAYS, type StripItem } from "@/core/balance-strip";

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
  const [plan, overview] = await Promise.all([loadPlan(db, view, { birthYear: profile.birthYear }), loadOverview(db)]);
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
          <Link href="/plan-settings" className="rounded-md px-2 py-1.5 text-sm font-medium text-blue-800 underline hover:text-blue-950 dark:text-blue-300 dark:hover:text-blue-100">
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
      {/* Wide screens: the plan on the left, what needs attention beside it. Narrower: attention first. */}
      <div className="grid items-start gap-6 xl:has-[>[data-attention]]:grid-cols-[minmax(0,1fr)_20rem]">
        <Alerts plan={plan} progress={progress} closed={closed} />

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
        </div>
      </div>
    </>
  );
}

type Progress = Awaited<ReturnType<typeof loadSetupProgress>>;

/** Page-level alerts, most urgent first: money short now (red), 0% ending soon (amber), then setup and accuracy notes (blue). */
function Alerts({ plan, progress, closed }: { plan: Plan & { rothOutlook: RothOutlook | null }; progress: Progress; closed: { id: number; name: string; on: string }[] }) {
  const roth = plan.rothOutlook;
  const b = plan.beforeNextPay;
  const noSpending = plan.spending.source === "limits" || plan.spending.source === "none";
  const showSetup = !progress.complete && progress.nextStep;
  const toAdd = progress.stillToAdd.length;
  // Missing amounts the plan leaves out of Must pay: worth more than an accuracy note.
  const mustPayNotes = plan.notes.filter(isMustPayNote);
  const notes = plan.notes.filter((n) => !isMustPayNote(n));
  const notInMustPay = progress.stillToAdd.filter((f) => (f.kind === "loan" && f.field === "payment") || (f.kind === "recurring" && f.field === "amount"));
  if (!(b.until && b.shortCents > 0) && plan.flags.length === 0 && !roth && !showSetup && !toAdd && plan.notes.length === 0 && !noSpending && closed.length === 0) return null;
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
                <ButtonLink size="sm" href="/balances">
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
      <Link href="/balances" className="ml-auto rounded-md px-2 py-1.5 text-sm font-medium text-blue-800 underline hover:text-blue-950 dark:text-blue-300 dark:hover:text-blue-100">
        Update balances
      </Link>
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
