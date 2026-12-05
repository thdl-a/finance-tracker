import Link from "next/link";
import { Suspense } from "react";
import { requireProfile } from "@/server/profile-context";
import { loadOverview } from "@/services/overview";
import { updateBalancesAction } from "@/app/actions/setup";
import { ActionForm } from "@/components/action-form";
import { Button, Card, Empty, Input, PageHeader } from "@/components/ui";
import { today } from "@/core/dates";
import { statementCloseDate } from "@/core/statements";

const GROUPS: { label: string; types: string[]; hint?: string }[] = [
  { label: "Bank & cash", types: ["checking", "savings", "hysa"] },
  { label: "Credit cards", types: ["credit_card"], hint: "amount owed" },
  { label: "Loans", types: ["loan"], hint: "amount owed" },
  { label: "Retirement & investments", types: ["401k", "roth_ira", "brokerage", "hsa"] },
  { label: "Other assets", types: ["asset"] },
];

export default function BalancesPage() {
  return (
    <>
      <PageHeader title="Update balances" subtitle="Change only what moved. Each save adds a dated snapshot — history and trends are kept, and the save can be undone." />
      <Suspense fallback={<p className="text-sm text-slate-500">Loading…</p>}>
        <BalancesForm />
      </Suspense>
    </>
  );
}

const dollars = (c: number) => (c / 100).toFixed(2);

async function BalancesForm() {
  const { db } = await requireProfile();
  const o = await loadOverview(db);
  if (o.accounts.length === 0) {
    return (
      <Empty>
        No accounts yet. <Link href="/setup" className="underline">Run the setup</Link> first.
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
        if (rows.length === 0) return null;
        return (
          <Card key={g.label} title={`${g.label}${g.hint ? ` (${g.hint})` : ""}`}>
            {g.types.includes("credit_card") && <p className="mb-2 text-xs text-slate-500">Optional second box: your latest statement balance, to see what to pay to avoid interest. Needs the card&apos;s statement and due days (Setup → Credit cards).</p>}
            <div className="grid gap-2">
              {rows.map((a) => {
                const card = o.cards.find((c) => c.accountId === a.id);
                return (
                  <label key={a.id} className={`grid items-center gap-3 text-sm ${card ? "grid-cols-[1fr_10rem_10rem]" : "grid-cols-[1fr_10rem]"}`}>
                    <span>
                      {a.name}
                      {card && <span className="text-slate-500"> ••{card.last4}</span>}
                      <span className="block text-xs text-slate-400">last updated {a.asOf ?? "never"}</span>
                    </span>
                    <span className="relative">
                      <span className="pointer-events-none absolute left-2.5 top-1.5 text-slate-400">$</span>
                      <input type="hidden" name={`orig_${a.id}`} value={dollars(a.balanceCents)} />
                      <Input name={`bal_${a.id}`} defaultValue={dollars(a.balanceCents)} inputMode="decimal" className="w-full pl-6 text-right tabular-nums" />
                    </span>
                    {card && (
                      <span className="relative" title="Optional: the balance on your latest statement">
                        <span className="pointer-events-none absolute left-2.5 top-1.5 text-slate-400">$</span>
                        <input type="hidden" name={`origstmt_${a.id}`} value={card.statementBalanceCents == null ? "" : dollars(card.statementBalanceCents)} />
                        <input type="hidden" name={`stmtcycle_${a.id}`} value={newStatementCycle(card) ? "new" : ""} />
                        <Input
                          name={`stmt_${a.id}`}
                          aria-label={`${a.name} statement balance`}
                          placeholder="statement"
                          defaultValue={card.statementBalanceCents == null ? "" : dollars(card.statementBalanceCents)}
                          inputMode="decimal"
                          className="w-full pl-6 text-right tabular-nums"
                        />
                      </span>
                    )}
                  </label>
                );
              })}
            </div>
          </Card>
        );
      })}
      <div>
        <Button>Save changes</Button>
      </div>
    </ActionForm>
  );
}

/** A statement has closed since the one on file, so re-entering the same amount still records the new cycle. */
function newStatementCycle(card: { statementDay?: number | null; statementDate?: string | null }) {
  const closed = statementCloseDate(today(), card.statementDay);
  return closed != null && (card.statementDate == null || closed > card.statementDate);
}
