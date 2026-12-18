import type { ReactNode } from "react";
import { addRecurringAction } from "@/app/actions/setup";
import { pauseBillAction } from "@/app/setup/actions";
import { ActionForm } from "@/components/action-form";
import { DateField } from "@/components/date-field";
import { FREQUENCY_OPTIONS, MoneyField, SelectField, TextField } from "@/components/field";
import { Button, ButtonLink, Disclosure } from "@/components/ui";
import { nextChargeDate } from "@/core/bills";
import { CATEGORIES } from "@/core/categories";
import { addDays, formatDate, rollForward, today, type Frequency } from "@/core/dates";
import { paidToward } from "@/core/statements";
import { MarkPaid, type PayFrom } from "@/components/mark-paid";
import type { Overview } from "@/services/overview";
import type { SetupProgress } from "@/services/setup-progress";
import { anchorId, billPayOptions, DeleteButton, dollars, EditingTitle, FREQ_LABEL, grid, KIND_LABEL, List, moneyOr, RecordChips } from "@/app/setup/shared";

type Bill = Overview["recurring"][number];
const year = () => new Date().getFullYear();

/** `base` with `?edit=<id>` (or `&edit=`) added. */
const withEdit = (base: string, id: number) => `${base}${base.includes("?") ? "&" : "?"}edit=${id}#${anchorId(id)}`;

/** The next charge, and what's been marked paid toward it (bills paid from the bank). */
export function nextCharge(r: Bill, o: Overview) {
  const dueDay = o.cards.find((c) => c.accountId === r.paidWithAccountId)?.dueDay;
  const next = nextChargeDate(r, dueDay, today());
  return { next, paidCents: next ? paidToward(r.payments, next) : 0 };
}

/** " · next <date>", using the paying card's due date when the bill has no date of its own; " · paid ✓ for <date>" once paid. */
export function nextLabel(r: Bill, o: Overview) {
  const { next, paidCents } = nextCharge(r, o);
  if (!next) return "";
  if (paidCents > 0 && r.amountCents != null && paidCents >= r.amountCents) return ` · paid ✓ for ${formatDate(next)} · next ${formatDate(rollForward(r.nextChargeOn ?? next, r.frequency as Frequency, addDays(next, 1)))}`;
  return r.nextChargeOn ? ` · next ${formatDate(next)}` : ` · next ${formatDate(next)} (card due date)`;
}

/** "Mark paid" for a bill paid from the bank (one on a card is paid with the card), while its next charge isn't paid yet. */
function BillMarkPaid({ r, o, payFrom }: { r: Bill; o: Overview; payFrom: PayFrom }) {
  if (!r.active || r.amountCents == null || o.cards.some((c) => c.accountId === r.paidWithAccountId)) return null;
  const { next, paidCents } = nextCharge(r, o);
  if (!next || paidCents >= r.amountCents) return null;
  return <MarkPaid itemRef={`bill:${r.id}`} name={r.name} dueOn={next} amountCents={r.amountCents - paidCents} payFrom={payFrom} />;
}

/**
 * Add or edit a bill. The everyday fields show; type, category and currency sit under "More options"
 * (left on "Guess from name" when adding, so a new bill needs only the five fields). `base`: where Cancel
 * and a saved edit go back to.
 */
export function BillForm({ item, o, base }: { item?: Bill; o: Overview; base: string }) {
  const editing = !!item;
  const guess = editing ? [] : ([["", "Guess from name"]] as const);
  return (
    <ActionForm action={addRecurringAction} resetOnSuccess={!editing} doneHref={editing ? base : undefined} className="grid gap-4">
      {item && <input type="hidden" name="id" value={item.id} />}
      <div className={grid}>
        <TextField label="Name" name="name" required placeholder="Netflix, Phone, Gym…" defaultValue={item?.name} />
        <MoneyField label="Amount" name="amount" defaultValue={dollars(item?.amountCents)} hint="For a bill that changes, a typical month" />
        <SelectField label="How often" name="frequency" defaultValue={item?.frequency ?? "monthly"} options={[...FREQUENCY_OPTIONS]} />
        <DateField
          label="Next charge date"
          name="nextChargeOn"
          defaultValue={item?.nextChargeOn}
          hint="Leave blank for spending on a card: we use the card's due date"
          fromYear={year() - 1}
          toYear={year() + 2}
        />
        <SelectField
          label="Paid with"
          name="paidWithAccountId"
          defaultValue={item?.paidWithAccountId != null ? String(item.paidWithAccountId) : ""}
          options={billPayOptions(o, item?.paidWithAccountId)}
          hint="The card or account it comes out of"
        />
      </div>
      <Disclosure summary="More options" open={Boolean(item && item.currency !== "USD")}>
        <div className={grid}>
          <SelectField label="Type" name="kind" defaultValue={item?.kind ?? ""} options={[...guess, ["bill", "Bill"], ["subscription", "Subscription"]]} />
          <SelectField label="Category" name="category" defaultValue={item?.category ?? ""} options={[...guess, ...(Object.entries(CATEGORIES) as [string, string][])]} />
          <SelectField label="Currency" name="currency" defaultValue={item?.currency ?? "USD"} options={[["USD", "USD"], ["CAD", "CAD"], ["GBP", "GBP"], ["EUR", "EUR"]]} />
        </div>
      </Disclosure>
      <div className="flex flex-wrap items-center gap-2">
        <Button>{editing ? "Save changes" : "Add bill"}</Button>
        {editing && (
          <ButtonLink variant="ghost" href={base}>
            Cancel
          </ButtonLink>
        )}
      </div>
    </ActionForm>
  );
}

export function PauseButton({ bill }: { bill: Bill }) {
  return (
    <form action={pauseBillAction}>
      <input type="hidden" name="id" value={bill.id} />
      <input type="hidden" name="pause" value={bill.active ? "1" : "0"} />
      <Button variant="ghost" size="sm" aria-label={`${bill.active ? "Pause" : "Resume"} ${bill.name}`}>
        {bill.active ? "Pause" : "Resume"}
      </Button>
    </form>
  );
}

/**
 * Bills and subscriptions with Edit (and Resume on a paused one); the one being edited (`editId`) shows its
 * form in place, with Pause and Delete under it, away from the everyday buttons. Paused bills come last.
 * `base`: the page's own address.
 */
export function BillList({ o, editId, base, progress, empty, payFrom }: { o: Overview; editId: number | null; base: string; progress?: SetupProgress; empty: ReactNode; /** Show "Mark paid" (the Bills page). */ payFrom?: PayFrom }) {
  const bills = [...o.recurring].sort((a, b) => Number(b.active) - Number(a.active));
  return (
    <List
      empty={empty}
      items={bills.map((r) => ({
        key: r.id,
        chips: r.active && progress ? <RecordChips progress={progress} kind="recurring" id={r.id} /> : undefined,
        main: r.active ? (
          r.name
        ) : (
          <>
            {r.name} <span className="ml-1 rounded-full bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-700 dark:bg-slate-800 dark:text-slate-300">Paused</span>
          </>
        ),
        sub: r.active
          ? `${KIND_LABEL[r.kind] ?? "Bill"} · ${moneyOr(r.amountCents, "no amount yet,", r.currency)} ${FREQ_LABEL[r.frequency]?.toLowerCase()}${nextLabel(r, o)}${
              r.paidWithAccountId ? ` · paid with ${o.accounts.find((a) => a.id === r.paidWithAccountId)?.name ?? "?"}` : ""
            }`
          : `${moneyOr(r.amountCents, "no amount yet,", r.currency)} ${FREQ_LABEL[r.frequency]?.toLowerCase()} · not in your plan until you resume it`,
        actions:
          editId === r.id ? undefined : (
            <>
              {payFrom && <BillMarkPaid r={r} o={o} payFrom={payFrom} />}
              <ButtonLink variant="secondary" size="sm" href={withEdit(base, r.id)} aria-label={`Edit ${r.name}`}>
                Edit
              </ButtonLink>
              {!r.active && <PauseButton bill={r} />}
            </>
          ),
        editing:
          editId === r.id ? (
            <>
              <EditingTitle>{r.name}</EditingTitle>
              <BillForm item={r} o={o} base={base} />
              <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-slate-200 pt-3 dark:border-slate-800">
                <PauseButton bill={r} />
                <DeleteButton kind="recurring" id={r.id} label={`${KIND_LABEL[r.kind]?.toLowerCase() ?? "bill"} ${r.name}`} />
              </div>
            </>
          ) : undefined,
      }))}
    />
  );
}
