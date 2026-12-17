import { Suspense } from "react";
import { requireProfile } from "@/server/profile-context";
import { loadOverview } from "@/services/overview";
import { updateBalancesAction } from "@/app/actions/setup";
import { ActionForm } from "@/components/action-form";
import {
  Button,
  ButtonLink,
  Card,
  Empty,
  Input,
  PageHeader,
} from "@/components/ui";
import { formatDate, today } from "@/core/dates";
import { statementCloseDate } from "@/core/statements";
import { PageSkeleton } from "@/components/page-skeleton";
import { AccountsView } from "./accounts-view";

const GROUPS: { label: string; types: string[]; hint?: string }[] = [
  { label: "Bank & cash", types: ["checking", "savings", "hysa"] },
  { label: "Credit cards", types: ["credit_card"], hint: "how much you owe" },
  { label: "Loans", types: ["loan"], hint: "how much you owe" },
  {
    label: "Retirement & investments",
    types: ["401k", "roth_ira", "brokerage", "hsa"],
  },
  { label: "Other assets", types: ["asset"] },
];

export default function AccountsPage({ searchParams }: PageProps<"/balances">) {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <AccountsContent searchParams={searchParams} />
    </Suspense>
  );
}

/** The list by default; `?edit=1` is the form for typing many balances at once. */
async function AccountsContent({ searchParams }: { searchParams: PageProps<"/balances">["searchParams"] }) {
  const editing = (await searchParams).edit === "1";
  return (
    <>
      <PageHeader
        title={editing ? "Update balances" : "Accounts"}
        subtitle={
          editing
            ? "Type the new balance for anything that changed. We keep the old ones to show your progress, and every save can be undone. Got a new account or card? Add it in Setup."
            : undefined
        }
        actions={
          <>
            <ButtonLink variant="secondary" href={editing ? "/balances" : "/balances?edit=1"}>
              {editing ? "Back to accounts" : "Update all"}
            </ButtonLink>
            <ButtonLink variant="secondary" href="/bank-sync">
              Bank sync
            </ButtonLink>
          </>
        }
      />
      {editing ? <BalancesForm /> : <AccountsView />}
    </>
  );
}

const dollars = (c: number) => (c / 100).toFixed(2);

async function BalancesForm() {
  const { db } = await requireProfile();
  const o = await loadOverview(db);
  if (o.accounts.length === 0) {
    return (
      <Empty action={<ButtonLink href="/setup">Go to Setup</ButtonLink>}>
        Nothing to update yet. Once you&apos;ve added your accounts in Setup,
        come here after payday to type in new balances.
      </Empty>
    );
  }
  return (
    <ActionForm action={updateBalancesAction} className="grid gap-6">
      <label className="flex items-center gap-2 text-sm">
        As of <Input type="date" name="asOf" defaultValue={today()} />
      </label>
      {GROUPS.map((g) => {
        const rows = o.accounts.filter((a) => g.types.includes(a.type));
        const hasCard = g.types.includes("credit_card");
        if (rows.length === 0) return null;
        return (
          <Card
            key={g.label}
            title={`${g.label}${g.hint ? ` (${g.hint})` : ""}`}
          >
            {g.types.includes("credit_card") && (
              <p className="mb-2 text-sm text-slate-600 dark:text-slate-400">
                Optional: your latest statement balance shows what to pay to
                avoid interest. It needs the card&apos;s statement and due days
                (edit them on the Cards page).
              </p>
            )}
            <div className="grid gap-2">
              <div
                className={`hidden items-end gap-3 text-xs font-medium text-slate-600 sm:grid dark:text-slate-400 ${hasCard ? "sm:grid-cols-[1fr_10rem_10rem]" : "sm:grid-cols-[1fr_10rem]"}`}
                aria-hidden
              >
                <span />
                <span className="text-right">Balance today</span>
                {hasCard && (
                  <span className="text-right">Last statement (optional)</span>
                )}
              </div>
              {rows.map((a) => {
                const card = o.cards.find((c) => c.accountId === a.id);
                return (
                  <div
                    key={a.id}
                    className={`grid grid-cols-1 items-center gap-2 border-t border-slate-100 pt-2 text-sm first:border-t-0 first:pt-0 sm:gap-3 sm:border-t-0 sm:pt-0 ${card ? "sm:grid-cols-[1fr_10rem_10rem]" : "sm:grid-cols-[1fr_10rem]"}`}
                  >
                    <span>
                      {a.name}
                      {card && (
                        <span className="text-slate-500 dark:text-slate-400">
                          {" "}
                          ••{card.last4}
                        </span>
                      )}
                      <span className="block text-xs text-slate-500 dark:text-slate-400">
                        last updated {a.asOf ? formatDate(a.asOf) : "never"}
                      </span>
                    </span>
                    <span className="grid gap-0.5">
                      <span
                        className="text-xs font-medium text-slate-600 sm:hidden dark:text-slate-400"
                        aria-hidden
                      >
                        Balance today
                      </span>
                      <span className="relative">
                        <span className="pointer-events-none absolute inset-y-0 left-2.5 flex items-center text-slate-500 dark:text-slate-400">
                          $
                        </span>
                        <input
                          type="hidden"
                          name={`orig_${a.id}`}
                          value={dollars(a.balanceCents)}
                        />
                        <Input
                          name={`bal_${a.id}`}
                          aria-label={`${a.name} balance today`}
                          defaultValue={dollars(a.balanceCents)}
                          inputMode="decimal"
                          className="w-full pl-6 text-right tabular-nums"
                        />
                      </span>
                    </span>
                    {card && (
                      <span
                        className="grid gap-0.5"
                        title="Optional: the balance on your latest statement"
                      >
                        <span
                          className="text-xs font-medium text-slate-600 sm:hidden dark:text-slate-400"
                          aria-hidden
                        >
                          Last statement (optional)
                        </span>
                        <span className="relative">
                          <span className="pointer-events-none absolute inset-y-0 left-2.5 flex items-center text-slate-500 dark:text-slate-400">
                            $
                          </span>
                          <input
                            type="hidden"
                            name={`origstmt_${a.id}`}
                            value={
                              card.statementBalanceCents == null ||
                              newStatementCycle(card)
                                ? ""
                                : dollars(card.statementBalanceCents)
                            }
                          />
                          <input
                            type="hidden"
                            name={`stmtcycle_${a.id}`}
                            value={newStatementCycle(card) ? "new" : ""}
                          />
                          <Input
                            name={`stmt_${a.id}`}
                            aria-label={`${a.name} statement balance`}
                            placeholder={
                              newStatementCycle(card) ? "new statement" : "optional"
                            }
                            defaultValue={
                              card.statementBalanceCents == null ||
                              newStatementCycle(card)
                                ? ""
                                : dollars(card.statementBalanceCents)
                            }
                            inputMode="decimal"
                            className="w-full pl-6 text-right tabular-nums"
                          />
                        </span>
                      </span>
                    )}
                  </div>
                );
              })}
            </div>
          </Card>
        );
      })}
      <div className="sticky bottom-[calc(4rem+env(safe-area-inset-bottom))] -mx-1 border-t border-slate-200 bg-white/95 px-1 py-3 backdrop-blur md:bottom-0 dark:border-slate-800 dark:bg-slate-950/95">
        <Button>Save changes</Button>
      </div>
    </ActionForm>
  );
}

/** A statement has closed since the one on file: its box starts empty, and any amount typed (even the same) records it. */
function newStatementCycle(card: {
  statementDay?: number | null;
  statementDate?: string | null;
}) {
  const closed = statementCloseDate(today(), card.statementDay);
  return (
    closed != null &&
    (card.statementDate == null || closed > card.statementDate)
  );
}
