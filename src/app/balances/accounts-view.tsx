/** Accounts at a glance: a card per group, one line per account; tap a line for the details. */
import { connection } from "next/server";
import { requireProfile } from "@/server/profile-context";
import { loadOverview, type Overview } from "@/services/overview";
import { balanceSnapshots, syncLinks } from "@/db/schema";
import { updateBalancesAction } from "@/app/actions/setup";
import { ActionForm } from "@/components/action-form";
import { Button, ButtonLink, cx, Empty, Input } from "@/components/ui";
import { FOCUS_RING } from "@/components/button-styles";
import { accountGroups, brandMark, updatedAgo } from "@/core/accounts-view";
import { officialNameUnder } from "@/core/card-names";
import { addMonths, formatDate, today } from "@/core/dates";
import { formatMoney, formatPct } from "@/core/money";
import { statementDueDate } from "@/core/statements";

/** Read once per request, after connection(): the page is rendered for this moment. */
const currentTime = () => Date.now();

type Account = Overview["accounts"][number];
type CardRow = Overview["cards"][number];
type LoanRow = Overview["loans"][number];

const TYPE_LABEL: Record<string, string> = {
  checking: "Checking",
  savings: "Savings",
  hysa: "High-yield savings",
  credit_card: "Credit card",
  loan: "Loan",
  "401k": "401(k)",
  roth_ira: "Roth IRA",
  brokerage: "Brokerage",
  hsa: "HSA",
  asset: "Asset",
};

const NETWORK: Record<string, string> = { visa: "VISA", mastercard: "MC", amex: "AMEX", discover: "DISC", store: "STORE" };

export async function AccountsView() {
  const { db } = await requireProfile();
  const [o, snaps, links] = await Promise.all([loadOverview(db), db.select().from(balanceSnapshots), db.select().from(syncLinks)]);
  if (o.accounts.length === 0) {
    return <Empty action={<ButtonLink href="/setup">Go to Setup</ButtonLink>}>Add your accounts in Setup and they&apos;ll be listed here.</Empty>;
  }
  // "Updated 2 hours ago" depends on the time now.
  await connection();
  const now = currentTime();
  const day = today();
  const syncedAt = new Map(links.map((l) => [l.accountId, l.lastSyncedAt]));

  return (
    <div className="mx-auto grid max-w-2xl gap-4">
      {accountGroups(o.accounts, snaps, addMonths(day, -1)).map((g) => {
        const up = (g.change?.cents ?? 0) > 0;
        // Owing more is bad news; owning more is good news.
        const good = up !== g.isLiability;
        return (
          <section key={g.key} aria-label={g.label} className="overflow-hidden rounded-2xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
            <header className="px-4 py-3">
              <div className="flex items-baseline justify-between gap-3">
                <h2 className="text-lg font-semibold">{g.label}</h2>
                <span className="text-lg font-semibold tabular-nums">{formatMoney(g.totalCents)}</span>
              </div>
              <div className="flex justify-between gap-3 text-sm text-slate-600 dark:text-slate-400">
                <span>
                  {g.change && g.change.cents !== 0 && (
                    <>
                      <span className={cx("font-medium tabular-nums", good ? "text-green-700 dark:text-green-400" : "text-rose-700 dark:text-rose-400")}>
                        <span aria-hidden>{up ? "↗" : "↘"} </span>
                        <span className="sr-only">{up ? "Up " : "Down "}</span>
                        {formatMoney(Math.abs(g.change.cents))}
                        {g.change.ratio != null && ` (${formatPct(Math.abs(g.change.ratio), 1)})`}
                      </span>{" "}
                      1 month
                    </>
                  )}
                </span>
                {g.share != null && (
                  <span>
                    {formatPct(g.share, 0)} of {g.isLiability ? "debts" : "assets"}
                  </span>
                )}
              </div>
            </header>
            <ul>
              {g.accounts.map((a) => (
                <li key={a.id} className="border-t border-slate-100 dark:border-slate-800">
                  <Row
                    account={a}
                    card={o.cards.find((c) => c.accountId === a.id)}
                    loan={o.loans.find((l) => l.accountId === a.id)}
                    ago={updatedAgo(a.asOf, a.balanceFrom === "bank" ? (syncedAt.get(a.id) ?? null) : null, day, now)}
                  />
                </li>
              ))}
            </ul>
          </section>
        );
      })}
    </div>
  );
}

function Row({ account: a, card, loan, ago }: { account: Account; card?: CardRow; loan?: LoanRow; ago: string }) {
  const bank = card?.product?.issuer ?? a.institution ?? a.name;
  const limit = card?.creditLimitCents;
  const used = limit ? Math.max(0, a.balanceCents / limit) : null;
  return (
    <details className="group">
      <summary className={cx("flex cursor-pointer list-none items-center gap-3 px-4 py-3 hover:bg-slate-50 dark:hover:bg-slate-800/60 [&::-webkit-details-marker]:hidden", FOCUS_RING)}>
        <Mark bank={bank} card={card} />
        <span className="min-w-0 flex-1">
          <span className="line-clamp-2 font-medium [overflow-wrap:anywhere]">
            {a.name}
            {card && !a.name.includes(card.last4) && <span className="text-slate-500 dark:text-slate-400"> ••{card.last4}</span>}
          </span>
          {card && officialNameUnder(card) && <span className="block text-sm text-slate-600 [overflow-wrap:anywhere] dark:text-slate-400">{officialNameUnder(card)}</span>}
          <span className="flex items-center gap-2 text-sm text-slate-500 dark:text-slate-400">
            {TYPE_LABEL[a.type] ?? a.type}
            {used != null && <Usage used={used} />}
          </span>
        </span>
        <span className="shrink-0 text-right">
          <span className="block font-medium tabular-nums">{formatMoney(a.balanceCents, a.currency)}</span>
          <span className="block text-sm text-slate-500 dark:text-slate-400">{ago}</span>
        </span>
      </summary>
      <div className="grid gap-3 bg-slate-50 px-4 py-3 text-sm dark:bg-slate-950/60">
        <Details account={a} card={card} loan={loan} />
        <Edit account={a} card={card} />
      </div>
    </details>
  );
}

/** A small drawing of the card (bank color, network, last 4), or the bank's initials. */
function Mark({ bank, card }: { bank: string; card?: CardRow }) {
  const { tile, initials } = brandMark(bank);
  if (!card) {
    return (
      <span aria-hidden className={cx("flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-sm font-bold text-white", tile)}>
        {initials}
      </span>
    );
  }
  return (
    <span aria-hidden className={cx("flex h-10 w-14 shrink-0 flex-col justify-between rounded-md p-1 text-[9px] font-bold leading-none text-white ring-1 ring-white/20", tile)}>
      <span className="flex items-center justify-between">
        <span className="truncate">{bank.split(" ")[0]}</span>
        <span className="h-2 w-2.5 shrink-0 rounded-[2px] bg-amber-300/80" />
      </span>
      <span className="flex items-end justify-between font-semibold">
        <span>{card.last4}</span>
        <span className="italic">{card.product ? NETWORK[card.product.network] : ""}</span>
      </span>
    </span>
  );
}

/** How much of the credit limit is in use. */
function Usage({ used }: { used: number }) {
  const color = used >= 0.7 ? "bg-rose-500" : used >= 0.3 ? "bg-orange-500" : "bg-teal-500";
  return (
    <span className="inline-block h-1.5 w-20 overflow-hidden rounded-full bg-slate-200 dark:bg-slate-700" role="img" aria-label={`${formatPct(used, 0)} of the limit used`}>
      <span className={cx("block h-full", color)} style={{ width: `${Math.min(100, used * 100)}%` }} />
    </span>
  );
}

function Details({ account: a, card, loan }: { account: Account; card?: CardRow; loan?: LoanRow }) {
  const rows: [string, string][] = [];
  if (a.institution) rows.push(["Bank", a.institution]);
  if (card) {
    if (card.creditLimitCents != null) {
      rows.push(["Credit limit", formatMoney(card.creditLimitCents)]);
      rows.push(["Available", formatMoney(card.creditLimitCents - a.balanceCents)]);
      if (card.creditLimitCents > 0) rows.push(["Limit used", formatPct(a.balanceCents / card.creditLimitCents, 0)]);
    }
    if (card.apr != null) rows.push(["APR", formatPct(card.apr)]);
    if (card.statementBalanceCents != null) rows.push(["Last statement", formatMoney(card.statementBalanceCents)]);
    if (card.statementDate && card.dueDay) rows.push(["Statement due", formatDate(statementDueDate(card.statementDate, card.dueDay))]);
    if (card.statementDay) rows.push(["Closes on day", String(card.statementDay)]);
    if (card.dueDay) rows.push(["Due on day", String(card.dueDay)]);
    rows.push(["Autopay", card.autopay ? "On" : "Off"]);
  }
  if (loan) {
    if (loan.rate != null) rows.push(["Interest rate", formatPct(loan.rate)]);
    if (loan.monthlyPaymentCents != null) rows.push(["Monthly payment", formatMoney(loan.monthlyPaymentCents)]);
    if (loan.dueDay) rows.push(["Due on day", String(loan.dueDay)]);
  }
  if (!a.isLiability && a.annualRate != null) rows.push([a.type === "savings" || a.type === "hysa" ? "APY" : "Expected return", formatPct(a.annualRate)]);
  if (a.minBalanceCents != null) rows.push(["Minimum to keep", formatMoney(a.minBalanceCents, a.currency)]);
  rows.push(["Balance as of", a.asOf ? formatDate(a.asOf) : "Not entered yet"]);
  return (
    <dl className="grid grid-cols-2 gap-x-4 gap-y-2 sm:grid-cols-3">
      {rows.map(([label, value]) => (
        <div key={label}>
          <dt className="text-slate-500 dark:text-slate-400">{label}</dt>
          <dd className="font-medium tabular-nums">{value}</dd>
        </div>
      ))}
    </dl>
  );
}

/** Type a new balance for this one account. */
function Edit({ account: a, card }: { account: Account; card?: CardRow }) {
  const value = (a.balanceCents / 100).toFixed(2);
  return (
    <ActionForm action={updateBalancesAction} className="flex flex-wrap items-end gap-2">
      <input type="hidden" name={`orig_${a.id}`} value={value} />
      <label className="grid gap-1">
        <span className="text-slate-600 dark:text-slate-400">{a.isLiability ? "New amount owed" : "New balance"}</span>
        <Input name={`bal_${a.id}`} defaultValue={value} inputMode="decimal" className="w-36 text-right tabular-nums" />
      </label>
      <Button>Save</Button>
      {card && (
        <ButtonLink variant="secondary" href="/cards">
          Card settings
        </ButtonLink>
      )}
    </ActionForm>
  );
}
