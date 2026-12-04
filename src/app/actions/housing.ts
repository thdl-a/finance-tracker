"use server";

import { revalidatePath } from "next/cache";
import { ZodError } from "zod";
import { toCents } from "@/core/money";
import { requireProfile } from "@/server/profile-context";
import { saveHousing, type HousingInput } from "@/services/housing";

export type ActionState = { error?: string; ok?: string } | undefined;

const s = (fd: FormData, k: string) => {
  const v = String(fd.get(k) ?? "").trim();
  return v === "" ? null : v;
};
const money = (fd: FormData, k: string) => (s(fd, k) === null ? null : toCents(s(fd, k)!));
const int = (fd: FormData, k: string) => (s(fd, k) === null ? null : Number(s(fd, k)));

function message(err: unknown): string {
  if (err instanceof ZodError) return err.issues.map((i) => `${i.path.join(".") || "input"}: ${i.message}`).join("; ");
  if (err instanceof Error) return err.message;
  return "Something went wrong.";
}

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
                rate: s(fd, "mortgageRate") === null ? -1 : Number(s(fd, "mortgageRate")) / 100,
                monthlyPaymentCents: money(fd, "mortgagePayment") ?? -1,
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
        monthlyRentCents: money(fd, "rent") ?? -1,
        rentersInsuranceMonthlyCents: money(fd, "rentersInsurance"),
        leaseEndsOn: s(fd, "leaseEndsOn"),
        paidWithAccountId: int(fd, "paidWithAccountId"),
      };
    }
    await saveHousing(db, input);
  } catch (err) {
    return { error: message(err) };
  }
  revalidatePath("/", "layout");
  return { ok: "Housing saved. You can undo it from the sidebar or History." };
}
