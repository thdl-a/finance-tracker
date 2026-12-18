import Link from "next/link";
import { setMerchantRuleAction, setOneOffAction, setPlanAmountAction } from "@/app/actions/spending";
import { ActionForm } from "@/components/action-form";
import { Button, ButtonLink, Card, Disclosure, Empty, Input, Select } from "@/components/ui";
import { CATEGORIES, categoryLabel } from "@/core/categories";
import { formatDate, formatMonth } from "@/core/dates";
import { formatMoney } from "@/core/money";
import { NOT_SPENDING, type CategoryRow, type MerchantRule, type SpendingAnalysis, type Trend } from "@/core/spending-analysis";

type DebitAccount = { id: number; name: string; txnCount: number };

const NOTE: Record<Trend, string> = {
  steady: "Steady",
  swings: "Swings, so planned higher",
  rising: "Going up each month",
  falling: "Going down lately",
};

const money = (c: number) => formatMoney(c);
const dollars = (c: number) => (c / 100).toFixed(2);
const hint = "text-sm text-slate-600 dark:text-slate-400";
const categoryOptions = Object.entries(CATEGORIES) as [string, string][];
const importHref = (id: number) => `/import?account=${id}`;

/**
 * Debit spending: what you spend from checking each month, by category, from your imported bank files.
 * Each category's "Plan for" is what the plan sets aside; you can change it, mark one-offs, and move or
 * leave out a store.
 */
export function DebitTab({
  accounts,
  account,
  analysis,
  rules,
}: {
  accounts: DebitAccount[];
  account: DebitAccount | null;
  analysis: SpendingAnalysis | null;
  rules: Record<string, MerchantRule>;
}) {
  if (!account) {
    return (
      <Empty action={<ButtonLink href="/setup?step=accounts">Add a checking account</ButtonLink>}>
        Debit spending works from your checking account. Add it in Setup first.
      </Empty>
    );
  }
  const picker = accounts.length > 1 && (
    <nav aria-label="Checking accounts" className="flex flex-wrap gap-2 text-sm">
      {accounts.map((a) => (
        <Link
          key={a.id}
          href={`/expenses?tab=debit&account=${a.id}`}
          aria-current={a.id === account.id ? "page" : undefined}
          className={`inline-flex items-center rounded-full border px-3 py-1 pointer-coarse:min-h-11 ${a.id === account.id ? "border-blue-600 bg-blue-50 font-medium text-blue-800 dark:border-blue-400 dark:bg-blue-950 dark:text-blue-200" : "border-slate-300 dark:border-slate-700"}`}
        >
          {a.name}
        </Link>
      ))}
    </nav>
  );

  if (!analysis || analysis.months.length === 0) {
    return (
      <div className="grid gap-4">
        {picker}
        <Empty action={<ButtonLink href={importHref(account.id)}>Import {account.name}</ButtonLink>}>
          <p className="mb-3 font-medium text-slate-900 dark:text-slate-100">Import 3–6 months of {account.name} to see this.</p>
          <ol className="mx-auto grid max-w-md list-decimal gap-1 pl-5 text-left text-sm">
            <li>On your bank&apos;s website, open the checking account&apos;s activity.</li>
            <li>Choose Download (or Export), pick CSV, and a date range covering the last 3–6 full months.</li>
            <li>Import the file here. Importing again later only adds what&apos;s new.</li>
          </ol>
          {account.txnCount > 0 && <p className="mt-3 text-sm">What&apos;s imported so far doesn&apos;t cover a full calendar month yet.</p>}
        </Empty>
      </div>
    );
  }

  const a = analysis;
  const span = a.months.length === 1 ? formatMonth(a.months[0]) : `${formatMonth(a.months[0])} – ${formatMonth(a.months[a.months.length - 1])}`;
  const notSpending = Object.entries(rules).filter(([, r]) => r === NOT_SPENDING);
  const left = [
    [a.leftOut.transfers, "transfer or card payment", "transfers and card payments"],
    [a.leftOut.moneyIn, "paycheck or refund", "paychecks and refunds"],
    [a.leftOut.bills, "bill from your Bills page", "bills from your Bills page"],
    [a.leftOut.payments, "rent or loan payment", "rent and loan payments"],
    [a.leftOut.notSpending, "purchase you marked not spending", "purchases you marked not spending"],
  ]
    .filter(([n]) => (n as number) > 0)
    .map(([n, one, many]) => `${n} ${n === 1 ? one : many}`);

  return (
    <div className="grid gap-6">
      {picker}
      <Card
        title="Debit spending"
        actions={
          <ButtonLink size="sm" variant="secondary" href={importHref(account.id)}>
            Import newer transactions
          </ButtonLink>
        }
      >
        <p className="text-base">
          From <span className="font-medium">{account.name}</span> · {span} · {a.months.length} full month{a.months.length === 1 ? "" : "s"}
          {a.early && <span className="ml-2 rounded-full bg-amber-100 px-2 py-0.5 text-xs font-medium text-amber-900 dark:bg-amber-950 dark:text-amber-200">Early estimate</span>}
        </p>
        <p className={`mt-1 ${hint}`}>
          {a.early ? "Import at least 3 full months for numbers you can lean on. " : ""}
          Typical is your middle month, so one unusual month doesn&apos;t throw it off. Categories that swing plan a little higher. Your plan sets aside the total.
        </p>
      </Card>

      {a.pending.length > 0 && (
        <Card title="Possible one-offs">
          <p className={`mb-3 ${hint}`}>Big purchases that don&apos;t repeat. They count as normal spending until you mark them. A one-off moves to Irregular and is spread over the months.</p>
          <ul className="divide-y divide-slate-200 dark:divide-slate-800">
            {a.pending.map((p) => (
              <li key={p.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
                <span>
                  <span className="font-medium">{p.merchant}</span> · {money(p.amountCents)} on {formatDate(p.date)} <span className={hint}>({categoryLabel(p.category)})</span>
                </span>
                <span className="flex gap-2">
                  <DecisionButton id={p.id} name={p.merchant} decision="one_off" label="One-off" variant="secondary" />
                  <DecisionButton id={p.id} name={p.merchant} decision="normal" label="Normal spending" variant="ghost" />
                </span>
              </li>
            ))}
          </ul>
        </Card>
      )}

      <Card title="Plan by category">
        <div className="hidden grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)_minmax(0,0.8fr)_minmax(0,1.6fr)] gap-3 border-b border-slate-200 pb-2 text-xs font-medium text-slate-500 sm:grid dark:border-slate-800 dark:text-slate-400" aria-hidden>
          <span>Category</span>
          <span>Monthly range</span>
          <span>Typical</span>
          <span>Plan for</span>
        </div>
        <ul className="divide-y divide-slate-200 dark:divide-slate-800">
          {a.rows.map((r) => (
            <CategoryItem key={r.category} row={r} accountId={account.id} hasPending={a.pending.some((p) => p.category === r.category)} />
          ))}
          <li data-category="irregular" className="grid gap-2 py-3 sm:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)_minmax(0,0.8fr)_minmax(0,1.6fr)] sm:items-start sm:gap-3">
            <div>
              <p className="font-medium">Irregular</p>
              <p className={hint}>Your one-offs, spread out</p>
            </div>
            <span className={hint}>{a.irregular.items.length === 0 ? "None marked yet" : `${a.irregular.items.length} one-off${a.irregular.items.length === 1 ? "" : "s"}`}</span>
            <span aria-hidden />
            <PlanFor accountId={account.id} category="irregular" label="Irregular" planned={a.irregular.plannedCents} suggested={a.irregular.suggestedCents} overridden={a.irregular.overridden} />
            {a.irregular.items.length > 0 && (
              <ul className="grid gap-1 text-sm sm:col-span-4">
                {a.irregular.items.map((i) => (
                  <li key={i.id} className="flex flex-wrap items-center gap-2">
                    {i.merchant} · {money(i.amountCents)} on {formatDate(i.date)}
                    <DecisionButton id={i.id} name={i.merchant} decision="" label="Undo" variant="ghost" />
                  </li>
                ))}
              </ul>
            )}
          </li>
        </ul>
        <p className="mt-3 flex justify-between border-t border-slate-200 pt-3 text-base font-semibold dark:border-slate-800">
          <span>Total</span>
          <span className="tabular-nums">{money(a.totalCents)} a month</span>
        </p>
      </Card>

      {(left.length > 0 || notSpending.length > 0) && (
        <section aria-label="Not counted" className={hint}>
          {left.length > 0 && <p>Not counted: {left.join(", ")}.</p>}
          {notSpending.length > 0 && (
            <p className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1">
              Marked not spending:
              {notSpending.map(([key]) => (
                <form key={key} action={setMerchantRuleAction} className="inline-flex items-center gap-1 rounded-full border border-slate-300 py-0.5 pl-2.5 pr-1 dark:border-slate-700">
                  <input type="hidden" name="key" value={key} />
                  <input type="hidden" name="name" value={key} />
                  <input type="hidden" name="rule" value="" />
                  {key}
                  <button className="rounded-full px-2 font-medium underline underline-offset-2 pointer-coarse:min-h-11 pointer-coarse:min-w-11" aria-label={`Undo: ${key} not spending`}>
                    Undo
                  </button>
                </form>
              ))}
            </p>
          )}
        </section>
      )}
    </div>
  );
}

function CategoryItem({ row: r, accountId, hasPending }: { row: CategoryRow; accountId: number; hasPending: boolean }) {
  const label = categoryLabel(r.category);
  return (
    <li data-category={r.category} className="grid gap-2 py-3 sm:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)_minmax(0,0.8fr)_minmax(0,1.6fr)] sm:items-start sm:gap-3">
      <div>
        <p className="font-medium">{label}</p>
        <p className={r.trend === "rising" ? "text-sm text-amber-800 dark:text-amber-300" : hint}>{NOTE[r.trend]}</p>
        {hasPending && <p className={hint}>Includes a possible one-off above</p>}
      </div>
      <span className="tabular-nums">
        <span className="text-xs text-slate-500 sm:hidden">Range </span>
        {money(r.minCents)} – {money(r.maxCents)}
      </span>
      <span className="tabular-nums">
        <span className="text-xs text-slate-500 sm:hidden">Typical </span>
        {money(r.typicalCents)}
      </span>
      <PlanFor accountId={accountId} category={r.category} label={label} planned={r.plannedCents} suggested={r.suggestedCents} overridden={r.overridden} />
      <Disclosure summary={`Stores (${r.merchants.length})`} className="text-sm sm:col-span-4">
        <ul className="mt-2 grid gap-2">
          {r.merchants.slice(0, 15).map((m) => (
            <li key={m.key} className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <span className="min-w-0 flex-1 basis-40 [overflow-wrap:anywhere]" title={m.name}>
                {m.name} <span className="text-slate-500 dark:text-slate-400">· {money(m.totalCents)} ({m.count})</span>
              </span>
              <form action={setMerchantRuleAction} className="flex items-center gap-1">
                <input type="hidden" name="key" value={m.key} />
                <input type="hidden" name="name" value={m.name} />
                <Select name="rule" defaultValue={r.category} aria-label={`${m.name} category`} className="py-1 text-sm">
                  {categoryOptions.map(([k, v]) => (
                    <option key={k} value={k}>
                      {v}
                    </option>
                  ))}
                </Select>
                <Button size="sm" variant="secondary" aria-label={`Move ${m.name}`}>
                  Move
                </Button>
              </form>
              <form action={setMerchantRuleAction}>
                <input type="hidden" name="key" value={m.key} />
                <input type="hidden" name="name" value={m.name} />
                <input type="hidden" name="rule" value={NOT_SPENDING} />
                <Button size="sm" variant="ghost" aria-label={`${m.name}: not spending`}>
                  Not spending
                </Button>
              </form>
            </li>
          ))}
          {r.merchants.length > 15 && <li className="text-slate-500">and {r.merchants.length - 15} more</li>}
        </ul>
      </Disclosure>
    </li>
  );
}

function PlanFor({ accountId, category, label, planned, suggested, overridden }: { accountId: number; category: string; label: string; planned: number; suggested: number; overridden: boolean }) {
  return (
    <ActionForm action={setPlanAmountAction} className="grid gap-1">
      <span className="text-xs text-slate-500 sm:hidden dark:text-slate-400" aria-hidden>
        Plan for
      </span>
      <input type="hidden" name="accountId" value={accountId} />
      <input type="hidden" name="category" value={category} />
      <input type="hidden" name="label" value={label} />
      <div className="flex items-center gap-2">
        <span className="relative">
          <span className="pointer-events-none absolute inset-y-0 left-2 flex items-center text-slate-500 dark:text-slate-400">$</span>
          <Input name="amount" inputMode="decimal" defaultValue={dollars(planned)} aria-label={`${label}: plan for`} className="w-28 pl-5 text-right tabular-nums font-semibold" />
        </span>
        <Button size="sm" variant="secondary" aria-label={`Save ${label}`}>
          Save
        </Button>
        {overridden && (
          <Button size="sm" variant="ghost" name="reset" value="1" formNoValidate aria-label={`Reset ${label}`}>
            Reset
          </Button>
        )}
      </div>
      {overridden && <span className="text-xs text-slate-500 dark:text-slate-400">Your amount · suggested {money(suggested)}</span>}
    </ActionForm>
  );
}

function DecisionButton({ id, name, decision, label, variant }: { id: number; name: string; decision: string; label: string; variant: "secondary" | "ghost" }) {
  return (
    <form action={setOneOffAction}>
      <input type="hidden" name="id" value={id} />
      <input type="hidden" name="name" value={name} />
      <input type="hidden" name="decision" value={decision} />
      <Button size="sm" variant={variant} aria-label={`${label}: ${name}`}>
        {label}
      </Button>
    </form>
  );
}
