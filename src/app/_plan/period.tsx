import type { PlanDue, PlanLine, PlanPeriod, PlanStep } from "@/core/plan";
import { addDays, formatDate } from "@/core/dates";
import { formatMoney } from "@/core/money";
import { cx, Disclosure } from "@/components/ui";

const KIND_LABEL: Record<PlanDue["kind"], string> = { card: "Card", loan: "Loan", bill: "Bill" };
const ITEM_NOUN: Record<string, [string, string]> = { bills: ["bill", "bills"], cards: ["card", "cards"], loans: ["loan", "loans"], minimums: ["debt", "debts"] };

/** Dated payments: "Dec 15 · Chase Freedom · $820.00". */
export function DuesList({ dues, empty }: { dues: PlanDue[]; empty?: string }) {
  if (dues.length === 0) return <p className="text-sm text-slate-600 dark:text-slate-400">{empty ?? "Nothing with a due date in this stretch."}</p>;
  return (
    <ul className="divide-y divide-slate-100 dark:divide-slate-800">
      {dues.map((d, i) => (
        <li key={`${d.date}-${d.name}-${i}`} className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-0.5 py-2">
          <span className="min-w-0">
            <span className="mr-2 inline-block w-14 text-sm font-medium tabular-nums text-slate-700 dark:text-slate-300">{formatDate(d.date, { year: false })}</span>
            <span className="font-medium">{d.name}</span>
            <span className="ml-2 text-sm text-slate-600 dark:text-slate-400">
              {KIND_LABEL[d.kind]}
              {d.detail ? ` · ${d.detail}` : ""}
            </span>
          </span>
          <span className="tabular-nums font-medium">
            {d.amountCents == null ? (
              <span className="text-sm font-normal text-slate-600 dark:text-slate-400">statement amount</span>
            ) : (
              <>
                {d.estimated && <span className="text-sm font-normal text-slate-600 dark:text-slate-400">about </span>}
                {formatMoney(d.amountCents)}
              </>
            )}
          </span>
          {d.fromSavingsCents ? (
            <span className="basis-full text-sm text-slate-600 dark:text-slate-400">
              {formatMoney(d.fromSavingsCents)} from your set-aside in savings, {formatMoney(Math.max(0, (d.amountCents ?? 0) - d.fromSavingsCents))} from checking.
            </span>
          ) : null}
        </li>
      ))}
    </ul>
  );
}

function Line({ n, line, tone }: { n?: number; line: PlanLine | PlanStep; tone: "fixed" | "step" }) {
  const payroll = "payroll" in line && line.payroll;
  return (
    <li className="flex gap-3 py-2.5">
      <span
        aria-hidden
        className={cx(
          "mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-xs font-semibold",
          tone === "fixed" ? "bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300" : "bg-blue-600 text-white",
        )}
      >
        {n ?? "•"}
      </span>
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-baseline justify-between gap-x-4">
          <span className="font-medium">
            {line.label}
            {payroll && <span className="ml-2 rounded bg-amber-100 px-1.5 py-0.5 text-xs font-medium text-amber-900 dark:bg-amber-900 dark:text-amber-100">at work</span>}
          </span>
          <span className="tabular-nums font-semibold">{formatMoney(line.amountCents)}</span>
        </div>
        {line.detail && <p className="mt-0.5 text-sm text-slate-600 dark:text-slate-400">{line.detail}</p>}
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

/** One paycheck (or month): money in, what's covered first, then where the rest goes, and what's due. */
export function PeriodPlan({ p, view }: { p: PlanPeriod; view: "paycheck" | "month" }) {
  const stepsTotal = p.steps.reduce((s, x) => s + x.amountCents, 0);
  const pctOf = (c: number) => (p.incomeCents > 0 ? Math.max(0, Math.min(100, (c / p.incomeCents) * 100)) : 0);
  return (
    <div className="grid gap-5">
      <div>
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <p className="text-sm text-slate-600 dark:text-slate-400">
            {view === "paycheck" ? "Take-home pay" : "Take-home pay this month"}
            {p.incomeParts.length > 1 && ` (${p.incomeParts.map((x) => `${x.name} ${formatDate(x.date, { year: false })}`).join(", ")})`}
          </p>
          <p className="text-2xl font-semibold tabular-nums">{formatMoney(p.incomeCents)}</p>
        </div>
        {p.incomeParts
          .filter((x) => x.note)
          .map((x) => (
            <p key={`${x.name}-${x.scheduled}`} className="mt-1 text-sm text-amber-800 dark:text-amber-300">
              {x.name}: {x.note}
              {x.amountCents !== x.regularCents && ` (usually ${formatMoney(x.regularCents)})`}.
            </p>
          ))}
        {p.incomeCents > 0 && (
          <div className="mt-2 flex h-2.5 overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800" aria-hidden>
            <div className="bg-slate-400 dark:bg-slate-500" style={{ width: `${pctOf(p.fixedCents)}%` }} />
            <div className="bg-blue-600" style={{ width: `${pctOf(stepsTotal)}%` }} />
          </div>
        )}
        <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
          {p.spareCents < 0
            ? `${formatMoney(p.fixedCents)} is due before ${view === "paycheck" ? "your next paycheck" : "the end of the month"}, more than this brings in.`
            : `${formatMoney(p.fixedCents)} covers what's due before ${view === "paycheck" ? "your next paycheck" : "the end of the month"} and everyday spending${p.spareCents > 0 ? `; ${formatMoney(p.spareCents)} goes toward the steps below.` : "."}`}
        </p>
      </div>

      {p.spareCents < 0 && (
        <p role="alert" className="rounded-lg border border-rose-300 bg-rose-50 px-3 py-2 text-sm text-rose-900 dark:border-rose-800 dark:bg-rose-950 dark:text-rose-200">
          This {view === "paycheck" ? "paycheck" : "month"} is {formatMoney(-p.spareCents)} short of what&apos;s due. Cover it from your checking cushion, or move it from savings before the due date.
        </p>
      )}

      <div>
        <h3 className="text-base font-semibold">First, cover these</h3>
        <ol className="divide-y divide-slate-100 dark:divide-slate-800">
          {p.fixed.map((f) => (
            <Line key={f.key} line={f} tone="fixed" />
          ))}
        </ol>
      </div>

      {p.steps.length > 0 && (
        <div>
          <h3 className="text-base font-semibold">Then, in this order</h3>
          <ol className="divide-y divide-slate-100 dark:divide-slate-800">
            {p.steps.map((s, i) => (
              <Line key={s.key} n={i + 1} line={s} tone="step" />
            ))}
          </ol>
        </div>
      )}

      <div>
        <h3 className="text-base font-semibold">Pay by these dates</h3>
        <p className="mb-1 text-sm text-slate-600 dark:text-slate-400">
          Due before {view === "paycheck" ? "your next paycheck" : "the end of the month"} ({formatDate(p.start, { year: false })} – {formatDate(addDays(p.end, -1), { year: false })}). Extra payments above can go with these.
        </p>
        <DuesList dues={p.dues} />
      </div>
    </div>
  );
}
