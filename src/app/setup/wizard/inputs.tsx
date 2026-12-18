/**
 * The input for each wizard question, by kind and field name. Labels and hints are short: the
 * registry's "where to find it" is offered under each question instead.
 *
 * `names` lists every form field the input submits (a pay strategy also sends "Every month"), so the
 * save knows which values this screen owns, including an unticked box.
 */
import { productLabel } from "@/core/card-names";
import Link from "next/link";
import type { ReactNode } from "react";
import { ChipField } from "@/components/chip-field";
import { DateField } from "@/components/date-field";
import { FREQUENCY_OPTIONS, MONTH_OPTIONS, PAY_FREQUENCY_OPTIONS, MoneyField, PctField, SelectField, TextField } from "@/components/field";
import { PayFields } from "@/components/pay-fields";
import type { FieldKind, FieldRecords, SetupField } from "@/core/setup-fields";
import type { FormValues } from "@/server/setup-form-values";
import type { Overview } from "@/services/overview";
import { DepositFields } from "@/components/deposit-fields";
import { DEPOSIT_FIELD_NAMES } from "@/core/deposits";
import { ACCOUNT_TYPE_LABEL, accountOptions, billPayOptions, depositAccounts } from "../shared";

export interface WizardInput {
  node: ReactNode;
  names: string[];
}

const year = () => new Date().getFullYear();
const one = (name: string, node: ReactNode): WizardInput => ({ node, names: [name] });

function Checkbox({ name, label, checked }: { name: string; label: string; checked: boolean }) {
  return (
    <label className="flex items-center gap-2 text-sm">
      <input type="checkbox" name={name} defaultChecked={checked} className="h-4 w-4" />
      {label}
    </label>
  );
}

const DAY_HINT = "Day of the month, 1–31";
const dayField = (name: string, label: string, v: FormValues) => one(name, <TextField label={label} name={name} type="number" min={1} max={31} inputMode="numeric" defaultValue={v[name]} hint={DAY_HINT} />);

/** The input for one question. `v`: the record's current values (empty for a new one); `record`: the record itself. */
export function wizardInput<K extends FieldKind>(kind: K, f: SetupField<K>, v: FormValues, o: Overview, record?: FieldRecords[K]): WizardInput {
  const name = f.field;
  const money = (label = f.label, hint?: string) => one(name, <MoneyField label={label} name={name} defaultValue={v[name]} hint={hint} />);
  const percent = (label = f.label, hint?: string) => one(name, <PctField label={label} name={name} defaultValue={v[name]} hint={hint} />);
  const text = (label = f.label, props: Partial<Parameters<typeof TextField>[0]> = {}) => one(name, <TextField label={label} name={name} defaultValue={v[name]} {...props} />);
  const date = (label: string, from: number, to: number, hint?: string) => one(name, <DateField label={label} name={name} defaultValue={v[name]} fromYear={from} toYear={to} hint={hint} />);
  const select = (label: string, options: (readonly [string, string])[], hint?: string) => one(name, <SelectField label={label} name={name} defaultValue={v[name] ?? ""} options={options} hint={hint} />);
  const chips = (label: string, options: (readonly [string, string])[], fallback?: string) => one(name, <ChipField label={label} name={name} options={options} defaultValue={v[name] || fallback} required />);
  const check = (label: string) => one(name, <Checkbox name={name} label={label} checked={v[name] === "on"} />);
  const y = year();

  switch (`${kind}.${name}`) {
    // ---------------------------------------------------------------- accounts
    case "account.type":
      return chips("Type", Object.entries(ACCOUNT_TYPE_LABEL), "checking");
    case "account.name":
      return text("Name", { required: true, placeholder: "e.g. TD Checking" });
    case "account.balance":
      return money("Current balance (or value)");
    case "account.minBalance":
      return money("Minimum balance to avoid fees", "Leave empty if there's no fee");
    case "account.institution":
      return text("Bank or company", { placeholder: "e.g. TD Bank, Ally" });
    case "account.apy":
      return percent("Interest or growth rate per year", "APY in your banking app");

    // ---------------------------------------------------------------- income
    case "income.name":
      return text("Employer / source", { required: true, placeholder: "Employer" });
    case "income.net":
      return one(name, <MoneyField label="Take-home pay per paycheck" name={name} required defaultValue={v[name]} hint="If it changes, use a low, typical one" />);
    case "income.frequency":
      return chips("How often you're paid", [...PAY_FREQUENCY_OPTIONS], "biweekly");
    case "income.irregular":
      return check("My pay changes from paycheck to paycheck (tips, commission, changing hours)");
    case "income.nextPayday":
      return date("Next payday", y - 1, y + 1, "If it falls on a holiday, enter the usual date");
    case "income.depositAccountId": {
      if (!o.bankAccounts.length) return select("Deposited into", accountOptions(o, ["checking", "savings", "hysa"]), "Add an account in step 1 to pick it here");
      const net = (record as FieldRecords["income"] | undefined)?.netPerPaycheckCents;
      return { node: <DepositFields accounts={depositAccounts(o)} values={v} netCents={net} />, names: DEPOSIT_FIELD_NAMES };
    }
    case "income.gross":
      return money("Yearly pay before taxes", "Works out your 401(k) match and Roth IRA limit");
    case "income.kind":
      return chips("Type of income", [["salary", "Salary"], ["hourly", "Hourly"], ["bonus", "Bonus"], ["side", "Side income"], ["other", "Other"]], "salary");
    case "income.payLagDays":
      return select("Does each paycheck cover work from an earlier week?", [["0", "No, it covers up to payday"], ["7", "Yes, 1 week behind"], ["14", "Yes, 2 weeks behind"]]);
    case "income.paydayShift":
      return select("If payday is on a weekend or holiday, you're paid", [["before", "The business day before (most common)"], ["after", "The business day after"], ["none", "That day anyway"]]);
    case "income.startDate":
      return date("Job start date (only if you started recently)", y - 1, y + 1, "Your first paycheck is smaller");
    case "income.pretax401k":
    case "income.roth401k":
    case "income.health":
    case "income.hsaFsa":
    case "income.taxes":
    case "income.otherDeductions":
      return money(`${f.label} (per paycheck)`);

    // ---------------------------------------------------------------- housing
    case "housing.mode":
      return chips("Do you rent or own your home?", [["rent", "I rent"], ["own", "I own"]]);
    case "housing.rent":
      return money("Monthly rent");
    case "housing.paidWithAccountId":
      return select("Rent paid with", billPayOptions(o, (record as FieldRecords["housing"] | undefined)?.paidWithAccountId));
    case "housing.rentersInsurance":
      return money("Renter's insurance (per month)");
    case "housing.leaseEndsOn":
      return date("Lease ends", y - 1, y + 5, "You'll get a reminder 60 days before");
    case "housing.mortgagePayment": {
      // A linked mortgage's payment, rate and balance are on its loan.
      const loanId = (record as FieldRecords["housing"] | undefined)?.mortgageLoanId;
      if (loanId != null) {
        const loan = o.loans.find((l) => l.id === loanId);
        return {
          names: [],
          node: (
            <p className="text-base">
              Your mortgage{loan ? ` (${loan.account.name})` : ""} is on the Loans step.{" "}
              <Link href={`/setup?step=loans&edit=${loanId}#item-${loanId}`} className="font-medium text-blue-700 underline underline-offset-2 dark:text-blue-400">
                Edit the mortgage
              </Link>
            </p>
          ),
        };
      }
      return money("Monthly mortgage payment", "Without taxes and insurance");
    }
    case "housing.mortgageBalance":
      return money("Mortgage balance");
    case "housing.mortgageRate":
      return percent("Mortgage interest rate");
    case "housing.mortgageTermMonths":
      return text("Months left on the mortgage", { type: "number", min: 1, placeholder: "e.g. 300" });
    case "housing.escrow":
      return money("Escrow (per month)", "Taxes and insurance paid through your mortgage");
    case "housing.hoa":
      return money("HOA or condo fees (per month)");
    case "housing.homeValue":
      return money("Estimated home value");
    case "housing.propertyTax":
      return money("Property tax (per year)");
    case "housing.homeInsurance":
      return money("Home insurance (per year)");

    // ---------------------------------------------------------------- cards
    case "card.cardProductId":
      return select("Card", [["", "Not in the list / other"], ...o.products.map((p) => [String(p.id), productLabel(p)] as const)], "Pick it to see its rewards");
    case "card.nickname":
      return text("Nickname", { placeholder: "e.g. Groceries card" });
    case "card.last4":
      return text("Last 4 digits", { required: true, pattern: "\\d{4}", maxLength: 4, inputMode: "numeric", hint: "Only these are stored, never the full number" });
    case "card.balance":
      return money("Current balance", "What you owe right now");
    case "card.dueDay":
      return dayField(name, "Payment due day", v);
    case "card.apr":
      return percent("Interest rate (APR)");
    case "card.limit":
      return money("Credit limit");
    case "card.statementBalance":
      return money("Statement balance", "What to pay to avoid interest");
    case "card.statementDay":
      return dayField(name, "Day your statement closes", v);
    case "card.statementFees":
      return money("Fees on last statement", "Late or yearly fee, if any");
    case "card.autopay":
      return check("Autopay is on for this card");
    case "card.payStrategy":
      // The pay strategy, extra payment and "every month" box come as one group (PayFields).
      return { node: <PayFields card={record as FieldRecords["card"] | undefined} />, names: ["payStrategy", "extraPayment", "extraRecurring"] };
    case "card.extraPayment":
      return { node: null, names: [] }; // part of the pay strategy group
    case "card.openedOn":
      return date("Card opened on", y - 50, y, "Older cards help your credit score");
    case "card.annualFeeMonth":
      return select("Month the yearly fee is charged", [["", "The month I opened the card"], ...MONTH_OPTIONS]);
    case "card.annualFee":
      return money("Yearly fee", "Leave empty to use the card's terms");

    // ---------------------------------------------------------------- loans
    case "loan.loanType":
      return chips("Type", [["student", "Student loan"], ["auto", "Car loan"], ["mortgage", "Mortgage"], ["personal", "Personal loan"], ["other", "Other loan"]], "student");
    case "loan.name":
      return text("Name", { placeholder: "e.g. Student loan 1", hint: "Leave empty to call it by its type" });
    case "loan.balance":
      return one(name, <MoneyField label="Current balance" name={name} required defaultValue={v[name]} />);
    case "loan.payment":
      return money("Monthly payment");
    case "loan.dueDay":
      return dayField(name, "Due day", v);
    case "loan.rate":
      return percent("Interest rate");
    case "loan.studentLoanKind":
      return chips("Federal or private", [["federal", "Federal (from the government)"], ["private", "Private (from a bank)"]]);
    case "loan.federalLoanType":
      return select("Federal loan type", [["", "Not sure"], ["direct_subsidized", "Direct Subsidized"], ["direct_unsubsidized", "Direct Unsubsidized"], ["plus", "PLUS (Grad or Parent)"], ["consolidation", "Direct Consolidation"], ["other", "Other federal"]]);
    case "loan.repaymentPlan":
      return select("Repayment plan", [["", "Not sure"], ["standard", "Standard"], ["graduated", "Graduated"], ["extended", "Extended"], ["income_driven", "Based on my income (IDR)"]], "If it's based on your income, paying extra may not help");
    case "loan.pursuingPslf":
      return check("I work for government or a nonprofit and plan to have my loans forgiven (PSLF)");
    case "loan.institution":
      return text("Bank or company", { placeholder: "e.g. Nelnet" });
    case "loan.extra":
      return money("Extra you pay each month");
    case "loan.termMonths":
      return text("Months left to pay", { type: "number", min: 1 });
    case "loan.rateType":
      return chips("Can the rate change?", [["fixed", "No (fixed)"], ["variable", "Yes (variable)"]], "fixed");

    // ---------------------------------------------------------------- retirement (kind is chosen on screen 1)
    case "retirement.kind":
      return chips("Kind of account", [["401k", "401(k)"], ["roth_ira", "Roth IRA"]], "401k");
    case "retirement.name":
      return text("Name", { placeholder: "e.g. Empower 401(k)", hint: "Leave empty to call it 401(k) or Roth IRA" });
    case "retirement.balance":
      return one(name, <MoneyField label="Current balance" name={name} required defaultValue={v[name]} />);
    case "retirement.traditionalPct":
      return percent("% of pay you put in (before tax)");
    case "retirement.matchRate":
      return percent("Employer match", "Per $1 you put in: 100 for dollar-for-dollar, 50 for 50¢");
    case "retirement.matchUpToPct":
      return percent("Match up to", "…on up to this % of your pay, e.g. 4");
    case "retirement.contributedThisYear":
      return money("Put in so far this year", "Recorded as one contribution for this tax year");
    case "retirement.annualContribution":
      return money("Amount you plan to put in per year");
    case "retirement.institution":
      return text("Bank or company", { placeholder: "e.g. Schwab" });
    case "retirement.expectedReturn":
      return percent("Expected growth per year", "7% is a common long-run assumption");
    case "retirement.rothPct":
      return percent("% of pay you put in (Roth 401(k))");
    case "retirement.goal":
      return money("Goal amount");
    case "retirement.goalDate":
      return date("Goal date", y - 1, y + 50);
    case "retirement.vestingSchedule":
      return select("Vesting schedule", [["", "Not sure"], ["immediate", "It's mine right away"], ["cliff", "All of it after a number of years"], ["graded", "A bit more each year"]]);
    case "retirement.vestingYears":
      return text("Years until it's all yours", { type: "number", min: 1, max: 10, hint: "e.g. 3 for a 3-year cliff" });
    case "retirement.vestingStartDate":
      return date("Vesting counts from", y - 45, y, "Usually your hire date");
    case "retirement.employerBalance":
      return money("Employer money in the account");
    case "retirement.vestedPct":
      return percent("Share that's yours now", "Only if your plan works differently");

    // ---------------------------------------------------------------- bills
    case "recurring.name":
      return text("Name", { required: true, placeholder: "Netflix, Phone, Gym…" });
    case "recurring.amount":
      return money("Amount");
    case "recurring.frequency":
      return chips("How often", [...FREQUENCY_OPTIONS], "monthly");
    case "recurring.nextChargeOn":
      return date("Next charge date", y - 1, y + 2, "Leave blank for spending on a card: we use the card's due date");
    case "recurring.paidWithAccountId":
      return select("Paid with", billPayOptions(o, (record as FieldRecords["recurring"] | undefined)?.paidWithAccountId), "The card or account it comes out of");

    // ---------------------------------------------------------------- goals
    case "goal.name":
      return text("Goal", { required: true, placeholder: "e.g. Vacation", hint: "Your emergency fund is already in your plan" });
    case "goal.target":
      return money("Target");
    case "goal.targetDate":
      return date("Target date", y - 1, y + 40);
    case "goal.linkedAccountId":
      return select("Saved in account", accountOptions(o, ["checking", "savings", "hysa", "brokerage"]));
    case "goal.monthly":
      return money("Monthly contribution");

    default:
      throw new Error(`No wizard input for ${kind}.${name}`);
  }
}
