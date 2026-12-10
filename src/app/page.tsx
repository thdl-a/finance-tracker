import Link from "next/link";
import { Suspense } from "react";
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
      <div className="grid gap-6">
        <Alerts plan={plan} progress={progress} closed={closed} />

        <BeforeNextPay plan={plan} payFrom={payFrom} />

        {first && (
          <Card title={first.label}>
            <PeriodPlan p={first} view={view} payFrom={payFrom} />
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
    </>
  );
}

type Progress = Awaited<ReturnType<typeof loadSetupProgress>>;

/** Page-level alerts, most urgent first: money short now (red), 0% ending soon (amber), then setup and accuracy notes (blue). */
function Alerts({ plan, progress, closed }: { plan: Plan & { rothOutlook: RothOutlook | null }; progress: Progress; closed: { id: number; name: string; on: string }[] }) {
  const roth = plan.rothOutlook;
  const b = plan.beforeNextPay;
  const noSpending = plan.spending.source === "limits" || plan.spending.source === "none";
  const info = "rounded-xl border border-blue-200 bg-blue-50 px-4 py-3 text-sm text-blue-950 dark:border-blue-900 dark:bg-blue-950 dark:text-blue-100";
  const showSetup = !progress.complete && progress.nextStep;
  const toAdd = progress.stillToAdd.length;
  // Missing amounts the plan leaves out of Must pay: worth more than a blue note.
  const mustPayNotes = plan.notes.filter(isMustPayNote);
  const notes = plan.notes.filter((n) => !isMustPayNote(n));
  const notInMustPay = progress.stillToAdd.filter((f) => (f.kind === "loan" && f.field === "payment") || (f.kind === "recurring" && f.field === "amount"));
  if (!(b.until && b.shortCents > 0) && plan.flags.length === 0 && !roth && !showSetup && !toAdd && plan.notes.length === 0 && !noSpending && closed.length === 0) return null;
  return (
    <div className="grid gap-3">
      {b.until && b.shortCents > 0 && (
        <p role="alert" className="rounded-xl border border-rose-300 bg-rose-50 px-4 py-3 text-sm text-rose-900 dark:border-rose-800 dark:bg-rose-950 dark:text-rose-200">
          <span className="font-semibold">Checking has {formatMoney(b.checkingCents)} but {formatMoney(b.knownCents)} is due.</span> Move {formatMoney(b.shortCents)} from savings, or pay the minimum on a card for now.
        </p>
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
      {roth && (
        <p
          role="status"
          className={cx(
            "rounded-xl border px-4 py-3 text-sm",
            roth.shortCents > 0
              ? "border-amber-300 bg-amber-50 text-amber-950 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-100"
              : "border-green-300 bg-green-50 text-green-950 dark:border-green-800 dark:bg-green-950 dark:text-green-100",
          )}
        >
          <span className="font-semibold">
            {roth.taxYear} Roth IRA: {formatMoney(roth.contributedCents)} of {formatMoney(roth.limitCents)} so far.
          </span>{" "}
          {roth.shortCents > 0
            ? `Following this plan adds ${formatMoney(roth.plannedCents)} by ${formatDate(roth.deadline)}: ${formatMoney(roth.shortCents)} short. Cover the rest from savings or extra pay.`
            : `On track: this plan fills it on ${formatDate(roth.fullBy)}, before the ${formatDate(roth.deadline)} deadline.`}{" "}
          <Link className="underline" href="/retirement">
            Update what you&apos;ve put in
          </Link>
        </p>
      )}
      {showSetup && (
        <div className={cx(info, "flex flex-wrap items-center justify-between gap-3")}>
          <p>
            <span className="font-semibold">
              Finish setup ({progress.doneCount}/{progress.totalCount})
            </span>{" "}
            — the more you add, the more accurate this plan is.
            {toAdd > 0 && ` Plus ${toAdd} detail${toAdd === 1 ? "" : "s"} still to add.`}
          </p>
          <ButtonLink size="sm" href={`/setup?step=${progress.nextStep}`}>
            Continue setup
          </ButtonLink>
        </div>
      )}
      {closed.length > 0 && (
        <div role="status" className={cx(info, "flex flex-wrap items-center justify-between gap-3")}>
          <div>
            <p className="font-semibold">New card statement{closed.length === 1 ? "" : "s"} to enter</p>
            {closed.map((c) => (
              <p key={c.id}>
                {c.name} closed {formatDate(c.on)}.
              </p>
            ))}
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <Link className="underline" href="/import">
              Import spending
            </Link>
            <ButtonLink size="sm" href="/balances">
              Update balances
            </ButtonLink>
          </div>
        </div>
      )}
      {mustPayNotes.length > 0 && (
        <div role="status" className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-950 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-100">
          <div>
            <p className="font-semibold">Not in Must pay yet</p>
            {mustPayNotes.map((n) => (
              <p key={n}>{n}</p>
            ))}
          </div>
          <ButtonLink size="sm" variant="secondary" href={notInMustPay.length === 1 ? notInMustPay[0].href : "/setup?step=review"}>
            {notInMustPay.length === 1 ? "Add it" : "Add them"}
          </ButtonLink>
        </div>
      )}
      {!showSetup && toAdd > 0 && (
        <div className={cx(info, "flex flex-wrap items-center justify-between gap-3")}>
          <p>
            <span className="font-semibold">
              {toAdd} detail{toAdd === 1 ? "" : "s"} still to add
            </span>{" "}
            — things you left for later in setup.
          </p>
          <ButtonLink size="sm" variant="secondary" href="/setup?step=review">
            See what&apos;s left
          </ButtonLink>
        </div>
      )}
      {noSpending && (
        <p className={info}>
          Everyday spending is $0 until you log some or set a figure. <Link className="underline" href="/expenses">Add spending</Link> or <Link className="underline" href="/plan-settings">set your own figure</Link>.
        </p>
      )}
      {notes.length > 0 && (
        <div className={info}>
          <p className="font-semibold">To make this plan more accurate</p>
          <ul className="mt-1 list-disc space-y-1 pl-5">
            {notes.map((n) => (
              <li key={n}>{n}</li>
            ))}
          </ul>
        </div>
      )}
    </div>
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
