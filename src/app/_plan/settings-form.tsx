import { ActionForm } from "@/components/action-form";
import { Button } from "@/components/ui";
import { Field, MoneyField, PctField } from "@/components/field";
import { Input } from "@/components/ui";
import { savePlanSettingsAction } from "@/app/actions/plan";
import type { PlanSettings } from "@/core/plan";

const num = (n: number) => String(+n.toFixed(2));

export function PlanSettingsForm({ settings, estimateText }: { settings: PlanSettings; estimateText: string }) {
  return (
    <ActionForm action={savePlanSettingsAction} className="grid gap-4">
      <div className="grid gap-4 sm:grid-cols-2">
        <PctField
          label="Expected investment growth per year"
          name="expectedReturn"
          step="0.1"
          defaultValue={num(settings.expectedReturn * 100)}
          hint="Debts charging more than this are paid off before you invest more. Investments can go down; paying off debt is a sure saving."
        />
        <PctField
          label="Interest your savings account pays (optional)"
          name="savingsRate"
          step="0.01"
          defaultValue={settings.savingsRateFrom ? "" : num(settings.savingsRate * 100)}
          hint={`${settings.savingsRateFrom ? `Leave blank to use ${settings.savingsRateFrom}'s rate, ${num(settings.savingsRate * 100)}%. ` : "Leave blank to use your savings account's rate. "}Debts charging this or less only get their minimum: your money earns more in savings.`}
        />
        <PctField
          label="Save for retirement (% of pre-tax pay)"
          name="retirementPct"
          step="1"
          defaultValue={num(settings.retirementPct * 100)}
          hint="Your 401(k) and Roth IRA together. The plan stops raising your 401(k) here. 15% is the usual guide; more helps if you started late."
        />
        <Field label="Months of expenses to keep in checking" hint="Your cushion. The bank's minimum balance is used if it's higher.">
          <Input name="cushionMonths" type="number" step="0.5" min="0" max="12" inputMode="decimal" defaultValue={num(settings.cushionMonths)} className="w-full" />
        </Field>
        <Field label="Months of expenses in your emergency fund" hint="Kept in savings, ideally a high-yield savings account.">
          <Input name="emergencyMonths" type="number" step="0.5" min="0" max="24" inputMode="decimal" defaultValue={num(settings.emergencyMonths)} className="w-full" />
        </Field>
        <MoneyField
          label="Everyday spending per month (optional)"
          name="spendingMonthly"
          defaultValue={settings.spendingMonthlyCents == null ? "" : (settings.spendingMonthlyCents / 100).toFixed(2)}
          hint={`Leave blank to use the estimate. ${estimateText}`}
        />
      </div>
      <div>
        <Button type="submit">Save plan settings</Button>
      </div>
    </ActionForm>
  );
}
