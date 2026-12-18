import Link from "next/link";
import { saveQuickBillsAction } from "./actions";
import { ActionForm } from "@/components/action-form";
import { FREQUENCY_OPTIONS } from "@/components/field";
import { Button, Card, Input, Select } from "@/components/ui";
import { missingCommonBills } from "@/core/bills";
import { formatMoney } from "@/core/money";
import type { Overview } from "@/services/overview";
import { FREQ_LABEL, hint } from "./shared";

/** Blank rows for bills that aren't on the common list (streaming, a storage unit…). */
const OTHER_ROWS = 3;

/**
 * Quick setup's bills, all on one screen: the common ones with an amount box each, and a few blank
 * rows. Leave a row empty if it doesn't apply or you don't know it yet. One Save adds every row with
 * an amount, then shows the plan. The full Bills step (one at a time, with more options) stays on the
 * Bills page and in full setup.
 */
export function QuickBills({ o, skipped = [] }: { o: Overview; skipped?: string[] }) {
  const common = missingCommonBills(o.recurring).filter((b) => !skipped.includes(b.key));
  const rows = common.length + OTHER_ROWS;
  const have = o.recurring.filter((r) => r.active);
  return (
    <Card className="max-w-3xl">
      <h3 className="text-lg font-semibold">Your regular bills</h3>
      <p className={`mt-1 ${hint}`}>
        Type the amount of each one you pay, and the day it&apos;s charged if you know it. Leave a row empty if it doesn&apos;t apply. Don&apos;t know an
        amount yet? Fill in the day and it waits under Still to add. Health insurance only if it isn&apos;t already taken out of your pay.
      </p>
      {have.length > 0 && (
        <p className="mt-3 text-base text-slate-700 dark:text-slate-300">
          Already added:{" "}
          {have.map((r, i) => (
            <span key={r.id}>
              {i > 0 && ", "}
              {r.name}
              {r.amountCents != null && ` ${formatMoney(r.amountCents, r.currency)}`} {FREQ_LABEL[r.frequency]?.toLowerCase()}
            </span>
          ))}
          .
        </p>
      )}
      <ActionForm action={saveQuickBillsAction} className="mt-4 grid gap-4">
        <input type="hidden" name="rows" value={rows} />
        <ul className="divide-y divide-slate-200 dark:divide-slate-800">
          {common.map((b, n) => (
            <li key={b.key} className="flex flex-wrap items-center gap-x-3 gap-y-2 py-2.5">
              <input type="hidden" name={`suggested_${n}`} value="1" />
              <input type="hidden" name={`name_${n}`} value={b.name} />
              <input type="hidden" name={`kind_${n}`} value={b.kind} />
              <input type="hidden" name={`category_${n}`} value={b.category} />
              <input type="hidden" name={`frequency_${n}`} value={b.frequency} />
              <span className="min-w-0 basis-full text-base sm:flex-1 sm:basis-40">{b.name}</span>
              <Money name={`amount_${n}`} label={`${b.name} amount`} />
              {b.frequency === "monthly" ? (
                <Input name={`day_${n}`} type="number" min={1} max={31} placeholder="Day" title="Day of the month it's charged" aria-label={`${b.name} day of the month it's charged`} className="w-20" />
              ) : (
                <Input name={`nextChargeOn_${n}`} type="date" title="Next charge date" aria-label={`${b.name} next charge date`} className="w-40" />
              )}
            </li>
          ))}
          {Array.from({ length: OTHER_ROWS }, (_, i) => {
            const n = common.length + i;
            return (
              <li key={`other-${i}`} className="flex flex-wrap items-center gap-x-3 gap-y-2 py-2.5">
                <Input name={`name_${n}`} placeholder="Other bill, e.g. Netflix" aria-label={`Other bill ${i + 1} name`} maxLength={80} className="min-w-0 basis-full sm:flex-1 sm:basis-40" />
                <Money name={`amount_${n}`} label={`Other bill ${i + 1} amount`} />
                <Select name={`frequency_${n}`} defaultValue="monthly" aria-label={`Other bill ${i + 1}: how often`} className="w-36">
                  {FREQUENCY_OPTIONS.map(([v, l]) => (
                    <option key={v} value={v}>
                      {l}
                    </option>
                  ))}
                </Select>
                <Input name={`nextChargeOn_${n}`} type="date" title="Next charge date" aria-label={`Other bill ${i + 1} next charge date`} className="w-40" />
              </li>
            );
          })}
        </ul>
        <div className="flex flex-col gap-3 border-t border-slate-200 pt-4 sm:flex-row sm:items-center sm:justify-between dark:border-slate-800">
          <p className={hint}>
            More bills, or ones paid with a card? Add them any time on <Link href="/bills" className="underline">Bills</Link>.
          </p>
          <div className="flex flex-col-reverse gap-2 sm:flex-row sm:items-center">
            {have.length === 0 && (
              <Button variant="ghost" name="none" value="1" formNoValidate>
                I have no regular bills
              </Button>
            )}
            <Button size="lg" type="submit" className="w-full sm:w-auto">
              Save bills and see your plan →
            </Button>
          </div>
        </div>
      </ActionForm>
    </Card>
  );
}

function Money({ name, label }: { name: string; label: string }) {
  return (
    <span className="relative">
      <span className="pointer-events-none absolute left-2 top-2 text-slate-500 dark:text-slate-400">$</span>
      <Input name={name} inputMode="decimal" placeholder="0.00" aria-label={label} className="w-28 pl-5" />
    </span>
  );
}
