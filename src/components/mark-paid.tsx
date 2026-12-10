"use client";

import { useActionState, useEffect, useId, useRef, useState, useTransition, type FormEvent } from "react";
import { formatDate } from "@/core/dates";
import { markPaidAction, type MarkPaidState } from "@/app/actions/payments";
import { Button, FormPendingContext } from "./button";
import { DateField } from "./date-field";
import { MoneyField, SelectField } from "./field";
import { useToast } from "./undo-toast";

/** What "Mark paid" needs from the page: the accounts a payment can come from, and today's date. */
export interface PayFrom {
  accounts: { id: number; name: string }[];
  /** Usual account by item ("bill:7" → its bank account); else the first checking account. */
  defaultFor?: Record<string, number>;
  defaultId?: number | null;
  today: string;
}

const dollars = (c: number) => (c / 100).toFixed(2);

/**
 * "Mark paid" for one due date: opens a small form (amount, date paid, paid from), filled in with what's
 * due, today and the usual account. Saving moves the money and shows "Marked … paid" with Undo.
 *
 * `inline` (the Dashboard): an amount box sits next to the button, filled in with what's due (the
 * minimum, the statement balance, or whatever the card's way of paying sends). Mark paid saves that
 * amount, paid today from the usual account; "Other date or account" opens the full form.
 */
export function MarkPaid({
  itemRef,
  name,
  dueOn,
  amountCents,
  payFrom,
  inline,
}: {
  itemRef: string;
  name: string;
  dueOn: string;
  amountCents: number | null;
  payFrom: PayFrom;
  inline?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const prefill = amountCents != null && amountCents > 0 ? dollars(amountCents) : "";
  const [amount, setAmount] = useState(prefill);
  // After a partial payment the amount due changes: start again from the new one.
  const [prefillSeen, setPrefillSeen] = useState(prefill);
  if (prefill !== prefillSeen) {
    setPrefillSeen(prefill);
    setAmount(prefill);
  }
  // Which form the last result came from, so its error shows there.
  const [source, setSource] = useState<"inline" | "dialog">("dialog");
  const toast = useToast();
  // The toast is shown from here, not an effect: once paid, this row may be gone from the page.
  const [state, action, pending] = useActionState<MarkPaidState, FormData>(async (prev, fd) => {
    const res = await markPaidAction(prev, fd);
    if (res?.ok) toast({ message: res.ok, tone: "info", batchId: res.batchId || undefined });
    return res;
  }, undefined);
  const [, start] = useTransition();
  const id = useId();

  const [seen, setSeen] = useState(state);
  if (state !== seen) {
    setSeen(state);
    if (state?.ok) setOpen(false);
  }
  // The result last seen when the popup opened: an error from before it was closed isn't shown again.
  const [openedAt, setOpenedAt] = useState(state);
  const error = source === "dialog" && state !== openedAt ? state?.error : undefined;

  function submit(e: FormEvent<HTMLFormElement>, from: "inline" | "dialog") {
    e.preventDefault();
    if (pending) return;
    const fd = new FormData(e.currentTarget);
    setSource(from);
    start(() => action(fd));
  }
  const onSubmit = (e: FormEvent<HTMLFormElement>) => submit(e, "dialog");

  const fromId = payFrom.defaultFor?.[itemRef] ?? payFrom.defaultId ?? null;
  const year = Number(payFrom.today.slice(0, 4));

  // A modal, so it works the same in a list row or a row of buttons.
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = dialog.current;
    if (!d) return;
    if (open && !d.open) d.showModal();
    if (!open && d.open) d.close();
  }, [open]);

  const openDialog = () => {
    setOpenedAt(state);
    setOpen(true);
  };

  return (
    <>
      {inline ? (
        <form onSubmit={(e) => submit(e, "inline")} className="flex flex-wrap items-center justify-end gap-x-2 gap-y-1">
          <input type="hidden" name="ref" value={itemRef} />
          <input type="hidden" name="dueOn" value={dueOn} />
          <input type="hidden" name="paidOn" value={payFrom.today} />
          <input type="hidden" name="fromAccountId" value={fromId != null ? String(fromId) : ""} />
          <span className="relative">
            <span aria-hidden className="pointer-events-none absolute left-2 top-1/2 -translate-y-1/2 text-sm text-slate-500 dark:text-slate-400">
              $
            </span>
            <input
              name="amount"
              inputMode="decimal"
              placeholder="0.00"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              aria-label={`Amount to mark paid for ${name}`}
              aria-invalid={source === "inline" && !!state?.error ? true : undefined}
              disabled={pending}
              className="w-28 rounded-lg border border-slate-300 bg-white py-1 pl-5 pr-2.5 text-right text-sm tabular-nums outline-none focus:border-blue-600 focus-visible:ring-2 focus-visible:ring-blue-600/40 aria-[invalid=true]:border-rose-500 dark:border-slate-600 dark:bg-slate-950"
            />
          </span>
          <FormPendingContext.Provider value={pending}>
            <Button variant="secondary" size="sm" aria-label={`Mark ${name} paid`}>
              Mark paid
            </Button>
          </FormPendingContext.Provider>
          <button type="button" onClick={openDialog} className="text-sm text-slate-600 underline hover:text-slate-900 dark:text-slate-400 dark:hover:text-white">
            Other date or account
          </button>
          {source === "inline" && state?.error && (
            <p role="alert" className="basis-full text-right text-sm text-rose-700 dark:text-rose-300">
              {state.error}
            </p>
          )}
        </form>
      ) : (
        <Button type="button" variant="secondary" size="sm" onClick={openDialog} aria-label={`Mark ${name} paid`}>
          Mark paid
        </Button>
      )}
      <dialog
        ref={dialog}
        onClose={() => setOpen(false)}
        aria-labelledby={id}
        className="m-auto w-[min(36rem,calc(100vw-2rem))] rounded-xl border border-slate-200 bg-white p-5 text-slate-900 shadow-xl backdrop:bg-slate-900/40 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
      >
        {open && (
          <form onSubmit={onSubmit} className="grid gap-4">
            <div>
              <h2 id={id} className="text-lg font-semibold">
                Mark {name} paid
              </h2>
              <p className="text-sm text-slate-600 dark:text-slate-400">
                For the payment due {formatDate(dueOn)}. It comes off the account you paid from and off what&apos;s due.
              </p>
            </div>
            <input type="hidden" name="ref" value={itemRef} />
            <input type="hidden" name="dueOn" value={dueOn} />
            <FormPendingContext.Provider value={pending}>
              <fieldset disabled={pending} className="grid gap-3">
                <MoneyField label="Amount" name="amount" required autoFocus defaultValue={inline ? amount : prefill} />
                <DateField label="Date paid" name="paidOn" required defaultValue={payFrom.today} fromYear={year - 1} toYear={year} />
                <SelectField
                  label="Paid from"
                  name="fromAccountId"
                  defaultValue={fromId != null ? String(fromId) : ""}
                  options={[...payFrom.accounts.map((a) => [String(a.id), a.name] as const), ["", "Not from an account here"] as const]}
                />
              </fieldset>
              {error && (
                <p role="alert" className="rounded-lg border border-rose-300 bg-rose-50 px-3 py-2 text-sm text-rose-800 dark:border-rose-800 dark:bg-rose-950 dark:text-rose-200">
                  {error}
                </p>
              )}
              <div className="flex flex-wrap gap-2">
                <Button>Save payment</Button>
                <Button type="button" variant="ghost" onClick={() => setOpen(false)}>
                  Cancel
                </Button>
              </div>
            </FormPendingContext.Provider>
          </form>
        )}
      </dialog>
    </>
  );
}
