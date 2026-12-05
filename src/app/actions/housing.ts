"use server";

import { revalidatePath } from "next/cache";
import { friendlyError, int, money, pct, required, s } from "@/server/form-data";
import { requireProfile } from "@/server/profile-context";
import { saveHousing, type HousingInput } from "@/services/housing";

export type ActionState = { error?: string; ok?: string } | undefined;

export async function saveHousingAction(_: ActionState, fd: FormData): Promise<ActionState> {
  const { db } = await requireProfile();
  try {
    let input: HousingInput;
    if (s(fd, "mode") === "own") {
      const mortgageBalance = money(fd, "mortgageBalance");
      input = {
        mode: "own",
        mortgageLoanId: int(fd, "mortgageLoanId"),
        newMortgage:
          mortgageBalance !== null
            ? {
                name: s(fd, "mortgageName") ?? "Mortgage",
                balanceCents: mortgageBalance,
                rate: required(pct(fd, "mortgageRate"), "mortgageRate"),
                monthlyPaymentCents: required(money(fd, "mortgagePayment"), "mortgagePayment"),
                termMonths: int(fd, "mortgageTermMonths"),
              }
            : null,
        escrowMonthlyCents: money(fd, "escrow"),
        propertyTaxAnnualCents: money(fd, "propertyTax"),
        homeInsuranceAnnualCents: money(fd, "homeInsurance"),
        hoaMonthlyCents: money(fd, "hoa"),
        homeValueCents: money(fd, "homeValue"),
      };
    } else {
      input = {
        mode: "rent",
        monthlyRentCents: required(money(fd, "rent"), "rent"),
        rentersInsuranceMonthlyCents: money(fd, "rentersInsurance"),
        leaseEndsOn: s(fd, "leaseEndsOn"),
        paidWithAccountId: int(fd, "paidWithAccountId"),
      };
    }
    await saveHousing(db, input);
  } catch (err) {
    return { error: friendlyError(err) };
  }
  revalidatePath("/", "layout");
  return { ok: "Housing saved. Changed your mind? Use Undo in the sidebar." };
}
