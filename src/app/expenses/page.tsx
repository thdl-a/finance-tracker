import Link from "next/link";
import { Suspense } from "react";
import { requireProfile } from "@/server/profile-context";
import { expenseAccounts, listExpenses } from "@/services/expenses";
import { loadBudgetStatuses } from "@/services/budgets";
import { clearBudgetAction, setBudgetAction } from "@/app/actions/expenses";
import { ActionForm } from "@/components/action-form";
import { MoneyField, SelectField } from "@/components/field";
import { ExpenseForm } from "./expense-form";
import { DebitTab } from "./debit-tab";
import { loadDebitAnalysis, loadMerchantRules } from "@/services/spending-analysis";
import { DeleteExpenseButton } from "./delete-button";
import { BankRowControls, BulkBar, CountAsSpendingButton, SelectRow } from "./bank-row";
import { MOVED_LABEL } from "@/core/spending-kind";
import { DeleteForm } from "@/components/undo-toast";
import {
  Button,
  ButtonLink,
  Card,
  Disclosure,
  Empty,
  Input,
  PageHeader,
  Select,
} from "@/components/ui";
import { buttonClass } from "@/components/button-styles";
import { CATEGORIES, categoryLabel } from "@/core/categories";
import {
  addMonths,
  formatDate,
  formatMonth,
  today as todayFn,
} from "@/core/dates";
import { formatMoney } from "@/core/money";
import { PageSkeleton } from "@/components/page-skeleton";

export default function ExpensesPage({ searchParams }: PageProps<"/expenses">) {
  return (
    <>
      <PageHeader
        title="Spending"
        subtitle="Your spending for the month and where it went. Bills on the Bills page are already counted, so don't add them here."
        actions={
          <>
            <ButtonLink variant="ghost" href="/currency">
              Currency converter
            </ButtonLink>
            <ButtonLink variant="secondary" href="/import">
              Import a file
            </ButtonLink>
            <ButtonLink href="/expenses#add-expense">Add expense</ButtonLink>
          </>
        }
      />
      <Suspense fallback={<PageSkeleton />}>
        <ExpensesContent searchParams={searchParams} />
      </Suspense>
    </>
  );
}

const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

async function ExpensesContent({
  searchParams,
}: {
  searchParams: PageProps<"/expenses">["searchParams"];
}) {
  const sp = await searchParams;
  const { db } = await requireProfile();
  const today = todayFn();
  const rawMonth = one(sp.month);
  const month =
    rawMonth && /^\d{4}-\d{2}$/.test(rawMonth) ? rawMonth : today.slice(0, 7);
  const accountId = Number(one(sp.account)) || null;
  const category = one(sp.category) || null;
  const q = one(sp.q)?.trim() || null;
  const rawTab = one(sp.tab);
  const tab = rawTab === "limits" || rawTab === "debit" ? rawTab : "spending";

  const [accounts, budgets, data] = await Promise.all([
    expenseAccounts(db),
    loadBudgetStatuses(db, month),
    listExpenses(db, {
      from: `${month}-01`,
      to: `${month}-31`,
      accountId,
      category,
      q,
    }),
  ]);
  const accountName = new Map(accounts.map((a) => [a.id, a.name]));
  const tabHref = (t: "spending" | "limits" | "debit") =>
    t === "debit" ? "/expenses?tab=debit" : `/expenses?month=${month}${t === "limits" ? "&tab=limits" : ""}`;
  const qs = (m: string) =>
    `/expenses?month=${m}${accountId ? `&account=${accountId}` : ""}${category ? `&category=${category}` : ""}${q ? `&q=${encodeURIComponent(q)}` : ""}`;
  const prev = addMonths(`${month}-01`, -1).slice(0, 7);
  const next = addMonths(`${month}-01`, 1).slice(0, 7);

  if (accounts.length === 0) {
    return (
      <Empty
        action={
          <ButtonLink href="/setup?step=accounts">Add an account</ButtonLink>
        }
      >
        Track day-to-day spending here. First add the card or bank account you
        pay with.
      </Empty>
    );
  }

  return (
    <div className="grid gap-6">
      <nav
        aria-label="Spending sections"
        className="flex gap-1 border-b border-slate-200 dark:border-slate-800"
      >
        {(
          [
            ["spending", "Spending"],
            ["limits", "Spending limits"],
            ["debit", "Debit spending"],
          ] as const
        ).map(([t, text]) => (
          <Link
            key={t}
            href={tabHref(t)}
            aria-current={tab === t ? "page" : undefined}
            className={`-mb-px rounded-t-lg border-b-2 px-4 py-2 text-sm font-medium ${tab === t ? "border-blue-600 text-blue-700 dark:border-blue-400 dark:text-blue-300" : "border-transparent text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100"}`}
          >
            {text}
          </Link>
        ))}
      </nav>
      {tab === "debit" ? (
        <DebitTab {...(await loadDebitAnalysis(db, accountId, today))} rules={await loadMerchantRules(db)} />
      ) : tab === "limits" ? (
        <Card title={`Spending limits (${formatMonth(month)})`}>
          {budgets.length === 0 ? (
            <p className="mb-4 text-sm text-slate-600 dark:text-slate-400">
              No spending limits yet. Pick a category and a monthly amount to
              see your progress here and on your dashboard.
            </p>
          ) : (
            <ul className="mb-4 grid gap-3">
              {budgets.map((b) => (
                <li key={b.category} className="text-sm">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-medium">
                      {categoryLabel(b.category)}
                    </span>
                    <span className="flex items-center gap-3">
                      <span
                        className={`tabular-nums ${b.over ? "text-rose-600" : ""}`}
                      >
                        {formatMoney(b.spentCents)} of{" "}
                        {formatMoney(b.limitCents)}
                        {b.over
                          ? ` (${formatMoney(-b.remainingCents)} over)`
                          : ` (${formatMoney(b.remainingCents)} left)`}
                      </span>
                      <DeleteForm
                        action={clearBudgetAction}
                        fields={{ category: b.category }}
                        aria-label={`Remove ${categoryLabel(b.category)} spending limit`}
                      >
                        Remove
                      </DeleteForm>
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
                      style={{
                        width: `${Math.min(100, Math.round(b.ratio * 100))}%`,
                      }}
                    />
                  </div>
                </li>
              ))}
            </ul>
          )}
          <ActionForm
            action={setBudgetAction}
            className="flex flex-wrap items-end gap-3"
          >
            <SelectField
              label="Category"
              name="category"
              options={Object.entries(CATEGORIES) as [string, string][]}
            />
            <MoneyField
              label="Monthly limit"
              name="limit"
              hint="Leave blank to remove this category's limit"
            />
            <Button variant="secondary">Set budget</Button>
          </ActionForm>
        </Card>
      ) : (
        <>
          <Card
            title={`${formatMonth(month)} · ${formatMoney(data.totalCents)} spent`}
            actions={
              <div className="flex items-center gap-3 text-sm">
                <Link href={qs(prev)} className="underline">
                  ← {formatMonth(prev)}
                </Link>
                <Link href={qs(next)} className="underline">
                  {formatMonth(next)} →
                </Link>
              </div>
            }
          >
            <form method="get" className="mb-4 flex flex-wrap items-end gap-3">
              <Input
                type="month"
                name="month"
                defaultValue={month}
                aria-label="Month"
              />
              <Select
                name="account"
                defaultValue={accountId ? String(accountId) : ""}
                aria-label="Filter by account"
              >
                <option value="">All accounts</option>
                {accounts.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name}
                  </option>
                ))}
              </Select>
              <Select
                name="category"
                defaultValue={category ?? ""}
                aria-label="Filter by category"
              >
                <option value="">All categories</option>
                {Object.entries(CATEGORIES).map(([k, l]) => (
                  <option key={k} value={k}>
                    {l}
                  </option>
                ))}
              </Select>
              <Input
                type="search"
                name="q"
                defaultValue={q ?? ""}
                placeholder="Search"
                aria-label="Search transactions"
                className="min-w-0 max-sm:w-full"
              />
              <Button variant="secondary">Apply</Button>
            </form>

            {data.rows.length === 0 && data.moved.length === 0 && q ? (
              <Empty>
                Nothing in {formatMonth(month)} matches &ldquo;{q}&rdquo;.{" "}
                <Link href={qs(month).replace(/&q=[^&]*/, "")} className="underline">
                  Clear the search
                </Link>
              </Empty>
            ) : data.rows.length === 0 && data.moved.length === 0 ? (
              <Empty>
                No spending recorded for {formatMonth(month)}. Add some below,
                or{" "}
                <Link href="/import" className="underline">
                  import a file from your bank
                </Link>
                .
              </Empty>
            ) : (
              <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_16rem]">
                <div className="min-w-0">
                  {data.rows.some((t) => t.source !== "manual") && (
                    <p className="mb-2 text-xs text-slate-500 dark:text-slate-400">
                      Rows from your bank keep the bank&apos;s amount and date.
                      Use Change to fix a category or leave a row out of
                      spending.
                    </p>
                  )}
                  {data.rows.length === 0 && (
                    <p className="py-2.5 text-sm text-slate-600 dark:text-slate-300">
                      No spending in {formatMonth(month)} yet, only money moved
                      between accounts.
                    </p>
                  )}
                  {data.rows.length > 1 && <BulkBar />}
                  <ul className="divide-y divide-slate-200 dark:divide-slate-800">
                    {data.rows.map((t) => (
                      <li key={t.id} className="py-2.5">
                        <div className="flex items-center gap-3">
                          {data.rows.length > 1 && (
                            <SelectRow
                              id={t.id}
                              name={t.description || t.merchant || categoryLabel(t.category)}
                            />
                          )}
                          <div className="min-w-0 flex-1">
                            <p className="truncate font-medium">
                              {t.description ||
                                t.merchant ||
                                categoryLabel(t.category)}
                            </p>
                            <p className="text-xs text-slate-500 dark:text-slate-400">
                              {formatDate(t.date)} · {categoryLabel(t.category)}{" "}
                              ·{" "}
                              {t.accountId
                                ? (accountName.get(t.accountId) ?? "Account")
                                : "No account"}{" "}
                              ·{" "}
                              {t.source === "manual"
                                ? "added by you"
                                : t.source === "simplefin"
                                  ? "from bank sync"
                                  : "from bank file"}
                              {t.notes ? ` · ${t.notes}` : ""}
                            </p>
                          </div>
                          <span className="tabular-nums">
                            {formatMoney(t.amountUsdCents)}
                          </span>
                          <DeleteExpenseButton id={t.id} />
                        </div>
                        {t.source === "manual" && t.accountId ? (
                          <details className="mt-2">
                            <summary
                              className={`${buttonClass("secondary", "sm")} cursor-pointer list-none [&::-webkit-details-marker]:hidden`}
                            >
                              Edit
                            </summary>
                            <div className="mt-2">
                              <ExpenseForm
                                accounts={accounts.map((a) => ({
                                  id: a.id,
                                  name: a.name,
                                }))}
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
                          <BankRowControls
                            id={t.id}
                            category={t.category}
                            merchant={t.merchant}
                          />
                        ) : null}
                      </li>
                    ))}
                  </ul>
                  {data.moved.length > 0 && (
                    <Disclosure
                      className="mt-4 border-t border-slate-200 pt-3 dark:border-slate-800"
                      summary={`Moved money, not spending: ${data.moved.length} ${data.moved.length === 1 ? "row" : "rows"} (${formatMoney(data.movedOutCents)} out, ${formatMoney(data.movedInCents)} in)`}
                    >
                      <p className="mb-2 text-xs text-slate-500 dark:text-slate-400">
                        Transfers, card and loan payments, and money coming in.
                        They aren&apos;t in the total above.
                      </p>
                      <ul className="divide-y divide-slate-200 dark:divide-slate-800">
                        {data.moved.map((t) => (
                          <li
                            key={t.id}
                            className="flex items-center gap-3 py-2"
                          >
                            <div className="min-w-0 flex-1">
                              <p className="truncate text-sm">
                                {t.description || t.merchant || "Transaction"}
                              </p>
                              <p className="text-xs text-slate-500 dark:text-slate-400">
                                {formatDate(t.date)} · {MOVED_LABEL[t.moved!]} ·{" "}
                                {t.accountId
                                  ? (accountName.get(t.accountId) ?? "Account")
                                  : "No account"}
                              </p>
                            </div>
                            <span className="tabular-nums text-sm">
                              {formatMoney(t.amountUsdCents)}
                            </span>
                            {t.moved !== "transfer" &&
                              t.moved !== "not_spending" && (
                                <CountAsSpendingButton
                                  id={t.id}
                                  marked={t.moved === "marked"}
                                />
                              )}
                          </li>
                        ))}
                      </ul>
                    </Disclosure>
                  )}
                </div>
                <aside>
                  <h3 className="mb-2 text-xs font-semibold text-slate-500 dark:text-slate-400">
                    By category
                  </h3>
                  <ul className="grid gap-1 text-sm">
                    {data.totalsByCategory.map((c) => (
                      <li
                        key={c.category}
                        className="flex justify-between gap-2"
                      >
                        <span>{categoryLabel(c.category)}</span>
                        <span className="tabular-nums">
                          {formatMoney(c.totalCents)}
                        </span>
                      </li>
                    ))}
                  </ul>
                </aside>
              </div>
            )}
          </Card>
          <div id="add-expense" className="scroll-mt-4">
            <Card title="Add expense">
              <ExpenseForm
                accounts={accounts.map((a) => ({ id: a.id, name: a.name }))}
                today={today}
              />
            </Card>
          </div>
        </>
      )}
    </div>
  );
}
