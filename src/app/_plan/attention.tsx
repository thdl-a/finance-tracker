import Link from "next/link";
import type { ReactNode } from "react";
import { ActivationToggle } from "@/components/activation-toggle";
import { ButtonLink, cx, Disclosure } from "@/components/ui";
import type { Alert } from "@/core/alerts";
import { categoryLabel } from "@/core/categories";
import { formatDate } from "@/core/dates";
import { formatMoney, formatPct } from "@/core/money";
import type { Plan, RothOutlook } from "@/core/plan";
import { isMustPayNote } from "@/core/stand-ins";
import type { loadDashboard } from "@/services/dashboard";
import type { loadSetupProgress } from "@/services/setup-progress";

type Tone = "urgent" | "warn" | "note" | "good";
interface Item {
  key: string;
  tone: Tone;
  body: ReactNode;
  action?: ReactNode;
}

/** Card reminders the plan already shows as due payments or 0% heads-ups: not repeated here. */
const PLAN_COVERS = new Set<Alert["kind"]>(["payment_due", "statement_due", "intro_apr_ending", "subscription_charge"]);
const ALERT_TONE = { critical: "urgent", warning: "warn", info: "note" } as const;
const RANK: Record<Tone, number> = { urgent: 0, warn: 1, note: 2, good: 3 };
const MARK: Record<Tone, string> = { urgent: "bg-rose-600", warn: "bg-amber-400", good: "bg-blue-500", note: "bg-slate-300 dark:bg-slate-600" };
/** Only this many urgent items show at once; the rest wait behind "Show more". */
const SHOWN = 3;

/** What needs attention, most urgent first: one short message and one action each. */
export function Attention({
  plan,
  progress,
  closed,
  standing,
}: {
  plan: Plan & { rothOutlook: RothOutlook | null };
  progress: Awaited<ReturnType<typeof loadSetupProgress>>;
  /** Cards whose statement closed and isn't entered yet. */
  closed: { id: number; name: string; on: string }[];
  standing: Pick<Awaited<ReturnType<typeof loadDashboard>>, "alerts" | "budgetAlerts">;
}) {
  const items = attentionItems(plan, progress, closed, standing).sort((a, b) => RANK[a.tone] - RANK[b.tone]);
  if (items.length === 0) return null;
  const first = items.filter((i) => RANK[i.tone] <= RANK.warn).slice(0, SHOWN);
  const shown = first.length > 0 ? first : items.slice(0, SHOWN);
  const more = items.filter((i) => !shown.includes(i));
  return (
    <section data-attention aria-labelledby="attention" className="rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900 xl:col-start-2 xl:row-span-2 xl:row-start-1">
      <h2 id="attention" className="border-b border-slate-200 px-5 py-3 text-lg font-semibold dark:border-slate-800">
        Needs attention
      </h2>
      <Notices items={shown} />
      {more.length > 0 && (
        <Disclosure className="border-t border-slate-100 px-5 py-2 dark:border-slate-800 [&>div]:-mx-5 [&>div]:mt-1" summary={`Show ${more.length} more`}>
          <Notices items={more} />
        </Disclosure>
      )}
    </section>
  );
}

function Notices({ items }: { items: Item[] }) {
  return (
    <ul className="divide-y divide-slate-100 dark:divide-slate-800">
      {items.map((i) => (
        <li key={i.key} className={cx("flex gap-3 px-5 py-3 text-sm", i.tone === "urgent" && "bg-rose-50 text-rose-900 dark:bg-rose-950 dark:text-rose-200")}>
          <span aria-hidden className={cx("mt-1.5 h-2.5 w-2.5 shrink-0 rounded-[2px]", MARK[i.tone])} />
          <div role={i.tone === "urgent" ? "alert" : i.tone === "warn" ? "status" : undefined} className="grid min-w-0 flex-1 gap-1 text-pretty">
            <div>{i.body}</div>
            {i.action && <div className="flex flex-wrap items-center gap-x-3 gap-y-1">{i.action}</div>}
          </div>
        </li>
      ))}
    </ul>
  );
}

const LINK = "inline-flex items-center font-medium underline underline-offset-2 pointer-coarse:min-h-11";
const Strong = ({ children }: { children: ReactNode }) => <span className="font-semibold">{children}</span>;

function attentionItems(
  plan: Plan & { rothOutlook: RothOutlook | null },
  progress: Awaited<ReturnType<typeof loadSetupProgress>>,
  closed: { id: number; name: string; on: string }[],
  standing: Pick<Awaited<ReturnType<typeof loadDashboard>>, "alerts" | "budgetAlerts">,
): Item[] {
  const items: Item[] = [];

  // 0% offers: the plan's own sentence, the same one Cards and Debt show.
  plan.flags.forEach((f, n) =>
    items.push({
      key: `zero-${n}`,
      tone: "warn",
      body: (
        <>
          <p className="font-semibold">0% ending soon</p>
          <p>{f}</p>
        </>
      ),
      action: (
        <a href="#zero-offers" className={LINK}>
          See the 0% offer
        </a>
      ),
    }),
  );

  // The employer match is the plan's first step, so it's here even when this paycheck can't pay for it.
  const m = plan.match;
  if (m) {
    const now = plan.periods[0]?.steps.find((s) => s.kind === "match");
    items.push({
      key: "match",
      tone: "warn",
      body: (
        <>
          <Strong>You&apos;re missing up to {formatMoney(m.missedAnnualCents)} a year from your employer.</Strong> Raise your 401(k) from {formatPct(m.currentPct)} to {formatPct(m.targetPct)}; it takes about{" "}
          {formatMoney(m.monthlyCostCents)} a month from your pay.
          {!now && " This paycheck is already used up by what's due, so start with the next one that has money left over."}
        </>
      ),
      action: (
        <Link className={LINK} href="/retirement">
          See your match
        </Link>
      ),
    });
  }

  for (const [i, a] of standing.alerts.filter((x) => !PLAN_COVERS.has(x.kind)).entries())
    items.push({
      key: `${a.kind}-${a.refId ?? i}`,
      tone: ALERT_TONE[a.severity],
      body: a.message,
      action: a.activation && (
        <>
          {a.activation.url ? (
            <a href={a.activation.url} target="_blank" rel="noopener noreferrer" className={LINK}>
              Activate on the card&apos;s site ↗
            </a>
          ) : (
            <Link href="/cards#rotating" className={LINK}>
              How to activate
            </Link>
          )}
          <ActivationToggle creditCardId={a.activation.creditCardId} startsOn={a.activation.startsOn} activated={false} label={a.activation.label} />
        </>
      ),
    });

  if (standing.budgetAlerts.length > 0)
    items.push({
      key: "budget",
      tone: standing.budgetAlerts.some((b) => b.over) ? "urgent" : "warn",
      body: standing.budgetAlerts.map((b) => (
        <p key={b.category}>
          {categoryLabel(b.category)}: {formatMoney(b.spentCents)} of {formatMoney(b.limitCents)} ({Math.round(b.ratio * 100)}%{b.over ? ", over" : ""})
        </p>
      )),
      action: (
        <Link className={LINK} href="/expenses?tab=limits">
          Spending limits
        </Link>
      ),
    });

  // Missing amounts the plan leaves out of Must pay: worth more than an accuracy note.
  const mustPayNotes = plan.notes.filter(isMustPayNote);
  const notInMustPay = progress.stillToAdd.filter((f) => (f.kind === "loan" && f.field === "payment") || (f.kind === "recurring" && f.field === "amount"));
  if (mustPayNotes.length > 0)
    items.push({
      key: "must-pay",
      tone: "warn",
      body: (
        <>
          <p className="font-semibold">Not in Must pay yet</p>
          {mustPayNotes.map((n) => (
            <p key={n}>{n}</p>
          ))}
        </>
      ),
      action: (
        <ButtonLink size="sm" variant="secondary" href={notInMustPay.length === 1 ? notInMustPay[0].href : "/setup?step=review"}>
          {notInMustPay.length === 1 ? "Add it" : "Add them"}
        </ButtonLink>
      ),
    });

  const roth = plan.rothOutlook;
  if (roth)
    items.push({
      key: "roth",
      tone: roth.shortCents > 0 ? "warn" : "good",
      body: (
        <>
          <Strong>
            {roth.taxYear} Roth IRA: {formatMoney(roth.contributedCents)} of {formatMoney(roth.limitCents)} so far.
          </Strong>{" "}
          {roth.shortCents > 0
            ? `This plan adds ${formatMoney(roth.plannedCents)} by ${formatDate(roth.deadline)}, so you'd be ${formatMoney(roth.shortCents)} under the limit.`
            : `This plan fills it on ${formatDate(roth.fullBy)}, before the ${formatDate(roth.deadline)} deadline.`}
        </>
      ),
      action: (
        <Link className={LINK} href="/retirement">
          Update what you&apos;ve put in
        </Link>
      ),
    });

  if (closed.length > 0)
    items.push({
      key: "statements",
      tone: "note",
      body: (
        <>
          <p className="font-semibold">New card statement{closed.length === 1 ? "" : "s"} to enter</p>
          {closed.map((c) => (
            <p key={c.id}>
              {c.name} closed {formatDate(c.on)}.
            </p>
          ))}
        </>
      ),
      action: (
        <>
          <ButtonLink size="sm" variant="secondary" href="/balances?edit=1">
            Update balances
          </ButtonLink>
          <Link className={LINK} href="/import">
            Import spending
          </Link>
        </>
      ),
    });

  // Details left empty, plus quick setup's steps for later (retirement, goals).
  const toAdd = progress.stillToAdd.length + progress.later.length;
  if (!progress.complete && progress.nextStep)
    items.push({
      key: "setup",
      tone: "note",
      body: (
        <>
          <Strong>
            Finish setup ({progress.doneCount}/{progress.totalCount})
          </Strong>
          . The more you add, the more accurate this plan is.
          {toAdd > 0 && ` Plus ${toAdd} detail${toAdd === 1 ? "" : "s"} still to add.`}
        </>
      ),
      action: (
        <ButtonLink size="sm" variant="secondary" href={`/setup?step=${progress.nextStep}`}>
          Continue setup
        </ButtonLink>
      ),
    });
  else if (toAdd > 0)
    items.push({
      key: "details",
      tone: "note",
      body: (
        <>
          <Strong>
            {toAdd} detail{toAdd === 1 ? "" : "s"} still to add
          </Strong>
          , left for later in setup.
        </>
      ),
      action: (
        <ButtonLink size="sm" variant="secondary" href="/setup?step=review">
          See what&apos;s left
        </ButtonLink>
      ),
    });

  if (plan.spending.source === "limits" || plan.spending.source === "none")
    items.push({
      key: "spending",
      tone: "note",
      body: "Everyday spending is $0 until you log some or set a figure.",
      action: (
        <>
          <Link className={LINK} href="/expenses">
            Add spending
          </Link>
          <Link className={LINK} href="/plan-settings">
            Set your own figure
          </Link>
        </>
      ),
    });

  const notes = plan.notes.filter((n) => !isMustPayNote(n));
  if (notes.length > 0)
    items.push({
      key: "notes",
      tone: "note",
      body: (
        <>
          <p className="font-semibold">To make this plan more accurate</p>
          <ul className="grid gap-1">
            {notes.map((n) => (
              <li key={n}>{n}</li>
            ))}
          </ul>
        </>
      ),
    });

  return items;
}
