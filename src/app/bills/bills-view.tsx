/** Bills at a glance, like Accounts: a card per group, one line per bill; tap a line for the details. */
import Link from "next/link";
import { KIND_LABEL, anchorId, DeleteButton, EditingTitle, FREQ_LABEL } from "@/app/setup/shared";
import { ButtonLink, cx } from "@/components/ui";
import { FOCUS_RING } from "@/components/button-styles";
import { MarkPaid, type PayFrom } from "@/components/mark-paid";
import { brandMark } from "@/core/accounts-view";
import { billGroups, type BillGrouping, type BillLine } from "@/core/bills-view";
import { CATEGORIES } from "@/core/categories";
import { addDays, formatDate, rollForward, today, type Frequency } from "@/core/dates";
import { formatMoney } from "@/core/money";
import type { Overview } from "@/services/overview";
import { BillForm, nextCharge, PauseButton } from "./bill-parts";

type Bill = Overview["recurring"][number];
type Line = BillLine & { bill: Bill; paidFor: string | null; onCard: boolean; paidCents: number };

/** The bill's next charge still to pay, moving on past one that's marked paid. */
function lineOf(r: Bill, o: Overview): Line {
  const { next, paidCents } = nextCharge(r, o);
  const paid = !!next && paidCents > 0 && r.amountCents != null && paidCents >= r.amountCents;
  return {
    bill: r,
    id: r.id,
    name: r.name,
    amountCents: r.amountCents,
    frequency: r.frequency as Frequency,
    category: r.category ?? "other",
    // Counted from the bill's own date, so the 31st doesn't drift after a short month.
    dueOn: paid ? rollForward(r.nextChargeOn ?? next, r.frequency as Frequency, addDays(next, 1)) : next,
    paidFor: paid ? next : null,
    paidCents: paid ? 0 : paidCents,
    onCard: o.cards.some((c) => c.accountId === r.paidWithAccountId),
  };
}

export function billsHref(group: BillGrouping, extra: Record<string, string | number> = {}) {
  const q = new URLSearchParams(group === "type" ? { group } : {});
  for (const [k, v] of Object.entries(extra)) q.set(k, String(v));
  return q.size ? `/bills?${q}` : "/bills";
}

export function GroupToggle({ group }: { group: BillGrouping }) {
  const item = (g: BillGrouping, label: string) => (
    <Link
      href={billsHref(g)}
      aria-current={group === g ? "page" : undefined}
      className={cx(
        "inline-flex items-center rounded-md px-3 py-1.5 text-sm font-medium pointer-coarse:min-h-11",
        FOCUS_RING,
        group === g ? "bg-white text-slate-900 shadow-sm dark:bg-slate-700 dark:text-white" : "text-slate-700 hover:text-slate-900 dark:text-slate-300 dark:hover:text-white",
      )}
    >
      {label}
    </Link>
  );
  return (
    <nav aria-label="Group bills" className="inline-flex justify-self-start rounded-lg bg-slate-100 p-1 dark:bg-slate-800">
      {item("date", "By date")}
      {item("type", "By type")}
    </nav>
  );
}

export function BillsView({ o, group, editId, payFrom }: { o: Overview; group: BillGrouping; editId: number | null; payFrom: PayFrom }) {
  const now = today();
  const lines = o.recurring.map((r) => lineOf(r, o));
  const groups = billGroups(lines.filter((l) => l.bill.active), group, now);
  const paused = lines.filter((l) => !l.bill.active);
  const row = (l: Line) => (
    <li key={l.id} id={anchorId(l.id)} className="scroll-mt-4 border-t border-slate-100 dark:border-slate-800">
      {editId === l.id ? <Editing l={l} o={o} group={group} /> : <Row l={l} o={o} group={group} payFrom={payFrom} soon={!!l.dueOn && l.dueOn <= addDays(now, 7)} />}
    </li>
  );
  return (
    <>
      {groups.map((g) => (
        <Group key={g.key} label={g.label} total={`${formatMoney(g.totalCents)}${g.perMonth ? "/mo" : ""}`}>
          {g.items.map(row)}
        </Group>
      ))}
      {paused.length > 0 && (
        <Group label="Paused" hint="Not in your plan until you resume them">
          {paused.map(row)}
        </Group>
      )}
    </>
  );
}

function Group({ label, total, hint, children }: { label: string; total?: string; hint?: string; children: React.ReactNode }) {
  return (
    <section aria-label={label} className="overflow-hidden rounded-2xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
      <header className="px-4 py-3">
        <div className="flex items-baseline justify-between gap-3">
          <h2 className="text-lg font-semibold">{label}</h2>
          {total && <span className="text-lg font-semibold tabular-nums">{total}</span>}
        </div>
        {hint && <p className="text-sm text-slate-600 dark:text-slate-400">{hint}</p>}
      </header>
      <ul>{children}</ul>
    </section>
  );
}

function Row({ l, o, group, payFrom, soon }: { l: Line; o: Overview; group: BillGrouping; payFrom: PayFrom; soon: boolean }) {
  const r = l.bill;
  const { tile, initials } = brandMark(r.name);
  const account = o.accounts.find((a) => a.id === r.paidWithAccountId)?.name;
  const how = FREQ_LABEL[r.frequency]?.toLowerCase();
  // Bills paid from the bank can be marked paid; ones on a card are paid with the card.
  const payable = r.active && !l.onCard && r.amountCents != null && l.dueOn != null && !l.paidFor;
  const markPaid = payable && <MarkPaid itemRef={`bill:${r.id}`} name={r.name} dueOn={l.dueOn!} amountCents={r.amountCents! - l.paidCents} payFrom={payFrom} />;
  return (
    <>
      <details className="group">
        <summary className={cx("flex cursor-pointer list-none items-center gap-3 px-4 py-3 hover:bg-slate-50 dark:hover:bg-slate-800/60 [&::-webkit-details-marker]:hidden", FOCUS_RING)}>
          <span aria-hidden className={cx("flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-sm font-bold text-white", tile)}>
            {initials}
          </span>
          <span className="min-w-0 flex-1">
            <span className="line-clamp-2 font-medium [overflow-wrap:anywhere]">{r.name}</span>
            <span className="block text-sm text-slate-500 dark:text-slate-400">
              {account ?? "No account set"}
              {l.paidCents > 0 && <span> · {formatMoney(l.paidCents, r.currency)} paid</span>}
              {l.paidFor && <span className="text-green-700 dark:text-green-400"> · paid ✓ for {formatDate(l.paidFor)}</span>}
            </span>
          </span>
          <span className="shrink-0 text-right">
            <span className="block font-medium tabular-nums">{r.amountCents == null ? "No amount yet" : formatMoney(r.amountCents, r.currency)}</span>
            <span className="block text-sm text-slate-500 dark:text-slate-400">{!r.active ? how : l.dueOn ? formatDate(l.dueOn) : "no date"}</span>
          </span>
        </summary>
        <div className="grid gap-3 bg-slate-50 px-4 py-3 text-sm dark:bg-slate-950/60">
          <dl className="grid grid-cols-2 gap-x-4 gap-y-2 sm:grid-cols-3">
            {[
              ["Type", KIND_LABEL[r.kind] ?? "Bill"],
              ["Category", (CATEGORIES as Record<string, string>)[l.category] ?? "Other"],
              ["How often", FREQ_LABEL[r.frequency] ?? r.frequency],
              ["Paid with", account ?? "Not set"],
              ["Next charge", !r.active ? "Paused" : l.dueOn ? `${formatDate(l.dueOn)}${r.nextChargeOn ? "" : " (card due date)"}` : "No date yet"],
            ].map(([label, value]) => (
              <div key={label}>
                <dt className="text-slate-500 dark:text-slate-400">{label}</dt>
                <dd className="font-medium">{value}</dd>
              </div>
            ))}
          </dl>
          <div className="flex flex-wrap items-center gap-2">
            {!soon && markPaid}
            <ButtonLink variant="secondary" size="sm" href={`${billsHref(group, { edit: r.id })}#${anchorId(r.id)}`} aria-label={`Edit ${r.name}`}>
              Edit
            </ButtonLink>
            {!r.active && <PauseButton bill={r} />}
          </div>
        </div>
      </details>
      {/* Due within a week: Mark paid is on the line itself. */}
      {soon && markPaid && <div className="flex justify-end px-4 pb-3">{markPaid}</div>}
    </>
  );
}

function Editing({ l, o, group }: { l: Line; o: Overview; group: BillGrouping }) {
  const r = l.bill;
  return (
    <div className="border-y border-blue-200 bg-blue-50/60 p-4 dark:border-blue-900 dark:bg-blue-950/30">
      <EditingTitle>{r.name}</EditingTitle>
      <BillForm item={r} o={o} base={billsHref(group)} />
      <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-slate-200 pt-3 dark:border-slate-800">
        <PauseButton bill={r} />
        <DeleteButton kind="recurring" id={r.id} label={`${KIND_LABEL[r.kind]?.toLowerCase() ?? "bill"} ${r.name}`} />
      </div>
    </div>
  );
}
