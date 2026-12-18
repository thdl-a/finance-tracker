"use client";

import { useActionState, useEffect, useId, useRef, useState, useTransition, type FormEvent } from "react";
import { formatDate } from "@/core/dates";
import { markPaidAction, type MarkPaidState } from "@/app/actions/payments";
import { Button, FormPendingContext } from "./button";
import { DateField } from "./date-field";
import { MoneyField, SelectField } from "./field";
import { useFieldErrors } from "./field-error";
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
 * `inline` (the Dashboard): Mark paid saves what's due in one tap (the minimum, the statement balance,
 * or whatever the card's way of paying sends), paid today from the usual account; "Change details"
 * opens the full form. With no known amount it opens the form straight away.
 */
export function MarkPaid({
  itemRef,
  name,
  dueOn,
  amountCents,
  payFrom,
  inline,
  quiet,
}: {
  itemRef: string;
  name: string;
  dueOn: string;
  amountCents: number | null;
  payFrom: PayFrom;
  inline?: boolean;
  /** Autopay: the payment happens anyway, so the button steps back. */
  quiet?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const prefill = amountCents != null && amountCents > 0 ? dollars(amountCents) : "";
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
  const { formProps, wrap, clear } = useFieldErrors();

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
    clear();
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
    clear();
    setOpen(true);
  };

  return (
    <>
      {inline && prefill ? (
        // One tap records the amount the row already shows, paid today from the usual account.
        // Anything else (part of it, another day or account) goes through "Change details".
        <form onSubmit={(e) => submit(e, "inline")} className="flex flex-wrap items-center justify-end gap-x-2 gap-y-1">
          <input type="hidden" name="ref" value={itemRef} />
          <input type="hidden" name="dueOn" value={dueOn} />
          <input type="hidden" name="paidOn" value={payFrom.today} />
          <input type="hidden" name="fromAccountId" value={fromId != null ? String(fromId) : ""} />
          <input type="hidden" name="amount" value={prefill} />
          <button
            type="button"
            onClick={openDialog}
            aria-label={`Change details: mark ${name} paid with a different amount, date or account`}
            className="inline-flex items-center rounded-md px-2 py-1 pointer-coarse:min-h-11 text-sm text-slate-600 underline hover:text-slate-900 dark:text-slate-400 dark:hover:text-white"
          >
            Change details
          </button>
          <FormPendingContext.Provider value={pending}>
            <Button variant={quiet ? "ghost" : "secondary"} size="sm" aria-label={`Mark ${name} paid: $${prefill}, today`}>
              Mark paid
            </Button>
          </FormPendingContext.Provider>
          {source === "inline" && state?.error && (
            <p role="alert" className="basis-full text-right text-sm text-rose-700 dark:text-rose-300">
              {state.error}
            </p>
          )}
        </form>
      ) : (
        <Button type="button" variant={quiet ? "ghost" : "secondary"} size="sm" onClick={openDialog} aria-label={`Mark ${name} paid`}>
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
          <form onSubmit={onSubmit} {...formProps} className="grid gap-4">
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
                {wrap(
                  <>
                    <MoneyField label="Amount" name="amount" required autoFocus defaultValue={prefill} />
                    <DateField label="Date paid" name="paidOn" required defaultValue={payFrom.today} fromYear={year - 1} toYear={year} />
                    <SelectField
                      label="Paid from"
                      name="fromAccountId"
                      defaultValue={fromId != null ? String(fromId) : ""}
                      options={[...payFrom.accounts.map((a) => [String(a.id), a.name] as const), ["", "Not from an account here"] as const]}
                    />
                  </>,
                )}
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
