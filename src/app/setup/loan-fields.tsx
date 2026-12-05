"use client";

import { useState } from "react";
import { MoneyField, PctField, SelectField, TextField } from "@/components/field";
import { Disclosure } from "@/components/ui";

const grid = "grid gap-3 sm:grid-cols-2 lg:grid-cols-3";

export const LOAN_TYPE_OPTIONS = [
  ["student", "Student loan"],
  ["auto", "Car loan"],
  ["mortgage", "Mortgage"],
  ["personal", "Personal loan"],
  ["other", "Other loan"],
] as const;

export interface LoanDefaults {
  name?: string;
  institution?: string | null;
  loanType?: string;
  balance?: string;
  rate?: string;
  payment?: string;
  extra?: string;
  dueDay?: number | null;
  termMonths?: number | null;
  rateType?: string | null;
  studentLoanKind?: string | null;
  federalLoanType?: string | null;
  repaymentPlan?: string | null;
  pursuingPslf?: boolean;
}

/** The loan form's fields. Pick the loan type first; student-loan questions only appear for student loans. */
export function LoanFields({ defaults = {} }: { defaults?: LoanDefaults }) {
  const [type, setType] = useState(defaults.loanType ?? "student");
  const [kind, setKind] = useState(defaults.studentLoanKind ?? "");
  const student = type === "student";
  const federal = student && kind !== "private";
  const hasMore = Boolean(defaults.institution || (defaults.extra && Number(defaults.extra) > 0) || defaults.termMonths || defaults.rateType === "variable");

  return (
    <div className="grid gap-4">
      <div className={grid}>
        <SelectField label="Type" name="loanType" value={type} onChange={(e) => setType(e.target.value)} options={[...LOAN_TYPE_OPTIONS]} hint="Pick this first — it decides which questions come next" />
        <TextField label="Name" name="name" required defaultValue={defaults.name} placeholder="e.g. Student loan 1" />
        <MoneyField label="Current balance" name="balance" required defaultValue={defaults.balance} />
        <PctField label="Interest rate" name="rate" required defaultValue={defaults.rate} hint="Shown on your loan statement" />
        <MoneyField label="Monthly payment" name="payment" required defaultValue={defaults.payment} />
        <TextField label="Due day" name="dueDay" type="number" min={1} max={31} defaultValue={defaults.dueDay ?? ""} hint="Day of the month it's due, 1–31. Find it on your statement." />
      </div>

      {student && (
        <fieldset className="grid gap-4 rounded-lg border border-slate-200 p-3 sm:grid-cols-2 lg:grid-cols-3 dark:border-slate-800">
          <legend className="px-1 text-sm text-slate-600 dark:text-slate-400">About your student loan</legend>
          <SelectField
            label="Federal or private"
            name="studentLoanKind"
            value={kind}
            onChange={(e) => setKind(e.target.value)}
            options={[["", "—"], ["federal", "Federal (from the government)"], ["private", "Private (from a bank)"]]}
          />
          {federal && (
            <SelectField
              label="Federal loan type"
              name="federalLoanType"
              defaultValue={defaults.federalLoanType ?? ""}
              options={[
                ["", "—"],
                ["direct_subsidized", "Direct Subsidized"],
                ["direct_unsubsidized", "Direct Unsubsidized"],
                ["plus", "PLUS (Grad or Parent)"],
                ["consolidation", "Direct Consolidation"],
                ["other", "Other federal"],
              ]}
              hint="Not sure? Leave blank — studentaid.gov shows it"
            />
          )}
          <SelectField
            label="Repayment plan"
            name="repaymentPlan"
            defaultValue={defaults.repaymentPlan ?? ""}
            options={[["", "—"], ["standard", "Standard"], ["graduated", "Graduated"], ["extended", "Extended"], ["income_driven", "Based on my income (IDR)"]]}
            hint="If your payment is based on your income or you work in public service, paying extra may not help"
          />
          {federal && (
            <label className="flex items-start gap-2 self-end text-sm">
              <input type="checkbox" name="pursuingPslf" defaultChecked={defaults.pursuingPslf} className="mt-0.5 h-4 w-4" />
              <span>I work for government or a nonprofit and plan to have my loans forgiven (PSLF)</span>
            </label>
          )}
        </fieldset>
      )}

      <Disclosure summary="More options" open={hasMore}>
        <div className={grid}>
          <TextField label="Bank or company" name="institution" defaultValue={defaults.institution ?? ""} placeholder="e.g. Nelnet" hint="Who you pay" />
          <MoneyField label="Extra you pay each month" name="extra" defaultValue={defaults.extra} />
          <TextField label="Months left to pay" name="termMonths" type="number" min={1} defaultValue={defaults.termMonths ?? ""} />
          <SelectField label="Can the rate change?" name="rateType" defaultValue={defaults.rateType ?? "fixed"} options={[["fixed", "No (fixed)"], ["variable", "Yes (variable)"]]} />
        </div>
      </Disclosure>
    </div>
  );
}
