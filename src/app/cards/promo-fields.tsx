"use client";

import { useState } from "react";
import { DateField } from "@/components/date-field";
import { Input, Select } from "@/components/ui";

type Kind = "balance_transfer" | "deferred_interest" | "intro_apr" | "signup_bonus";

const HINTS: Record<Kind, string> = {
  balance_transfer: "You moved a balance from another card to this one at a special rate, usually with a one-time fee.",
  deferred_interest: "Store financing: no interest if you pay it all by the end date, otherwise interest from the purchase date.",
  intro_apr: "A 0% (or low) rate on new purchases for a limited time.",
  signup_bonus: "Spend a set amount in the first few months to earn a bonus.",
};

/** The add-a-special-rate fields: pick the type first, then only that type's fields show. */
export function PromotionFields({ cards }: { cards: { id: number; name: string }[] }) {
  const [kind, setKind] = useState<Kind>("balance_transfer");
  const year = new Date().getFullYear();
  const rate = kind !== "signup_bonus";
  return (
    <>
      <label className="grid gap-1 text-sm">
        Card
        <Select name="creditCardId" required>
          {cards.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </Select>
      </label>
      <label className="grid gap-1 text-sm">
        Type
        <Select name="kind" value={kind} onChange={(e) => setKind(e.target.value as Kind)}>
          <option value="balance_transfer">Balance transfer</option>
          <option value="deferred_interest">Store financing (no interest if paid in time)</option>
          <option value="intro_apr">0% on purchases</option>
          <option value="signup_bonus">Sign-up bonus</option>
        </Select>
      </label>
      <p className="self-end text-sm text-slate-600 sm:col-span-3 dark:text-slate-400">{HINTS[kind]}</p>
      <DateField label="Ends on" name="endsOn" required fromYear={year - 1} toYear={year + 6} />
      {rate && (
        <>
          <label className="grid gap-1 text-sm">
            Amount owed on this promo
            <Input name="balance" inputMode="decimal" placeholder="e.g. 2500" />
            <span className="text-xs text-slate-600 dark:text-slate-400">Just the part of the balance at the special rate. Leave empty if it covers the whole card.</span>
          </label>
          <label className="grid gap-1 text-sm">
            Special interest rate (%)
            <Input name="promoApr" inputMode="decimal" defaultValue="0" />
          </label>
        </>
      )}
      {kind === "balance_transfer" && (
        <label className="grid gap-1 text-sm">
          Transfer fee
          <Input name="fee" inputMode="decimal" placeholder="e.g. 75" />
        </label>
      )}
      {kind === "deferred_interest" && (
        <>
          <label className="grid gap-1 text-sm">
            Original purchase amount
            <Input name="original" inputMode="decimal" />
          </label>
          <DateField label="Purchase date" name="purchasedOn" fromYear={year - 6} toYear={year} />
          <label className="grid gap-1 text-sm">
            Interest rate charged if not paid in time (%)
            <Input name="retroApr" inputMode="decimal" placeholder="e.g. 30.99" />
          </label>
        </>
      )}
      {kind === "signup_bonus" && (
        <>
          <label className="grid gap-1 text-sm">
            Spend required
            <Input name="spendTarget" inputMode="decimal" />
          </label>
          <label className="grid gap-1 text-sm">
            Bonus value
            <Input name="bonusValue" inputMode="decimal" />
          </label>
        </>
      )}
    </>
  );
}
