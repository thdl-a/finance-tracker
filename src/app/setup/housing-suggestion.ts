/**
 * A first guess at "Rent or own?" for someone who hasn't answered yet, from what's already entered: an
 * active rent bill, or a mortgage. It only fills in the form; nothing is saved until they press Save.
 */
import { monthlyEquivalent, type Frequency } from "@/core/dates";
import type { FormValues } from "@/server/setup-form-values";
import type { Overview } from "@/services/overview";

export interface HousingSuggestion {
  mode: "rent" | "own";
  /** The form values to start from. */
  values: FormValues;
  /** Why it's picked, to show next to the question. */
  because: { kind: "bill"; name: string; amountCents: number | null; paidWith: string | null } | { kind: "mortgage"; name: string };
}

/** The bill name that saving housing keeps in step (see services/housing). Another name isn't, so only the answer is guessed. */
const RENT_BILL = "Rent";

export function suggestHousing(o: Pick<Overview, "recurring" | "loans" | "accounts">): HousingSuggestion | null {
  const rents = o.recurring.filter((b) => b.active && b.kind === "bill" && /\brent\b/i.test(b.name) && !/mortgage/i.test(b.name));
  const rent = rents.find((b) => b.name === RENT_BILL) ?? rents[0];
  if (rent) {
    const monthly = rent.amountCents == null ? null : monthlyEquivalent(rent.amountCents, rent.frequency as Frequency);
    const values: FormValues = { mode: "rent" };
    if (rent.name === RENT_BILL) {
      if (monthly != null) values.rent = (monthly / 100).toFixed(2);
      if (rent.paidWithAccountId != null) values.paidWithAccountId = String(rent.paidWithAccountId);
    }
    return {
      mode: "rent",
      values,
      because: { kind: "bill", name: rent.name, amountCents: monthly, paidWith: o.accounts.find((a) => a.id === rent.paidWithAccountId)?.name ?? null },
    };
  }
  const mortgages = o.loans.filter((l) => l.loanType === "mortgage" && l.account.balanceCents > 0);
  if (mortgages.length === 0) return null;
  return {
    mode: "own",
    // With more than one, which is the home's isn't known.
    values: { mode: "own", ...(mortgages.length === 1 ? { mortgageLoanId: String(mortgages[0].id) } : {}) },
    because: { kind: "mortgage", name: mortgages[0].account.name },
  };
}
