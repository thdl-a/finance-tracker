import type { DB } from "@/db/client";
import { formatDate, today } from "@/core/dates";
import { formatMoney } from "@/core/money";
import { ButtonLink, Button, Card } from "@/components/ui";
import { ActionForm } from "@/components/action-form";
import { MoneyField, SelectField } from "@/components/field";
import { saveHsaSettingsAction } from "@/app/actions/retirement";
import { loadHsa } from "@/services/plan";

/** Health savings account: coverage and what's in it per open tax year, so the plan can fill it after retirement. */
export async function HsaCard({ db, birthYear }: { db: DB; birthYear: number | null | undefined }) {
  const hsa = await loadHsa(db, today(), birthYear);
  if (!hsa) {
    return (
      <Card title="Health savings account (HSA)">
        <p className="text-sm text-slate-700 dark:text-slate-300">
          No HSA yet. You can have one with a high-deductible health plan. Add it in Setup and the plan fills it each year, right after your retirement savings reach your target.
        </p>
        <ButtonLink className="mt-3" variant="secondary" size="sm" href="/setup?step=accounts">
          Add an HSA
        </ButtonLink>
      </Card>
    );
  }
  const coverage = hsa.settings.coverage === "family" ? "family" : "self-only";
  return (
    <Card title={hsa.account.name}>
      <ul className="space-y-1 text-sm text-slate-700 dark:text-slate-300">
        {hsa.years.map((y) => (
          <li key={y.taxYear}>
            <span className="font-medium">{y.taxYear}:</span>{" "}
            {y.limitCents == null
              ? `the ${y.taxYear} limit isn't in the app yet.`
              : `${formatMoney(y.limitCents)} limit for ${coverage} coverage, ${formatMoney(Math.max(0, y.limitCents - y.contributedCents))} of room left until ${formatDate(y.deadline)}.${y.note ? ` (${y.note[0].toUpperCase()}${y.note.slice(1)}.)` : ""}`}
          </li>
        ))}
      </ul>
      <ActionForm action={saveHsaSettingsAction} className="mt-3 grid gap-4 sm:grid-cols-2">
        <SelectField
          label="Coverage"
          name="coverage"
          defaultValue={hsa.settings.coverage}
          options={[
            ["self", "Just me (self-only)"],
            ["family", "Family"],
          ]}
        />
        {hsa.years.map((y) => (
          <MoneyField
            key={y.taxYear}
            label={`Put in for ${y.taxYear} so far`}
            name={`contributed_${y.taxYear}`}
            defaultValue={(y.contributedCents / 100).toFixed(2)}
            hint="Yours and your employer's."
          />
        ))}
        <div className="sm:col-span-2">
          <Button type="submit">Save HSA</Button>
        </div>
      </ActionForm>
    </Card>
  );
}
