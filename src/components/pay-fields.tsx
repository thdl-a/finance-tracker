import { today } from "@/core/dates";
import type { PaySetting } from "@/core/statements";
import { MoneyField, SelectField } from "./field";

const dollars = (c: number | null | undefined) => (c == null ? "" : (c / 100).toFixed(2));

/**
 * How a card is paid: Automatic / statement balance / minimum, plus an extra payment on top (every
 * month, or just the next payment). Used by the card form in Setup and the card settings on Cards.
 */
export function PayFields({ card }: { card?: { payStrategySetting?: PaySetting | null; extraPaymentCents?: number | null; extraPaymentUntil?: string | null } }) {
  // A one-time extra whose payment has passed is gone.
  const expired = !!card?.extraPaymentUntil && card.extraPaymentUntil < today();
  const extra = expired ? null : card?.extraPaymentCents;
  return (
    <>
      <SelectField
        label="I usually pay"
        name="payStrategy"
        defaultValue={card?.payStrategySetting ?? "auto"}
        options={[
          ["auto", "Automatic: the minimum while a 0% rate runs, else the statement balance"],
          ["statement_full", "The full statement balance"],
          ["minimum", "The minimum payment"],
        ]}
        hint="The minimum is 1% of the statement plus interest and fees, or $25 if that's more"
      />
      <div className="grid gap-1.5">
        <MoneyField label="Extra payment" name="extraPayment" defaultValue={dollars(extra)} hint="Paid on top of the amount above. Leave empty for none." />
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" name="extraRecurring" defaultChecked={!card?.extraPaymentUntil || expired} className="h-4 w-4" />
          Every month (untick for the next payment only)
        </label>
      </div>
    </>
  );
}
