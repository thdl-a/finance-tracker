import { saveHousingAction } from "@/app/actions/housing";
import { DateField } from "@/components/date-field";
import { ActionForm } from "@/components/action-form";
import { MoneyField, PctField, SelectField, TextField } from "@/components/field";
import { Button, ButtonLink, Card, Disclosure } from "@/components/ui";
import { formatMoney, formatPct } from "@/core/money";
import { requireProfile } from "@/server/profile-context";
import { loadHousing, mortgageLoans } from "@/services/housing";
import type { Overview } from "@/services/overview";
import { Choice } from "./choice";
import { billPayOptions, dollars, grid, hint, stepHref } from "./shared";
import { HousingGuessNote } from "./housing-guess";
import { suggestHousing } from "./housing-suggestion";

export async function HousingStep({ o }: { o: Overview }) {
  const { db } = await requireProfile();
  const [h, mortgages] = await Promise.all([loadHousing(db), mortgageLoans(db)]);
  const row = h?.row;
  const rent = row?.mode === "rent" ? row : undefined;
  const own = row?.mode === "own" ? row : undefined;
  const year = new Date().getFullYear();
  const guess = row ? null : suggestHousing(o);
  const rentGuess = guess?.mode === "rent" ? guess.values : undefined;
  const payFrom = billPayOptions(o, rent?.paidWithAccountId ?? (rentGuess?.paidWithAccountId ? Number(rentGuess.paidWithAccountId) : null));
  const homeValue = own?.homeValueAccountId != null ? o.accounts.find((a) => a.id === own.homeValueAccountId)?.balanceCents : undefined;

  const rentForm = (
    <ActionForm action={saveHousingAction} className="grid gap-4">
      <input type="hidden" name="mode" value="rent" />
      <div className={grid}>
        <MoneyField label="Monthly rent" name="rent" defaultValue={dollars(rent?.monthlyRentCents) ?? rentGuess?.rent} />
        <SelectField label="Paid with" name="paidWithAccountId" options={payFrom} defaultValue={rent?.paidWithAccountId != null ? String(rent.paidWithAccountId) : (rentGuess?.paidWithAccountId ?? "")} hint="The account your rent comes out of" />
      </div>
      <Disclosure summary="More options" open={Boolean(rent?.rentersInsuranceMonthlyCents || rent?.leaseEndsOn)}>
        <div className={grid}>
          <MoneyField label="Renter's insurance (per month)" name="rentersInsurance" defaultValue={dollars(rent?.rentersInsuranceMonthlyCents)} />
          <DateField
            label="Lease ends"
            name="leaseEndsOn"
            defaultValue={rent?.leaseEndsOn ?? ""}
            fromYear={year - 1}
            toYear={year + 5}
            hint="You'll see a reminder 60 days before"
          />
        </div>
      </Disclosure>
      <div>
        <Button>Save rent</Button>
      </div>
    </ActionForm>
  );

  const ownForm = (
    <ActionForm action={saveHousingAction} className="grid gap-4">
      <input type="hidden" name="mode" value="own" />
      <div className={grid}>
        <MoneyField label="Estimated home value" name="homeValue" defaultValue={dollars(homeValue)} hint="Counts toward what you own" />
        <MoneyField label="Escrow (per month)" name="escrow" defaultValue={dollars(own?.escrowMonthlyCents)} hint="Taxes and insurance included in your mortgage payment" />
        <MoneyField label="HOA / condo fees (per month)" name="hoa" defaultValue={dollars(own?.hoaMonthlyCents)} />
      </div>
      <Disclosure summary="More options" open={Boolean(own?.propertyTaxAnnualCents || own?.homeInsuranceAnnualCents)}>
        <div className={grid}>
          <MoneyField label="Property tax (per year)" name="propertyTax" defaultValue={dollars(own?.propertyTaxAnnualCents)} hint="Only counted separately when there's no escrow" />
          <MoneyField label="Home insurance (per year)" name="homeInsurance" defaultValue={dollars(own?.homeInsuranceAnnualCents)} hint="Only counted separately when there's no escrow" />
        </div>
      </Disclosure>
      {own?.mortgageLoanId ? (
        <div className="flex flex-wrap items-center gap-3 rounded-lg border border-slate-200 p-3 dark:border-slate-800">
          <p className="min-w-0 flex-1 basis-60 text-sm text-slate-700 dark:text-slate-300">
            Your mortgage is saved as a loan. Change its balance, rate or payment there.
          </p>
          <ButtonLink variant="secondary" size="sm" href={stepHref("loans", own.mortgageLoanId)} aria-label="Edit mortgage">
            Edit
          </ButtonLink>
        </div>
      ) : (
        <Disclosure summary="Mortgage" open={mortgages.length === 0}>
          <div className={grid}>
            {mortgages.length > 0 && <SelectField label="Link existing mortgage" name="mortgageLoanId" defaultValue={guess?.values.mortgageLoanId ?? ""} options={[["", "—"], ...mortgages.map((m) => [String(m.id), m.name] as const)]} />}
            <TextField label="New mortgage name" name="mortgageName" placeholder="Mortgage" />
            <MoneyField label="Balance" name="mortgageBalance" />
            <PctField label="Interest rate" name="mortgageRate" />
            <MoneyField label="Monthly mortgage payment (without taxes and insurance)" name="mortgagePayment" />
            <TextField label="Term (months)" name="mortgageTermMonths" type="number" min="1" placeholder="360" />
          </div>
        </Disclosure>
      )}
      <div>
        <Button>Save home</Button>
      </div>
    </ActionForm>
  );

  return (
    <div className="grid gap-6">
      <Card title="Your housing">
        {h ? (
          <p className="text-base">
            {row!.mode === "rent" ? "Renting" : "Own"} · <span className="font-medium tabular-nums">{formatMoney(h.monthlyCostCents)}/mo</span>
            {h.pctOfTakeHome != null && ` · ${formatPct(h.pctOfTakeHome, 0)} of take-home`}
          </p>
        ) : (
          <p className={hint}>Not set up yet. Choose rent or own below. You can switch later, and saving again updates your bills instead of duplicating them.</p>
        )}
      </Card>

      <Card title="Rent or own?">
        {guess && (
          <div className="mb-4">
            <HousingGuessNote guess={guess} save="Save" />
          </div>
        )}
        <Choice
          legend="Do you rent or own your home?"
          defaultValue={row?.mode ?? guess?.mode}
          options={[
            { value: "rent", label: "I rent", content: rentForm },
            { value: "own", label: "I own", content: ownForm },
          ]}
        />
      </Card>
    </div>
  );
}
