import { isPaidDue, type PlanDue, type PlanLine, type PlanPeriod, type PlanStep } from "@/core/plan";
import { addDays, formatDate } from "@/core/dates";
import { formatMoney } from "@/core/money";
import { cx, Disclosure } from "@/components/ui";
import { MarkPaid, type PayFrom } from "@/components/mark-paid";

const KIND_LABEL: Record<PlanDue["kind"], string> = { card: "Card", loan: "Loan", bill: "Bill" };
const ITEM_NOUN: Record<string, [string, string]> = { bills: ["bill", "bills"], cards: ["card", "cards"], loans: ["loan", "loans"], minimums: ["debt", "debts"] };

/** What's required and what's the plan's advice, for a 0% payoff: "Only $25.00 is required." */
export function payoffWhy(d: PlanDue): string {
  const min = d.minimumCents ?? 0;
  if (min <= 0 || d.amountCents == null || min >= d.amountCents) return "It's the last of your 0% balance, paid before interest starts.";
  return `The card only requires ${formatMoney(min)}. The rest is your plan clearing the 0% balance before interest starts.`;
}

/**
 * Dated payments: "Dec 15 · Chase Freedom · Autopay · $820.00". Long notes sit in a closed "Details"
 * under the row. With `payFrom`, each one not yet paid has "Mark paid"; a paid one shows "Paid ✓".
 */
export function DuesList({
  dues,
  empty,
  checkingOnly,
  payFrom,
}: {
  dues: PlanDue[];
  empty?: string;
  /** Show only the part paid from checking (amount minus what comes from a savings set-aside). */
  checkingOnly?: boolean;
  payFrom?: PayFrom;
}) {
  if (dues.length === 0) return <p className="text-sm text-slate-600 dark:text-slate-400">{empty ?? "Nothing with a due date in this stretch."}</p>;
  return (
    <ul className="divide-y divide-slate-100 dark:divide-slate-800">
      {dues.map((d, i) => {
        const hasMore = Boolean(d.detail) || Boolean(d.fromSavingsCents);
        const paid = isPaidDue(d);
        const canMark = !!payFrom && !!d.ref && !paid;
        return (
          <li key={`${d.date}-${d.name}-${i}`} className="py-2">
            <div className="flex items-baseline gap-x-3">
              <span className="w-14 shrink-0 text-sm font-medium tabular-nums text-slate-700 dark:text-slate-300">{formatDate(d.date, { year: false })}</span>
              <span className="min-w-0 flex-1">
                <span className="font-medium">{d.name}</span>
                {d.autopay != null && (
                  <span
                    className={cx(
                      "ml-2 whitespace-nowrap rounded px-1.5 py-0.5 text-xs font-medium",
                      d.autopay ? "bg-green-100 text-green-900 dark:bg-green-950 dark:text-green-200" : "bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300",
                    )}
                  >
                    {d.autopay ? "Autopay" : d.payoff ? "0% payoff" : "You pay"}
                  </span>
                )}
              </span>
              <span className="shrink-0 whitespace-nowrap text-right font-medium tabular-nums">
                {paid ? (
                  <span className="text-green-800 dark:text-green-300">
                    Paid ✓ <span className="text-sm font-normal">{formatMoney(d.paidCents ?? 0)}</span>
                  </span>
                ) : d.amountCents == null ? (
                  <span className="text-sm font-normal text-slate-600 dark:text-slate-400">statement amount</span>
                ) : (
                  <>
                    {d.estimated && <span className="text-sm font-normal text-slate-600 dark:text-slate-400">about </span>}
                    {formatMoney(checkingOnly ? d.amountCents - (d.fromSavingsCents ?? 0) : d.amountCents)}
                    {d.paidCents ? <span className="block text-sm font-normal text-slate-600 dark:text-slate-400">left · {formatMoney(d.paidCents)} paid</span> : null}
                  </>
                )}
              </span>
            </div>
            {d.payoff && !paid && <p className="ml-[4.25rem] text-sm text-slate-700 dark:text-slate-300">{payoffWhy(d)} Autopay won&apos;t send this: make the payment yourself.</p>}
            {canMark && (
              <div className="ml-[4.25rem] mt-1">
                <MarkPaid itemRef={d.ref!} name={d.name} dueOn={d.date} amountCents={d.amountCents} payFrom={payFrom!} inline quiet={d.autopay === true} />
              </div>
            )}
            {hasMore && (
              <Disclosure className="ml-[4.25rem]" summary="Details">
                <div className="space-y-1 text-sm text-slate-600 dark:text-slate-400">
                  {d.detail && (
                    <p>
                      {KIND_LABEL[d.kind]} · {d.detail}
                    </p>
                  )}
                  {d.fromSavingsCents ? (
                    <p>
                      {checkingOnly ? `Total ${formatMoney(d.amountCents ?? 0)}: ` : ""}
                      {formatMoney(d.fromSavingsCents)} from your set-aside in savings, {formatMoney(Math.max(0, (d.amountCents ?? 0) - d.fromSavingsCents))} from checking.
                    </p>
                  ) : null}
                </div>
              </Disclosure>
            )}
          </li>
        );
      })}
    </ul>
  );
}

/** A step's colour on the money strip and its number: darkest first, lightest last. */
function stepColors(i: number, count: number) {
  const t = count > 1 ? i / (count - 1) : 0;
  return { background: `color-mix(in oklab, var(--tape-from) ${Math.round((1 - t) * 100)}%, var(--tape-to))`, color: t < 0.4 ? "var(--tape-ink)" : "#072119" };
}

/** Where this pay goes, in proportion: must-pay first, then each numbered step. The list below says the same in words. */
function MoneyStrip({ p }: { p: PlanPeriod }) {
  return (
    <div aria-hidden className="flex h-9 gap-0.5 overflow-hidden rounded-md bg-slate-100 text-xs font-bold dark:bg-slate-800">
      {p.fixedCents > 0 && (
        <div className="flex min-w-0 items-center overflow-hidden whitespace-nowrap bg-[var(--tape-fixed)] text-white dark:text-slate-950" style={{ flex: `${p.fixedCents} 1 0%` }}>
          {p.fixedCents / p.incomeCents > 0.2 && <span className="px-2">Must pay</span>}
        </div>
      )}
      {p.steps.map((s, i) => (
        <div key={s.key} className="flex min-w-5 items-center justify-center" style={{ flex: `${s.amountCents} 1 0%`, ...stepColors(i, p.steps.length) }}>
          {i + 1}
        </div>
      ))}
    </div>
  );
}

/** When must-pays are more than this pay: how much of them it covers, and the part it doesn't. */
function ShortStrip({ p }: { p: PlanPeriod }) {
  return (
    <div aria-hidden className="flex h-9 gap-0.5 overflow-hidden rounded-md text-xs font-bold">
      <div className="flex min-w-0 items-center overflow-hidden whitespace-nowrap bg-[var(--tape-fixed)] text-white dark:text-slate-950" style={{ flex: `${p.incomeCents} 1 0%` }}>
        <span className="px-2">This pay</span>
      </div>
      <div
        className={cx(
          "flex min-w-24 items-center justify-center overflow-hidden whitespace-nowrap rounded-r-md border-2 border-dashed",
          p.uncovered ? "border-rose-600 text-rose-800 dark:border-rose-400 dark:text-rose-200" : "border-slate-500 text-slate-800 dark:border-slate-400 dark:text-slate-200",
        )}
        style={{ flex: `${-p.spareCents} 1 0%` }}
      >
        <span className="px-2">{p.uncovered ? "Short" : "Checking"}</span>
      </div>
    </div>
  );
}

function Line({ n, line, tone, color, leftCents }: { n?: number; line: PlanLine | PlanStep; tone: "fixed" | "step"; color?: React.CSSProperties; leftCents?: number }) {
  const payroll = "payroll" in line && line.payroll;
  const fromSplit = "fromSplitCents" in line && (line.fromSplitCents ?? 0) > 0;
  return (
    <li className="flex gap-3 py-2.5">
      {tone === "step" && (
        <span aria-hidden className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-sm text-xs font-bold" style={color}>
          {n}
        </span>
      )}
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-baseline justify-between gap-x-4">
          <span className="font-medium">
            {line.label}
            {payroll && <span className="ml-2 rounded bg-amber-100 px-1.5 py-0.5 text-xs font-medium text-amber-900 dark:bg-amber-900 dark:text-amber-100">at work</span>}
            {fromSplit && <span className="ml-2 whitespace-nowrap rounded bg-blue-100 px-1.5 py-0.5 text-xs font-medium text-blue-900 dark:bg-blue-900 dark:text-blue-100">direct deposit</span>}
          </span>
          <span className="figure text-lg font-semibold tabular-nums">{formatMoney(line.amountCents)}</span>
        </div>
        {line.detail && <p className="mt-0.5 text-sm text-slate-600 dark:text-slate-400">{line.detail}</p>}
        {leftCents != null && <p className="mt-1 text-right text-sm tabular-nums text-slate-500 dark:text-slate-400">{formatMoney(leftCents)} left</p>}
        {"items" in line && line.items && line.items.length > 0 && (
          <Disclosure className="mt-1" summary={`See all ${line.items.length} ${ITEM_NOUN[line.key]?.[line.items.length === 1 ? 0 : 1] ?? "items"}`}>
            <ul className="divide-y divide-slate-100 rounded-lg border border-slate-100 px-3 text-sm dark:divide-slate-800 dark:border-slate-800">
              {line.items.map((it, i) => (
                <li key={`${it.label}-${i}`} className="flex flex-wrap items-baseline justify-between gap-x-4 py-1.5">
                  <span className="min-w-0">
                    <span className="font-medium">{it.label}</span>
                    {it.detail && <span className="ml-2 text-slate-600 dark:text-slate-400">{it.detail}</span>}
                  </span>
                  <span className="tabular-nums">{formatMoney(it.amountCents)}</span>
                </li>
              ))}
            </ul>
          </Disclosure>
        )}
      </div>
    </li>
  );
}

/** "Dec 11 – Dec 23": the days a period covers. */
export function periodRange(p: { start: string; end: string }) {
  return `${formatDate(p.start, { year: false })} – ${formatDate(addDays(p.end, -1), { year: false })}`;
}

/** Must-pay lines with no date: everything in p.fixed except the dated category lines, plus undated bill items. */
function undatedMustPay(p: PlanPeriod) {
  const rows: { key: string; label: string; detail?: string; explain?: string; amountCents: number }[] = [];
  for (const f of p.fixed) {
    if (f.key === "cards" || f.key === "loans") continue;
    if (f.key === "bills") {
      for (const [i, it] of (f.items ?? []).entries()) if (!it.detail?.startsWith("due ")) rows.push({ key: `bills-${i}`, label: it.label, detail: it.detail, amountCents: it.amountCents });
      continue;
    }
    rows.push({ key: f.key, label: f.label, detail: f.detail, explain: f.explain, amountCents: f.amountCents });
  }
  return rows;
}

/** One paycheck (or month): money in, what's covered first, then where the rest goes, and what's due. With `title`, drawn as a pay stub. */
export function PeriodPlan({
  p,
  view,
  payFrom,
  title,
  duesNow = 0,
  nextNeedsCents = 0,
}: {
  p: PlanPeriod;
  view: "paycheck" | "month";
  payFrom?: PayFrom;
  title?: string;
  /** What's due before this pay arrives, shown in its own card and not counted here. */
  duesNow?: number;
  /** How much more the next paycheck (or month) needs than its own pay. */
  nextNeedsCents?: number;
}) {
  const mustRows = undatedMustPay(p);
  const takeHome = (
    <>
      {view === "paycheck" ? "Take-home pay" : "Take-home pay this month"}
      {p.incomeParts.length > 1 && ` (${p.incomeParts.map((x) => `${x.name} ${formatDate(x.date, { year: false })}`).join(", ")})`}
    </>
  );
  // What remains of this pay after each step, like a cheque register.
  const leftAfter = p.steps.map((_, i) => p.spareCents - p.steps.slice(0, i + 1).reduce((sum, x) => sum + x.amountCents, 0));
  const body = (
    <div className="grid gap-5">
      <div>
        {!title && (
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <p className="text-sm text-slate-600 dark:text-slate-400">{takeHome}</p>
            <p className="figure text-2xl font-semibold tabular-nums">{formatMoney(p.incomeCents)}</p>
          </div>
        )}
        {p.incomeParts
          .filter((x) => x.note)
          .map((x) => (
            <p key={`${x.name}-${x.scheduled}`} className="mb-2 text-sm text-amber-800 dark:text-amber-300">
              {x.name}: {x.note}
              {x.amountCents !== x.regularCents && ` (usually ${formatMoney(x.regularCents)})`}.
            </p>
          ))}
        {p.incomeCents > 0 &&
          (p.spareCents < 0 ? (
            <div className="mt-2">
              <ShortStrip p={p} />
            </div>
          ) : (
            <div className="mt-2">
              <MoneyStrip p={p} />
              {p.steps.length > 0 && <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">The numbers match the steps below.</p>}
            </div>
          ))}
        {/* Must pay leads: it's what this pay has to cover. Left over follows, quieter. */}
        <div className="mt-3 flex flex-wrap items-end justify-between gap-x-6 gap-y-2 tabular-nums">
          <p>
            <span className="block text-sm text-slate-600 dark:text-slate-400">Must pay</span>
            <span className={cx("figure font-bold leading-tight", title ? "text-3xl" : "text-xl")}>{formatMoney(p.fixedCents)}</span>
          </p>
          {p.spareCents < 0 ? (
            <p className={cx("text-right", p.uncovered && "text-rose-700 dark:text-rose-300")}>
              <span className={cx("block text-sm", !p.uncovered && "text-slate-600 dark:text-slate-400")}>{p.uncovered ? "Short" : "More than this pay"}</span>
              <span className={cx("figure font-bold leading-tight", title ? "text-3xl" : "text-xl")}>{formatMoney(-p.spareCents)}</span>
            </p>
          ) : (
            <p className="text-right">
              <span className="block text-sm text-slate-600 dark:text-slate-400">Left over</span>
              <span className={cx("figure font-semibold leading-tight", title ? "text-xl" : "text-lg")}>{formatMoney(p.spareCents)}</span>
            </p>
          )}
        </div>
        {p.toSavingsCents > 0 && (
          <p className="mt-1 text-sm text-slate-700 dark:text-slate-300">
            {formatMoney(p.toSavingsCents)} of this pay is deposited straight into {p.savingsTo.join(" and ") || "savings"}.
          </p>
        )}
        {!title && <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">Covers {periodRange(p)}</p>}
      </div>

      {p.moveFromSavingsCents > 0 && (
        <p role="alert" className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-950 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-100">
          Only {formatMoney(p.incomeCents - p.toSavingsCents)} of this pay lands in checking, but Must pay is {formatMoney(p.fixedCents)}. Move {formatMoney(p.moveFromSavingsCents)} from{" "}
          {p.savingsTo.join(" or ") || "savings"} to checking before the due dates, or send less to savings with your payroll.
        </p>
      )}

      {p.spareCents < 0 && (
        <p
          role={p.uncovered ? "alert" : undefined}
          className={cx(
            "rounded-lg border px-3 py-2 text-sm",
            p.uncovered
              ? "border-rose-300 bg-rose-50 text-rose-900 dark:border-rose-800 dark:bg-rose-950 dark:text-rose-200"
              : "border-slate-200 bg-slate-50 text-slate-800 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200",
          )}
        >
          This pay is {formatMoney(-p.spareCents)} less than what&apos;s due {periodRange(p)}.{p.toSavingsCents > 0 && ` Only ${formatMoney(p.incomeCents - p.toSavingsCents)} of it lands in checking.`}{" "}
          {p.uncovered ? (
            <>
              Checking can&apos;t cover it all. <strong>Move {formatMoney(p.uncovered.cents)} from savings to checking by {formatDate(p.uncovered.by, { year: false })}.</strong>
            </>
          ) : (
            <>
              <strong>Checking covers it</strong>: about {formatMoney(p.checkingBeforeCents)} before this pay, about {formatMoney(p.checkingAfterCents)} after.
            </>
          )}
        </p>
      )}

      {nextNeedsCents > 0 && p.spareCents > 0 && (
        <p className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-800 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200">
          The next {view === "paycheck" ? "paycheck" : "month"} has {formatMoney(nextNeedsCents)} more due than it brings in, so what you leave in checking now helps pay for it.
        </p>
      )}

      {duesNow > 0 && (
        <p className="text-sm text-slate-600 dark:text-slate-400">
          {p.incomeCents > 0
            ? `Only counts ${periodRange(p)}. The ${formatMoney(duesNow)} due before this pay arrives is listed above and comes from checking.`
            : `No pay arrives ${periodRange(p)}. The ${formatMoney(duesNow)} due before your next payday is listed above and comes from checking.`}
        </p>
      )}

      <div>
        <h3 className="mb-1 text-base font-semibold">Due {periodRange(p)}</h3>
        <DuesList dues={p.dues} empty="Nothing with a due date in this stretch." checkingOnly payFrom={payFrom} />
        {mustRows.length > 0 && (
          <ul className="divide-y divide-slate-100 border-t border-slate-100 dark:divide-slate-800 dark:border-slate-800">
            {mustRows.map((r) => (
              <li key={r.key} className="py-2">
                <div className="flex items-baseline justify-between gap-x-4">
                  <span className="min-w-0">
                    <span className="font-medium">{r.label}</span>
                    {r.detail && <span className="block text-sm text-slate-600 dark:text-slate-400">{r.detail}</span>}
                  </span>
                  <span className="shrink-0 tabular-nums font-medium">{formatMoney(r.amountCents)}</span>
                </div>
                {r.explain && (
                  <Disclosure summary="How it's worked out">
                    <p className="text-sm text-slate-600 dark:text-slate-400">{r.explain}</p>
                  </Disclosure>
                )}
              </li>
            ))}
          </ul>
        )}
        <Disclosure className="mt-2" summary="By category">
          <ol className="divide-y divide-slate-100 dark:divide-slate-800">
            {p.fixed.map((f) => (
              <Line key={f.key} line={f} tone="fixed" />
            ))}
          </ol>
        </Disclosure>
      </div>

      {p.steps.length > 0 && (
        <div>
          <h3 className="text-base font-semibold">Then, in this order</h3>
          <ol className="divide-y divide-slate-100 dark:divide-slate-800">
            {p.steps.map((s, i) => (
              <Line key={s.key} n={i + 1} line={s} tone="step" color={stepColors(i, p.steps.length)} leftCents={leftAfter[i]} />
            ))}
          </ol>
        </div>
      )}
    </div>
  );
  if (!title) return body;
  return (
    <>
      <header className="flex flex-wrap items-end justify-between gap-x-6 gap-y-2 rounded-t-[0.4375rem] bg-rail px-5 py-4 text-white">
        <div>
          <h2 className="text-xl font-semibold">{title}</h2>
          <p className="text-sm text-blue-200">Covers {periodRange(p)}</p>
        </div>
        <div className="sm:text-right">
          <p className="text-sm text-blue-200">{takeHome}</p>
          <p className="figure text-xl font-semibold tabular-nums">{formatMoney(p.incomeCents)}</p>
        </div>
      </header>
      <div className="p-5">{body}</div>
    </>
  );
}
