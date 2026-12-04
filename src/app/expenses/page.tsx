import Link from "next/link";
import { Suspense } from "react";
import { requireProfile } from "@/server/profile-context";
import { expenseAccounts, listExpenses } from "@/services/expenses";
import { loadBudgetStatuses } from "@/services/budgets";
import { clearBudgetAction, setBudgetAction } from "@/app/actions/expenses";
import { ActionForm } from "@/components/action-form";
import { MoneyField, SelectField } from "@/components/field";
import { ExpenseForm } from "./expense-form";
import { DeleteExpenseButton } from "./delete-button";
import { Button, Card, Empty, Input, PageHeader, Select } from "@/components/ui";
import { CATEGORIES, categoryLabel } from "@/core/categories";
import { addMonths, today as todayFn } from "@/core/dates";
import { formatMoney } from "@/core/money";

export default function ExpensesPage({ searchParams }: PageProps<"/expenses">) {
  return (
    <>
      <PageHeader title="Expenses" subtitle="Add spending by hand and review everything in a month, imported or manual. Undo from the sidebar or History." />
      <Suspense fallback={<p className="text-sm text-slate-500">Loading…</p>}>
        <ExpensesContent searchParams={searchParams} />
      </Suspense>
    </>
  );
}

const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

async function ExpensesContent({ searchParams }: { searchParams: PageProps<"/expenses">["searchParams"] }) {
  const sp = await searchParams;
  const { db } = await requireProfile();
  const today = todayFn();
  const rawMonth = one(sp.month);
  const month = rawMonth && /^\d{4}-\d{2}$/.test(rawMonth) ? rawMonth : today.slice(0, 7);
  const accountId = Number(one(sp.account)) || null;
  const category = one(sp.category) || null;

  const [accounts, budgets, data] = await Promise.all([
    expenseAccounts(db),
    loadBudgetStatuses(db, month),
    listExpenses(db, { from: `${month}-01`, to: `${month}-31`, accountId, category }),
  ]);
  const accountName = new Map(accounts.map((a) => [a.id, a.name]));
  const qs = (m: string) => `/expenses?month=${m}${accountId ? `&account=${accountId}` : ""}${category ? `&category=${category}` : ""}`;
  const prev = addMonths(`${month}-01`, -1).slice(0, 7);
  const next = addMonths(`${month}-01`, 1).slice(0, 7);

  return (
    <div className="grid gap-6">
      <Card title="Add expense">
        {accounts.length === 0 ? (
          <Empty>
            Add a card or bank account in <Link href="/setup" className="underline">Setup</Link> first.
          </Empty>
        ) : (
          <ExpenseForm accounts={accounts.map((a) => ({ id: a.id, name: a.name }))} today={today} />
        )}
      </Card>

      <Card title={`Budgets (${month})`}>
        {budgets.length === 0 ? (
          <p className="mb-4 text-sm text-slate-500">No budgets yet. Set a monthly limit for a category to see progress here and on the dashboard.</p>
        ) : (
          <ul className="mb-4 grid gap-3">
            {budgets.map((b) => (
              <li key={b.category} className="text-sm">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-medium">{categoryLabel(b.category)}</span>
                  <span className="flex items-center gap-3">
                    <span className={`tabular-nums ${b.over ? "text-rose-600" : ""}`}>
                      {formatMoney(b.spentCents)} of {formatMoney(b.limitCents)}
                      {b.over ? ` (${formatMoney(-b.remainingCents)} over)` : ` (${formatMoney(b.remainingCents)} left)`}
                    </span>
                    <form action={clearBudgetAction}>
                      <input type="hidden" name="category" value={b.category} />
                      <button className="text-xs text-slate-400 hover:text-rose-600" aria-label={`Clear ${categoryLabel(b.category)} budget`}>clear</button>
                    </form>
                  </span>
                </div>
                <div
                  role="progressbar"
                  aria-label={`${categoryLabel(b.category)} budget used`}
                  aria-valuenow={Math.min(100, Math.round(b.ratio * 100))}
                  aria-valuemin={0}
                  aria-valuemax={100}
                  className="mt-1 h-2 w-full rounded-full bg-slate-200 dark:bg-slate-700"
                >
                  <div
                    className={`h-2 rounded-full ${b.over ? "bg-rose-600" : b.ratio >= 0.8 ? "bg-amber-500" : "bg-blue-600"}`}
                    style={{ width: `${Math.min(100, Math.round(b.ratio * 100))}%` }}
                  />
                </div>
              </li>
            ))}
          </ul>
        )}
        <ActionForm action={setBudgetAction} className="flex flex-wrap items-end gap-3">
          <SelectField label="Category" name="category" options={Object.entries(CATEGORIES) as [string, string][]} />
          <MoneyField label="Monthly limit" name="limit" hint="Leave blank to clear this category's budget" />
          <Button variant="secondary">Set budget</Button>
        </ActionForm>
      </Card>

      <Card
        title={`${month} · ${formatMoney(data.totalCents)}`}
        actions={
          <div className="flex items-center gap-3 text-sm">
            <Link href={qs(prev)} className="underline">← {prev}</Link>
            <Link href={qs(next)} className="underline">{next} →</Link>
          </div>
        }
      >
        <form method="get" className="mb-4 flex flex-wrap items-end gap-3">
          <Input type="month" name="month" defaultValue={month} aria-label="Month" />
          <Select name="account" defaultValue={accountId ? String(accountId) : ""} aria-label="Filter by account">
            <option value="">All accounts</option>
            {accounts.map((a) => (
              <option key={a.id} value={a.id}>{a.name}</option>
            ))}
          </Select>
          <Select name="category" defaultValue={category ?? ""} aria-label="Filter by category">
            <option value="">All categories</option>
            {Object.entries(CATEGORIES).map(([k, l]) => (
              <option key={k} value={k}>{l}</option>
            ))}
          </Select>
          <Button variant="secondary">Apply</Button>
        </form>

        {data.rows.length === 0 ? (
          <Empty>No transactions this month.</Empty>
        ) : (
          <div className="grid gap-6 lg:grid-cols-[1fr_16rem]">
            <ul className="divide-y divide-slate-200 dark:divide-slate-800">
              {data.rows.map((t) => (
                <li key={t.id} className="py-2.5">
                  <div className="flex items-center gap-3">
                    <div className="min-w-0 flex-1">
                      <p className="truncate font-medium">{t.description || t.merchant || categoryLabel(t.category)}</p>
                      <p className="text-xs text-slate-500">
                        {t.date} · {categoryLabel(t.category)} · {t.accountId ? (accountName.get(t.accountId) ?? "Account") : "No account"} ·{" "}
                        {t.source === "manual" ? "manual" : "imported"}
                        {t.notes ? ` · ${t.notes}` : ""}
                      </p>
                    </div>
                    <span className="tabular-nums">{formatMoney(t.amountUsdCents)}</span>
                    <DeleteExpenseButton id={t.id} />
                  </div>
                  {t.source === "manual" && t.accountId ? (
                    <details className="mt-2">
                      <summary className="cursor-pointer text-xs text-slate-500">Edit</summary>
                      <div className="mt-2">
                        <ExpenseForm
                          accounts={accounts.map((a) => ({ id: a.id, name: a.name }))}
                          today={today}
                          edit={{
                            id: t.id,
                            date: t.date,
                            amount: (t.amountCents / 100).toFixed(2),
                            category: t.category,
                            accountId: t.accountId,
                            description: t.description ?? "",
                            notes: t.notes ?? "",
                          }}
                        />
                      </div>
                    </details>
                  ) : t.source !== "manual" ? (
                    <p className="mt-1 text-xs text-slate-400">Imported rows can&apos;t be edited, only deleted (re-importing the file would bring it back).</p>
                  ) : null}
                </li>
              ))}
            </ul>
            <aside>
              <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500">By category</h3>
              <ul className="grid gap-1 text-sm">
                {data.totalsByCategory.map((c) => (
                  <li key={c.category} className="flex justify-between gap-2">
                    <span>{categoryLabel(c.category)}</span>
                    <span className="tabular-nums">{formatMoney(c.totalCents)}</span>
                  </li>
                ))}
              </ul>
            </aside>
          </div>
        )}
      </Card>
    </div>
  );
}
