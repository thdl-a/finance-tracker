import { saveHousingAction } from "@/app/actions/housing";
import { DateField } from "@/components/date-field";
import { ActionForm } from "@/components/action-form";
import { MoneyField, PctField, SelectField, TextField } from "@/components/field";
import { Button, Card, Disclosure } from "@/components/ui";
import { formatMoney, formatPct } from "@/core/money";
import { requireProfile } from "@/server/profile-context";
import { loadHousing, mortgageLoans } from "@/services/housing";
import type { Overview } from "@/services/overview";

const grid = "grid gap-3 sm:grid-cols-2 lg:grid-cols-3";
const dollars = (c: number | null | undefined) => (c == null ? undefined : (c / 100).toFixed(2));

export async function HousingStep({ o }: { o: Overview }) {
  const { db } = await requireProfile();
  const [h, mortgages] = await Promise.all([loadHousing(db), mortgageLoans(db)]);
  const row = h?.row;
  const rent = row?.mode === "rent" ? row : undefined;
  const own = row?.mode === "own" ? row : undefined;
  const payFrom = [["", "—"] as const, ...o.accounts.filter((a) => ["checking", "savings", "hysa", "credit_card"].includes(a.type)).map((a) => [String(a.id), a.name] as const)];

  return (
    <div className="grid gap-6">
      <Card title="Your housing">
        {h ? (
          <p className="text-sm">
            {row!.mode === "rent" ? "Renting" : "Own"} · <span className="font-medium tabular-nums">{formatMoney(h.monthlyCostCents)}/mo</span>
            {h.pctOfTakeHome != null && ` · ${formatPct(h.pctOfTakeHome, 0)} of take-home`}
          </p>
        ) : (
          <p className="text-sm text-slate-500 dark:text-slate-400">Not set up yet. Fill in whichever applies (rent or own). You can switch later, and saving again updates your bills instead of duplicating them.</p>
        )}
      </Card>

      <Card title="I rent">
        <ActionForm action={saveHousingAction} className="grid gap-4">
          <input type="hidden" name="mode" value="rent" />
          <div className={grid}>
            <MoneyField label="Monthly rent" name="rent" required defaultValue={dollars(rent?.monthlyRentCents)} />
            <MoneyField label="Renter's insurance (per month)" name="rentersInsurance" defaultValue={dollars(rent?.rentersInsuranceMonthlyCents)} />
            <DateField label="Lease ends" name="leaseEndsOn" defaultValue={rent?.leaseEndsOn ?? ""} fromYear={new Date().getFullYear() - 1} toYear={new Date().getFullYear() + 5} hint="You'll see a reminder on the dashboard 60 days before" />
            <SelectField label="Paid with" name="paidWithAccountId" options={payFrom} defaultValue={rent?.paidWithAccountId != null ? String(rent.paidWithAccountId) : ""} />
          </div>
          <div>
            <Button>Save rent</Button>
          </div>
        </ActionForm>
      </Card>

      <Card title="I own">
        <ActionForm action={saveHousingAction} className="grid gap-4">
          <input type="hidden" name="mode" value="own" />
          <div className={grid}>
            <MoneyField label="Estimated home value" name="homeValue" hint="Counts toward what you own" />
            <MoneyField label="Escrow (per month)" name="escrow" defaultValue={dollars(own?.escrowMonthlyCents)} hint="Taxes and insurance included in your mortgage payment" />
            <MoneyField label="HOA / condo fees (per month)" name="hoa" defaultValue={dollars(own?.hoaMonthlyCents)} />
            <MoneyField label="Property tax (per year)" name="propertyTax" defaultValue={dollars(own?.propertyTaxAnnualCents)} hint="Only counted separately when there's no escrow" />
            <MoneyField label="Home insurance (per year)" name="homeInsurance" defaultValue={dollars(own?.homeInsuranceAnnualCents)} hint="Only counted separately when there's no escrow" />
          </div>
          {own?.mortgageLoanId ? (
            <p className="text-sm text-slate-500 dark:text-slate-400">Mortgage is linked to an existing loan. To change its balance use Update balances; to change the rate or payment, delete it under Loans and add it again.</p>
          ) : (
            <Disclosure summary="Mortgage" open={mortgages.length === 0}>
              <div className={grid}>
                {mortgages.length > 0 && <SelectField label="Link existing mortgage" name="mortgageLoanId" options={[["", "—"], ...mortgages.map((m) => [String(m.id), m.name] as const)]} />}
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
      </Card>
    </div>
  );
}
