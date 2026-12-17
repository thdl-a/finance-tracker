"use client";

import { useActionState, useTransition, type FormEvent } from "react";
import { formatMoney } from "@/core/money";
import { formatDate } from "@/core/dates";
import { Button, Select, Input } from "@/components/ui";
import type { AppAccountOption, RemoteAccountView } from "@/simplefin/setup";
import { previewLinksAction, saveLinksAction, type PreviewState } from "./actions";

/** Match each SimpleFIN account to one of yours, preview what that brings in, then save and sync. */
export function LinkForm({ remote, options }: { remote: RemoteAccountView[]; options: AppAccountOption[] }) {
  const [preview, previewDispatch, previewing] = useActionState<PreviewState, FormData>(previewLinksAction, undefined);
  const [saved, saveDispatch, saving] = useActionState(saveLinksAction, undefined);
  const [, startTransition] = useTransition();
  const busy = previewing || saving;

  // Submitted by hand: a plain form action would reset every choice after each preview.
  function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy) return;
    const submitter = (e.nativeEvent as SubmitEvent).submitter as HTMLButtonElement | null;
    const fd = new FormData(e.currentTarget);
    startTransition(() => (submitter?.value === "save" ? saveDispatch(fd) : previewDispatch(fd)));
  }

  return (
    <form onSubmit={onSubmit} aria-busy={busy || undefined}>
      <input type="hidden" name="count" value={remote.length} />
      <fieldset disabled={busy} className="grid gap-4">
        {remote.map((r, i) => (
          <RemoteRow key={r.id} index={i} remote={r} options={options} />
        ))}
        <div className="flex flex-wrap gap-2">
          <Button type="submit" variant="secondary" value="preview">
            {previewing ? "Previewing…" : "Preview"}
          </Button>
          <Button type="submit" value="save" disabled={!preview?.preview}>
            {saving ? "Saving and syncing…" : "Save and sync"}
          </Button>
        </div>
        {!preview?.preview && <p className="text-sm text-slate-600 dark:text-slate-400">Preview first: nothing is saved until you choose Save and sync.</p>}
      </fieldset>

      {preview?.error && <Alert>{preview.error}</Alert>}
      {saved?.error && <Alert>{saved.error}</Alert>}
      {saved?.ok && (
        <p role="status" className="mt-3 text-sm text-green-800 dark:text-green-400">
          {saved.ok}
        </p>
      )}
      {preview?.preview && !saved?.ok && <PreviewList items={preview.preview} />}
    </form>
  );
}

function Alert({ children }: { children: React.ReactNode }) {
  return (
    <p role="alert" className="mt-3 rounded-lg border border-rose-300 bg-rose-50 px-3 py-2 text-sm text-rose-800 dark:border-rose-800 dark:bg-rose-950 dark:text-rose-200">
      {children}
    </p>
  );
}

function RemoteRow({ index, remote, options }: { index: number; remote: RemoteAccountView; options: AppAccountOption[] }) {
  const p = `r${index}`;
  const c = remote.choice;
  return (
    <div role="group" aria-label={remote.name} className="grid gap-3 rounded-lg border border-slate-200 p-3 sm:grid-cols-[1fr_1fr] dark:border-slate-700">
      <input type="hidden" name={`${p}.remote`} value={remote.id} />
      <div>
        <div className="font-medium text-slate-900 dark:text-slate-100">{remote.name}</div>
        <div className="text-sm text-slate-600 dark:text-slate-400">
          {[remote.org, remote.currency.toUpperCase() !== "USD" ? remote.currency : null, remote.remoteBalanceCents != null ? `SimpleFIN shows ${formatMoney(remote.remoteBalanceCents)}` : null]
            .filter(Boolean)
            .join(", ")}
        </div>
      </div>
      <div className="grid gap-2">
        <label className="flex flex-col gap-1 text-sm">
          <span className="font-medium text-slate-800 dark:text-slate-200">Feeds</span>
          <Select name={`${p}.account`} defaultValue={c.accountId ?? ""}>
            <option value="">Don&apos;t sync</option>
            {options.map((o) => (
              <option key={o.id} value={o.id}>
                {o.name}
              </option>
            ))}
          </Select>
        </label>
        <label className="flex items-center gap-2 text-sm pointer-coarse:min-h-11">
          <input type="checkbox" name={`${p}.txns`} defaultChecked={c.syncTransactions} />
          Bring in transactions (checking, savings and cards only; others sync the balance)
        </label>
        <label className="flex items-center gap-2 text-sm pointer-coarse:min-h-11">
          <input type="checkbox" name={`${p}.flip`} defaultChecked={c.flipSign} />
          Flip signs (if the preview shows spending as money in, or a card&apos;s debt as a credit)
        </label>
        <label className="flex flex-col gap-1 text-sm">
          <span className="font-medium text-slate-800 dark:text-slate-200">Transactions from</span>
          <Input type="date" name={`${p}.from`} defaultValue={c.transactionsFrom ?? ""} className="w-full sm:w-52" />
          <span className="text-slate-600 dark:text-slate-400">Leave blank to start the day after your last CSV import, so nothing counts twice.</span>
        </label>
      </div>
    </div>
  );
}

function PreviewList({ items }: { items: NonNullable<PreviewState>["preview"] & object }) {
  return (
    <section aria-label="Preview" className="mt-5 grid gap-4">
      <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">What the first sync would bring in</h3>
      {items.map((p) => (
        <div key={p.accountId} className="rounded-lg border border-slate-200 p-3 text-sm dark:border-slate-700">
          <div className="font-medium text-slate-900 dark:text-slate-100">
            {p.accountName} <span className="font-normal text-slate-600 dark:text-slate-400">from {p.remoteName}</span>
          </div>
          <p className="mt-1">
            {p.balanceCents != null ? (
              <>
                Balance {formatMoney(p.balanceCents)}
                {p.currentBalanceCents != null && <span className="text-slate-600 dark:text-slate-400"> (now {formatMoney(p.currentBalanceCents)} in the app)</span>}
              </>
            ) : (
              <>The balance couldn&apos;t be read: {p.balanceProblem}</>
            )}
          </p>
          {p.syncTransactions ? (
            <>
              <p className="mt-1 text-slate-600 dark:text-slate-400">
                {p.transactionCount} transaction{p.transactionCount === 1 ? "" : "s"} from {formatDate(p.transactionsFrom)} in the last 30 days. Spending shows as a positive amount, money in as negative.
              </p>
              {p.sample.length > 0 && (
                <table className="mt-2 w-full text-left">
                  <thead className="text-slate-600 dark:text-slate-400">
                    <tr>
                      <th className="py-1 pr-2 font-medium">Date</th>
                      <th className="py-1 pr-2 font-medium">Merchant</th>
                      <th className="py-1 text-right font-medium">Amount</th>
                    </tr>
                  </thead>
                  <tbody>
                    {p.sample.map((t, i) => (
                      <tr key={i} className="border-t border-slate-100 dark:border-slate-800">
                        <td className="py-1 pr-2 whitespace-nowrap">{formatDate(t.date)}</td>
                        <td className="py-1 pr-2">
                          {t.merchant}
                          {t.isTransfer && <span className="text-slate-600 dark:text-slate-400"> (transfer, not spending)</span>}
                        </td>
                        <td className="py-1 text-right tabular-nums">{formatMoney(t.amountCents)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </>
          ) : (
            <p className="mt-1 text-slate-600 dark:text-slate-400">Balance only.</p>
          )}
          {p.notes.map((n) => (
            <p key={n} className="mt-1 text-amber-800 dark:text-amber-300">
              {n}
            </p>
          ))}
        </div>
      ))}
    </section>
  );
}
