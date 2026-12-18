import Link from "next/link";
import { formatDate, formatMonth } from "@/core/dates";
import { formatMoney, formatPct } from "@/core/money";
import { STARTER_EMERGENCY_MONTHS, type Plan } from "@/core/plan";
import type { loadSetAside } from "@/services/plan";
import { Card, cx } from "@/components/ui";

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

export function HowItDecides({ plan }: { plan: Plan }) {
  const s = plan.settings;
  const months = (n: number) => `${+n.toFixed(2)} month${n === 1 ? "" : "s"}`;
  const debts = (list: Plan["highRateDebts"]) => list.map((d) => `${d.name} (${formatPct(d.apr)})`).join(", ");
  return (
    <Card title="How the plan decides">
      <p className="text-sm text-slate-700 dark:text-slate-300">
        <strong>Must-pay first</strong>, so nothing is late: bills, everyday spending, every minimum payment, a 0% balance on its payoff date (less what you&apos;ve set aside), and store financing that charges back-interest, cleared before its deadline. What you buy on a card you pay in full counts once, when that card&apos;s bill is due. Only these count when a paycheck is short.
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
          <strong>A Roth IRA year that&apos;s running out</strong>: when its deadline is under 6 months away and it&apos;s behind schedule, it gets everything until it&apos;s full. You can take contributions back out any time, so it still works as a backup.
        </li>
        <li>
          <strong>Starter emergency fund</strong>: the first {months(Math.min(STARTER_EMERGENCY_MONTHS, s.emergencyMonths))} of expenses in savings.
        </li>
        <li>
          <strong>Debts charging more than {formatPct(s.expectedReturn)}</strong> (what investing is expected to earn), highest rate first
          {plan.highRateDebts.length ? `: ${debts(plan.highRateDebts)}` : ": none right now"}.
        </li>
        <li>
          <strong>The rest of the emergency fund</strong>: {months(s.emergencyMonths)} of expenses = {formatMoney(plan.emergency.targetCents)}. You have {formatMoney(plan.emergency.balanceCents)}.
        </li>
        <li>
          <strong>0% offers</strong>: a set-aside in savings, kept apart from your emergency fund, so the whole balance can be paid off a month before the offer ends. If paying it then would leave you short, the plan waits for the last due date before the end. Only the minimum goes to the card until then. A skipped set-aside makes the later ones bigger. You get a heads-up 3 months ahead.
        </li>
        <li>
          <strong>Your own savings goals.</strong>
        </li>
        <li>
          <strong>Roth IRA</strong>, spread evenly from Apr 16 to each year&apos;s Apr 15 deadline.
        </li>
        <li>
          <strong>More 401(k)</strong> (set at work), until your 401(k) and Roth IRA together reach {formatPct(s.retirementPct)} of your pre-tax pay, or the 401(k) limit.
        </li>
        <li>
          <strong>HSA</strong>, up to the yearly limit, if you have one (it needs a high-deductible health plan). Add it in Setup, then enter your coverage on the Retirement page.
        </li>
        <li>
          <strong>Debts charging {formatPct(s.savingsRate)}–{formatPct(s.expectedReturn)}</strong>
          {plan.lowRateDebts.length ? `: ${debts(plan.lowRateDebts)}` : ": none right now"}. Investing is expected to earn more than they cost, so extra goes here only after investing.
        </li>
        <li>
          <strong>Anything left</strong> goes to savings.
          {plan.cheapDebts.length > 0 && ` ${debts(plan.cheapDebts)} ${plan.cheapDebts.length === 1 ? "charges" : "charge"} no more than your savings pays (${s.savingsRateFrom ? `${s.savingsRateFrom}, ` : ""}${formatPct(s.savingsRate)}), so ${plan.cheapDebts.length === 1 ? "it gets" : "they get"} only the minimum.`}
        </li>
      </ol>
      <p className="mt-3 text-sm text-slate-600 dark:text-slate-400">Change the expected growth, savings rate, cushion or emergency fund in Plan settings. This is a guide, not financial advice.</p>
    </Card>
  );
}

/** Said when some months get an extra paycheck, so a normal month is less than the yearly average. */
function paycheckHint(plan: Plan): string | undefined {
  return plan.typicalMonthIncomeCents < plan.monthlyIncomeCents ? "Not counting months with an extra payday" : undefined;
}

/** "April 2027 and October 2027 have an extra payday: $2,000.00 more each." */
function extraMonthsText(months: Plan["extraPaydayMonths"]): string {
  const names = months.map((m) => formatMonth(m.month));
  const list = names.length === 1 ? names[0] : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
  const same = months.every((m) => m.extraCents === months[0].extraCents);
  const amounts = same ? `${formatMoney(months[0].extraCents)} more${months.length > 1 ? " each" : ""}` : months.map((m) => `${formatMoney(m.extraCents)} in ${formatMonth(m.month)}`).join(", ");
  return `${list} ${months.length === 1 ? "has" : "have"} an extra payday: ${amounts}.`;
}

export function MonthlyNumbers({ plan, aside }: { plan: Plan; aside: Awaited<ReturnType<typeof loadSetAside>> }) {
  return (
    <Card title="Your monthly numbers">
      <dl className="grid gap-x-8 gap-y-2 text-sm sm:grid-cols-2">
        <Row label="Take-home pay in a normal month" value={formatMoney(plan.typicalMonthIncomeCents)} hint={paycheckHint(plan)} />
        <Row label="Bills & subscriptions" value={formatMoney(plan.expenseParts.billsCents)} />
        <Row label={plan.spending.label ?? "Everyday spending"} value={formatMoney(plan.expenseParts.spendingCents)} hint={plan.spending.detail} />
        <Row label="Minimum payments on debts" value={formatMoney(plan.expenseParts.minimumsCents)} />
        <Row label="Monthly expenses" value={formatMoney(plan.monthlyExpensesCents)} strong />
        <Row label="Left over in a normal month" value={formatMoney(plan.typicalMonthIncomeCents - plan.monthlyExpensesCents)} strong />
      </dl>
      {plan.extraPaydayMonths.length > 0 && (
        <p className="mt-4 text-sm text-slate-700 dark:text-slate-300">
          {extraMonthsText(plan.extraPaydayMonths)} The plan sends it to your next step.
        </p>
      )}
      {aside.count > 0 && (
        <p className="mt-4 text-sm text-slate-700 dark:text-slate-300">
          Save {formatMoney(aside.monthlyCents)} a month for yearly and quarterly bills
          {aside.next && ` (next: ${aside.next.name}, ${formatMoney(aside.next.amountCents)} on ${formatDate(aside.next.date)})`}. It&apos;s already part of the bills line above.
        </p>
      )}
      {(plan.spending.source === "limits" || plan.spending.source === "none") && (
        <p className="mt-3 text-sm text-slate-600 dark:text-slate-400">
          Everyday spending is a guess until you log some spending. <Link className="underline" href="/expenses">Add spending</Link> or set your own figure in Plan settings below.
        </p>
      )}
    </Card>
  );
}
