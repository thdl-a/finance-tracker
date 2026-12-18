"use client";

import { useEffect, useRef, useState } from "react";
import { updateRowsAction } from "@/app/actions/spending";
import { ActionForm } from "@/components/action-form";
import { FOCUS_RING } from "@/components/button-styles";
import { Button, Chevron, cx, Select } from "@/components/ui";
import { useToast } from "@/components/undo-toast";
import { CATEGORIES, categoryLabel } from "@/core/categories";
import { formatDate } from "@/core/dates";
import { formatMoney } from "@/core/money";
import { BankRowControls } from "./bank-row";
import { DeleteExpenseButton } from "./delete-button";
import { ExpenseForm } from "./expense-form";
import { groupByDay, pageEnd } from "./group-days";

export interface SpendingItem {
  id: number;
  date: string;
  amountCents: number;
  amountUsdCents: number;
  category: string;
  accountId: number | null;
  merchant: string | null;
  description: string | null;
  notes: string | null;
  source: string;
}

type AccountOption = { id: number; name: string };

const PAGE = 20;
const nameOf = (t: SpendingItem) => t.description || t.merchant || categoryLabel(t.category);
const SOURCE: Record<string, string> = { manual: "added by you", simplefin: "from bank sync" };

/**
 * The month's spending by day. Tap a row to edit or delete it; tick rows to change several at once.
 * Long months start with the latest days and grow with "Show more".
 */
export function SpendingList({ rows, accounts, today }: { rows: SpendingItem[]; accounts: AccountOption[]; today: string }) {
  const [size, setSize] = useState(PAGE);
  const [ticked, setTicked] = useState<ReadonlySet<number>>(new Set());
  const firstNew = useRef<number | null>(null);
  const list = useRef<HTMLDivElement>(null);

  const end = pageEnd(rows, size);
  const shown = rows.slice(0, end);
  const left = rows.length - end;
  // Rows that were deleted or left out of spending since they were ticked don't count.
  const selected = shown.filter((r) => ticked.has(r.id)).map((r) => r.id);
  const all = selected.length === shown.length;
  const canSelect = rows.length > 1;

  // "Show more" moves the keyboard to the first row it added.
  useEffect(() => {
    if (firstNew.current == null) return;
    list.current?.querySelector<HTMLElement>(`[data-row="${firstNew.current}"] summary`)?.focus();
    firstNew.current = null;
  }, [end]);

  function show(next: number) {
    firstNew.current = rows[end]?.id ?? null;
    setSize(next);
  }

  function tick(id: number, on: boolean) {
    setTicked((prev) => {
      const next = new Set(prev);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });
  }

  return (
    <div ref={list}>
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 border-b border-slate-200 pb-2 text-sm text-slate-600 dark:border-slate-800 dark:text-slate-400">
        {canSelect && (
          <label className="flex cursor-pointer items-center gap-3 pointer-coarse:min-h-11">
            <TriState checked={all} some={selected.length > 0} onChange={(on) => setTicked(on ? new Set(shown.map((r) => r.id)) : new Set())} />
            Select all shown
          </label>
        )}
        <span>{left > 0 ? `${shown.length} of ${rows.length} shown` : `${rows.length} ${rows.length === 1 ? "row" : "rows"}`}</span>
      </div>

      {groupByDay(shown).map((d) => (
        <div key={d.date} className="pt-4">
          <h3 id={`day-${d.date}`} className="flex justify-between gap-3 pb-1 text-sm font-semibold text-slate-700 dark:text-slate-300">
            <span>{formatDate(d.date)}</span>
            {d.rows.length > 1 && <span className="font-normal tabular-nums text-slate-600 dark:text-slate-400">{formatMoney(d.totalCents)}</span>}
          </h3>
          <ul aria-labelledby={`day-${d.date}`} className="-mx-2 divide-y divide-slate-200 border-t border-slate-200 dark:divide-slate-800 dark:border-slate-800">
            {d.rows.map((t) => (
              <Row key={t.id} t={t} accounts={accounts} today={today} ticked={canSelect ? ticked.has(t.id) : undefined} onTick={(on) => tick(t.id, on)} />
            ))}
          </ul>
        </div>
      ))}

      {left > 0 && (
        <div className="mt-4 flex flex-wrap gap-2">
          <Button type="button" variant="secondary" onClick={() => show(end + PAGE)}>
            Show more
          </Button>
          <Button type="button" variant="ghost" onClick={() => show(rows.length)}>
            Show all {rows.length}
          </Button>
        </div>
      )}

      {selected.length > 0 && <BulkBar ids={selected} onDone={() => setTicked(new Set())} />}
    </div>
  );
}

/** A checkbox that can also be half-ticked: some of the rows, not all. */
function TriState({ checked, some, onChange }: { checked: boolean; some: boolean; onChange: (on: boolean) => void }) {
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (ref.current) ref.current.indeterminate = some && !checked;
  }, [some, checked]);
  return <input ref={ref} type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} className="size-4 accent-blue-600 dark:accent-blue-400" />;
}

function Row({ t, accounts, today, ticked, onTick }: { t: SpendingItem; accounts: AccountOption[]; today: string; ticked?: boolean; onTick: (on: boolean) => void }) {
  // The form is only built once the row is opened: a month can have a hundred rows.
  const [opened, setOpened] = useState(false);
  const name = nameOf(t);
  const label = `${name}, ${formatMoney(t.amountUsdCents)} on ${formatDate(t.date)}`;
  const source = SOURCE[t.source] ?? "from bank file";
  return (
    <li data-row={t.id} className={cx("flex items-start gap-1 px-2 py-1 sm:gap-2", ticked && "bg-blue-50 dark:bg-blue-950/50")}>
      {ticked !== undefined && (
        <label className="-ml-2 flex shrink-0 cursor-pointer items-start p-2 pt-2.5 pointer-coarse:min-h-11 pointer-coarse:pr-3">
          <input type="checkbox" checked={ticked} onChange={(e) => onTick(e.target.checked)} aria-label={`Select ${label}`} className="size-4 accent-blue-600 dark:accent-blue-400" />
        </label>
      )}
      <details className="group min-w-0 flex-1" onToggle={(e) => e.currentTarget.open && setOpened(true)}>
        <summary className={cx("flex cursor-pointer list-none items-start gap-2 rounded-lg py-1.5 pl-1 pr-0.5 hover:bg-slate-50 sm:px-1.5 pointer-coarse:min-h-11 dark:hover:bg-slate-800/60 [&::-webkit-details-marker]:hidden", FOCUS_RING)}>
          <span className="min-w-0 flex-1">
            <span className="block font-medium [overflow-wrap:anywhere]">{name}</span>
            <span className="block text-sm text-slate-600 dark:text-slate-400">
              {categoryLabel(t.category)} · {t.accountId ? (accounts.find((a) => a.id === t.accountId)?.name ?? "Account") : "No account"}
              {/* On a phone this is inside the row. */}
              <span className="max-sm:hidden"> · {source}</span>
              {t.notes ? ` · ${t.notes}` : ""}
            </span>
          </span>
          <span className="shrink-0 tabular-nums">{formatMoney(t.amountUsdCents)}</span>
          <Chevron className="mt-1 text-slate-500 group-open:rotate-90 dark:text-slate-400" />
        </summary>
        {opened && (
          <div className="grid gap-3 px-1.5 pb-3 pt-2">
            <p className="text-sm text-slate-600 sm:hidden dark:text-slate-400">{source.charAt(0).toUpperCase() + source.slice(1)}</p>
            {t.source !== "manual" ? (
              <BankRowControls id={t.id} category={t.category} merchant={t.merchant} />
            ) : t.accountId ? (
              <ExpenseForm
                accounts={accounts}
                today={today}
                edit={{ id: t.id, date: t.date, amount: (t.amountCents / 100).toFixed(2), category: t.category, accountId: t.accountId, description: t.description ?? "", notes: t.notes ?? "" }}
              />
            ) : (
              <p className="text-sm text-slate-600 dark:text-slate-400">The account it was on was deleted, so it can&apos;t be edited.</p>
            )}
            <DeleteExpenseButton id={t.id} name={label} className="border-t border-slate-200 pt-3 sm:hidden dark:border-slate-800" />
          </div>
        )}
      </details>
      <DeleteExpenseButton id={t.id} name={label} className="mt-1 max-sm:hidden" />
    </li>
  );
}

/** Change every ticked row at once: a category, or leave them out of spending. One change in History. */
function BulkBar({ ids, onDone }: { ids: number[]; onDone: () => void }) {
  const toast = useToast();
  return (
    <div
      role="region"
      aria-label="Selected rows"
      className="sticky bottom-[calc(4rem+env(safe-area-inset-bottom))] z-20 mt-4 rounded-xl border border-slate-300 bg-white p-3 shadow-lg md:bottom-4 dark:border-slate-600 dark:bg-slate-900"
    >
      <ActionForm
        action={async (state, fd) => {
          const res = await updateRowsAction(state, fd);
          if (res?.ok) {
            // The bar goes away with the selection, so the result shows at the bottom of the screen.
            toast({ message: res.ok, tone: "ok" });
            onDone();
          }
          return res;
        }}
        className="flex flex-wrap items-center gap-2 text-sm"
      >
        {ids.map((id) => (
          <input key={id} type="hidden" name="ids" value={id} />
        ))}
        <span role="status" className="font-medium max-sm:-order-2 max-sm:mr-auto sm:mr-2">
          {ids.length} selected
        </span>
        <Select name="category" defaultValue="" aria-label="New category for the selected rows" className="min-w-0 max-sm:w-full">
          <option value="" disabled>
            Category…
          </option>
          {Object.entries(CATEGORIES).map(([k, l]) => (
            <option key={k} value={k}>
              {l}
            </option>
          ))}
        </Select>
        <Button variant="secondary" size="sm" name="op" value="category" className="max-sm:flex-1">
          Change category
        </Button>
        <Button variant="secondary" size="sm" name="op" value="moved" className="max-sm:flex-1">
          Not spending
        </Button>
        {/* On a phone: beside the count, above the rest. */}
        <Button type="button" variant="ghost" size="sm" onClick={onDone} className="max-sm:-order-1 sm:ml-auto">
          Clear
        </Button>
      </ActionForm>
    </div>
  );
}
