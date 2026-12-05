import type { ReactNode } from "react";
import {
  addAccountAction,
  addCardAction,
  addGoalAction,
  addIncomeAction,
  addLoanAction,
  addRecurringAction,
  addRetirementAction,
  deleteRecordAction,
} from "@/app/actions/setup";
import { ActionForm } from "@/components/action-form";
import { ConfirmButton } from "@/components/confirm-button";
import { FREQUENCY_OPTIONS, PAY_FREQUENCY_OPTIONS, MoneyField, PctField, SelectField, TextField, Field } from "@/components/field";
import { Button, Card, Disclosure, Empty } from "@/components/ui";
import { CATEGORIES } from "@/core/categories";
import { missingCommonBills } from "@/core/bills";
import { Input } from "@/components/ui";
import { DateField } from "@/components/date-field";
import { nextChargeDate } from "@/core/bills";
import { formatDate, today } from "@/core/dates";
import { formatMoney, formatPct } from "@/core/money";
import type { Overview } from "@/services/overview";

const grid = "grid gap-3 sm:grid-cols-2 lg:grid-cols-3";
const FREQ_LABEL = Object.fromEntries(FREQUENCY_OPTIONS);
const LAG_LABEL: Record<number, string> = { 7: "1 week", 14: "2 weeks" };
const LOAN_TYPE_LABEL: Record<string, string> = { student: "Student loan", auto: "Car loan", mortgage: "Mortgage", personal: "Personal loan", other: "Other loan" };
const ACCOUNT_TYPE_LABEL: Record<string, string> = {
  checking: "Checking",
  savings: "Savings",
  hysa: "High-yield savings",
  brokerage: "Investment account",
  hsa: "Health savings account (HSA)",
  asset: "Car, home or other",
};
const PROMO_KIND_LABEL: Record<string, string> = {
  intro_apr: "0% on purchases",
  balance_transfer: "Balance transfer",
  deferred_interest: "Store financing",
  signup_bonus: "Sign-up bonus",
};
const KIND_LABEL: Record<string, string> = { subscription: "Subscription", bill: "Bill" };
const FEDERAL_LABEL: Record<string, string> = {
  direct_subsidized: "Direct Subsidized",
  direct_unsubsidized: "Direct Unsubsidized",
  plus: "PLUS",
  consolidation: "Consolidation",
  other: "federal",
};

/** " · next <date>", using the paying card's due date when the item has no date of its own. */
function nextLabel(r: Overview["recurring"][number], o: Overview) {
  const dueDay = o.cards.find((c) => c.accountId === r.paidWithAccountId)?.dueDay;
  const next = nextChargeDate(r, dueDay, today());
  if (!next) return "";
  return r.nextChargeOn ? ` · next ${formatDate(next)}` : ` · next ${formatDate(next)} (card due date)`;
}

function DeleteButton({ kind, id, label }: { kind: string; id: number; label: string }) {
  return (
    <form action={deleteRecordAction}>
      <input type="hidden" name="kind" value={kind} />
      <input type="hidden" name="id" value={id} />
      <input type="hidden" name="label" value={label} />
      <ConfirmButton
        variant="danger-ghost"
        size="sm"
        title="You can undo this"
        confirm={`Delete ${label}?${kind === "account" ? " Its balance history and anything attached to it go too." : ""}\n\nChanged your mind later? Use Undo in the sidebar.`}
      >
        Delete
      </ConfirmButton>
    </form>
  );
}

function List({ items, empty }: { items: { key: string | number; main: ReactNode; sub?: ReactNode; del?: ReactNode }[]; empty: string }) {
  if (items.length === 0) return <Empty>{empty}</Empty>;
  return (
    <ul className="divide-y divide-slate-200 dark:divide-slate-800">
      {items.map((i) => (
        <li key={i.key} className="flex items-center gap-3 py-2.5">
          <div className="min-w-0 flex-1">
            <p className="font-medium">{i.main}</p>
            {i.sub && <p className="text-xs text-slate-500 dark:text-slate-400">{i.sub}</p>}
          </div>
          {i.del}
        </li>
      ))}
    </ul>
  );
}

function accountOptions(o: Overview, types?: string[]) {
  return [["", "—"] as const, ...o.accounts.filter((a) => !types || types.includes(a.type)).map((a) => [String(a.id), a.name] as const)];
}

// ---------------------------------------------------------------- steps

export function IncomeStep({ o }: { o: Overview }) {
  return (
    <div className="grid gap-6">
      <Card title="Your income">
        <List
          empty="Your take-home pay is where your plan starts. Find it on a recent pay stub as 'Net pay'."
          items={o.income.map((i) => ({
            key: i.id,
            main: i.name,
            sub: [
              `${i.netPerPaycheckCents != null ? formatMoney(i.netPerPaycheckCents) : "—"} take-home, ${FREQ_LABEL[i.payFrequency]}`,
              i.grossAnnualCents ? `${formatMoney(i.grossAnnualCents)} a year before taxes` : null,
              i.nextPayday ? `next payday ${formatDate(i.nextPayday)}` : null,
              i.payLagDays ? `each paycheck is ${LAG_LABEL[i.payLagDays] ?? `${i.payLagDays} days`} behind` : null,
            ]
              .filter(Boolean)
              .join(" · "),
            del: <DeleteButton kind="income" id={i.id} label={`income ${i.name}`} />,
          }))}
        />
      </Card>
      <Card title="Add income">
        <ActionForm action={addIncomeAction} resetOnSuccess className="grid gap-4">
          <div className={grid}>
            <TextField label="Employer / source" name="name" required placeholder="Employer" />
            <SelectField label="Type" name="kind" options={[["salary", "Salary"], ["hourly", "Hourly"], ["bonus", "Bonus"], ["side", "Side income"], ["other", "Other"]]} />
            <MoneyField label="Yearly pay before taxes" name="gross" hint="Used to work out your employer's 401(k) match and Roth IRA limit" />
            <SelectField label="Pay frequency" name="frequency" defaultValue="biweekly" options={[...PAY_FREQUENCY_OPTIONS]} />
            <DateField label="Next payday" name="nextPayday" fromYear={new Date().getFullYear()} toYear={new Date().getFullYear() + 1} />
            <SelectField
              label="Does each paycheck cover work from an earlier week?"
              name="payLagDays"
              defaultValue="0"
              options={[["0", "No — it covers up to payday"], ["7", "Yes — 1 week behind"], ["14", "Yes — 2 weeks behind"]]}
              hint="Choose '1 week behind' if your paycheck covers work through the week before payday"
            />
            <MoneyField label="Take-home pay per paycheck" name="net" required hint="'Net pay' on your pay stub" />
          </div>
          <Disclosure summary="Optional: paycheck breakdown (per paycheck)">
            <div className={grid}>
              <MoneyField label="401(k) before tax" name="pretax401k" />
              <MoneyField label="Roth 401(k)" name="roth401k" />
              <MoneyField label="Health / dental / vision" name="health" />
              <MoneyField label="Health savings (HSA/FSA)" name="hsaFsa" />
              <MoneyField label="Taxes" name="taxes" />
              <MoneyField label="Other deductions" name="otherDeductions" />
            </div>
          </Disclosure>
          <div>
            <Button>Add income</Button>
          </div>
        </ActionForm>
      </Card>
    </div>
  );
}

export function AccountsStep({ o }: { o: Overview }) {
  return (
    <div className="grid gap-6">
      <Card title="Bank & other accounts">
        <List
          empty="Add the accounts where you keep money, like checking and savings. Use your banking app for the current balance."
          items={o.bankAccounts.map((a) => ({
            key: a.id,
            main: a.name,
            sub: `${ACCOUNT_TYPE_LABEL[a.type] ?? "Account"}${a.institution ? ` · ${a.institution}` : ""} · ${formatMoney(a.balanceCents)}${a.annualRate ? ` · ${formatPct(a.annualRate)} a year` : ""}`,
            del: <DeleteButton kind="account" id={a.id} label={`account ${a.name}`} />,
          }))}
        />
      </Card>
      <Card title="Add account">
        <ActionForm action={addAccountAction} resetOnSuccess className="grid gap-4">
          <div className={grid}>
            <TextField label="Name" name="name" required placeholder="Ally Savings" />
            <SelectField
              label="Type"
              name="type"
              options={Object.entries(ACCOUNT_TYPE_LABEL)}
            />
            <TextField label="Bank or company" name="institution" placeholder="e.g. TD Bank, Chase, Ally" hint="Optional" />
            <MoneyField label="Current balance (or value)" name="balance" required />
            <PctField label="Interest or growth rate per year" name="apy" hint="Optional" />
          </div>
          <div>
            <Button>Add account</Button>
          </div>
        </ActionForm>
      </Card>
      <GoalsCard o={o} />
    </div>
  );
}

function GoalsCard({ o }: { o: Overview }) {
  return (
    <Card title="Savings goals">
      <List
        empty="A savings goal gives your money a purpose, like an emergency fund or a trip. Add one below."
        items={o.goals.map((g) => ({
          key: g.id,
          main: g.name,
          sub: `${formatMoney(g.targetCents)}${g.targetDate ? ` by ${formatDate(g.targetDate)}` : ""}`,
          del: <DeleteButton kind="goal" id={g.id} label={`goal ${g.name}`} />,
        }))}
      />
      <ActionForm action={addGoalAction} resetOnSuccess className="mt-4 grid gap-4">
        <div className={grid}>
          <TextField label="Goal" name="name" required placeholder="Emergency fund" />
          <MoneyField label="Target" name="target" required />
          <DateField label="Target date" name="targetDate" fromYear={new Date().getFullYear()} toYear={new Date().getFullYear() + 40} />
          <SelectField label="Saved in account" name="linkedAccountId" options={accountOptions(o, ["checking", "savings", "hysa", "brokerage"])} />
          <MoneyField label="Monthly contribution" name="monthly" />
        </div>
        <div>
          <Button variant="secondary">Add goal</Button>
        </div>
      </ActionForm>
    </Card>
  );
}

export function CardsStep({ o }: { o: Overview }) {
  const productOptions = [["", "Not in the list / other"] as const, ...o.products.map((p) => [String(p.id), `${p.issuer} — ${p.name}`] as const)];
  return (
    <div className="grid gap-6">
      <Card title="Your credit cards">
        <List
          empty="Grab your latest statement — it lists the balance, limit, interest rate (APR), closing date and due date."
          items={o.cards.map((c) => ({
            key: c.id,
            main: `${c.account.name} ••${c.last4}`,
            sub: [
              `${formatMoney(c.account.balanceCents)} of ${formatMoney(c.creditLimitCents)}`,
              `${formatPct(c.apr)} interest rate`,
              c.statementBalanceCents != null ? `statement balance ${formatMoney(c.statementBalanceCents)}` : null,
              c.dueDay ? `due day ${c.dueDay}` : null,
              c.payStrategy === "statement_full" ? "pays statement in full" : c.payStrategy === "minimum" ? "pays the minimum" : null,
              c.autopay ? "autopay" : null,
              ...[...new Set(c.promotions.map((p) => `${PROMO_KIND_LABEL[p.kind] ?? "Special rate"} until ${formatDate(p.endsOn)}`))],
            ]
              .filter(Boolean)
              .join(" · "),
            del: <DeleteButton kind="account" id={c.accountId} label={`card ${c.account.name} ••${c.last4}`} />,
          }))}
        />
      </Card>
      <Card title="Add credit card">
        <p className="mb-4 text-sm text-slate-500 dark:text-slate-400">Only the last 4 digits are stored — never the full card number.</p>
        <ActionForm action={addCardAction} resetOnSuccess className="grid gap-4">
          <div className={grid}>
            <SelectField label="Card" name="cardProductId" options={productOptions} hint="Pick your card so we can show its rewards" />
            <TextField label="Nickname" name="nickname" hint="Optional" />
            <TextField label="Last 4 digits" name="last4" required pattern="\d{4}" maxLength={4} inputMode="numeric" />
            <MoneyField label="Current balance" name="balance" required />
            <MoneyField label="Statement balance" name="statementBalance" hint="The total on your last statement — what to pay to avoid interest" />
            <MoneyField label="Fees on last statement" name="statementFees" hint="Late or yearly fee on your last statement, if any" />
            <MoneyField label="Credit limit" name="limit" required />
            <PctField label="Interest rate (APR)" name="apr" required hint="On your statement under 'Interest charges'" />
            <TextField label="Day your statement closes" name="statementDay" type="number" min={1} max={31} hint="1–31, printed on your statement" />
            <TextField label="Payment due day" name="dueDay" type="number" min={1} max={31} hint="1–31" />
            <SelectField
              label="I usually pay"
              name="payStrategy"
              defaultValue="statement_full"
              options={[["statement_full", "The full statement balance"], ["minimum", "The minimum payment"]]}
              hint="We work out your minimum payment for you"
            />
            <Field label="Autopay">
              <input type="checkbox" name="autopay" className="h-4 w-4" />
            </Field>
          </div>
          <Disclosure summary="Optional: special rate on this card (0% offer, balance transfer, store financing)">
            <div className={grid}>
              <SelectField
                label="Special rate"
                name="promoKind"
                options={[
                  ["", "None"],
                  ["intro_apr", "0% on purchases"],
                  ["balance_transfer", "Balance transfer"],
                  ["deferred_interest", "Store financing (no interest if paid in time)"],
                ]}
              />
              <DateField label="Ends on" name="promoEndsOn" fromYear={new Date().getFullYear() - 1} toYear={new Date().getFullYear() + 6} />
              <PctField label="Special interest rate" name="promoApr" defaultValue="0" />
              <MoneyField label="Amount at the special rate" name="promoBalance" hint="Leave empty if it covers the whole card" />
              <MoneyField label="Transfer fee" name="promoFee" hint="Balance transfer only" />
            </div>
            <fieldset className="mt-3 grid gap-3 rounded-lg border border-slate-200 p-3 sm:grid-cols-3 dark:border-slate-800">
              <legend className="px-1 text-xs text-slate-500 dark:text-slate-400">Store financing only</legend>
              <MoneyField label="Original purchase amount" name="promoOriginal" hint="Interest is charged back on this amount if not paid off in time" />
              <DateField label="Purchase date" name="promoPurchasedOn" fromYear={new Date().getFullYear() - 6} toYear={new Date().getFullYear()} />
              <PctField label="Interest rate charged if not paid in time" name="promoRetroApr" hint="Leave empty to use the card's regular rate" />
            </fieldset>
          </Disclosure>
          <div>
            <Button>Add card</Button>
          </div>
        </ActionForm>
      </Card>
    </div>
  );
}

export function LoansStep({ o }: { o: Overview }) {
  return (
    <div className="grid gap-6">
      <Card title="Your loans">
        <List
          empty="Use your loan company's website or statement. Add each loan separately — one company often holds several loans at different rates."
          items={o.loans.map((l) => ({
            key: l.id,
            main: l.account.name,
            sub: `${LOAN_TYPE_LABEL[l.loanType] ?? "Loan"}${l.federalLoanType ? ` (${FEDERAL_LABEL[l.federalLoanType] ?? "federal"})` : l.studentLoanKind === "private" ? " (private)" : ""}${l.account.institution ? ` · ${l.account.institution}` : ""} · ${formatMoney(l.account.balanceCents)} at ${formatPct(l.rate)} · ${formatMoney(l.monthlyPaymentCents)}/mo`,
            del: <DeleteButton kind="account" id={l.accountId} label={`loan ${l.account.name}`} />,
          }))}
        />
      </Card>
      <Card title="Add loan">
        <p className="mb-4 text-sm text-slate-500 dark:text-slate-400">
          One company often holds several loans with different rates. Add each loan separately so payoff dates are accurate.
        </p>
        <ActionForm action={addLoanAction} resetOnSuccess className="grid gap-4">
          <div className={grid}>
            <TextField label="Name" name="name" required placeholder="e.g. Student loan 1" />
            <TextField label="Loan company" name="institution" placeholder="e.g. Nelnet" />
            <SelectField label="Type" name="loanType" options={Object.entries(LOAN_TYPE_LABEL)} />
            <MoneyField label="Current balance" name="balance" required />
            <PctField label="Interest rate" name="rate" required />
            <MoneyField label="Monthly payment" name="payment" required />
            <MoneyField label="Extra you pay each month" name="extra" />
            <TextField label="Due day" name="dueDay" type="number" min={1} max={31} />
            <TextField label="Months left to pay" name="termMonths" type="number" min={1} />
            <SelectField label="Can the rate change?" name="rateType" options={[["fixed", "No (fixed)"], ["variable", "Yes (variable)"]]} />
          </div>
          <fieldset className="grid gap-4 rounded-lg border border-slate-200 p-3 sm:grid-cols-3 dark:border-slate-800">
            <legend className="px-1 text-xs text-slate-500 dark:text-slate-400">Student loans only</legend>
            <SelectField label="Federal or private" name="studentLoanKind" options={[["", "—"], ["federal", "Federal"], ["private", "Private"]]} />
            <SelectField
              label="Federal loan type"
              name="federalLoanType"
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
            <SelectField
              label="Repayment plan"
              name="repaymentPlan"
              options={[["", "—"], ["standard", "Standard"], ["graduated", "Graduated"], ["extended", "Extended"], ["income_driven", "Based on my income (IDR)"]]}
              hint="If your payment is based on your income or you work in public service, paying extra may not help"
            />
            <label className="flex items-center gap-2 self-end text-sm">
              <input type="checkbox" name="pursuingPslf" /> I work for government or a nonprofit and plan to have my loans forgiven (PSLF)
            </label>
          </fieldset>
          <div>
            <Button>Add loan</Button>
          </div>
        </ActionForm>
      </Card>
    </div>
  );
}

export function RetirementStep({ o }: { o: Overview }) {
  return (
    <div className="grid gap-6">
      <Card title="Retirement accounts">
        <List
          empty="If your job offers a 401(k), or you have an IRA, add it here. No retirement account yet? That's OK — skip this step."
          items={o.retirement.map((r) => ({
            key: r.id,
            main: r.account.name,
            sub: [
              r.account.type === "401k" ? "401(k)" : "Roth IRA",
              r.account.institution,
              formatMoney(r.account.balanceCents),
              r.traditionalPct != null ? `${formatPct(r.traditionalPct)} before tax` : null,
              r.rothPct != null ? `${formatPct(r.rothPct)} Roth` : null,
              r.goalCents ? `goal ${formatMoney(r.goalCents)}${r.goalDate ? ` by ${formatDate(r.goalDate)}` : ""}` : null,
            ]
              .filter(Boolean)
              .join(" · "),
            del: <DeleteButton kind="account" id={r.accountId} label={`retirement account ${r.account.name}`} />,
          }))}
        />
      </Card>
      <div className="grid gap-6 lg:grid-cols-2">
        <Card title="Add 401(k)">
          <ActionForm action={addRetirementAction} resetOnSuccess className="grid gap-3">
            <input type="hidden" name="kind" value="401k" />
            <TextField label="Name" name="name" required defaultValue="401(k)" />
            <TextField label="Bank or company" name="institution" placeholder="e.g. Vanguard" />
            <MoneyField label="Current balance" name="balance" required />
            <PctField label="% of pay you put in (before tax)" name="traditionalPct" hint="Percent of your pay before taxes" />
            <PctField label="% of pay you put in (Roth)" name="rothPct" hint="Percent of your pay before taxes" />
            <PctField label="Employer match" name="matchRate" hint="How much your employer adds per $1 you put in — e.g. 100 for dollar-for-dollar, 50 for 50¢" />
            <PctField label="Match up to" name="matchUpToPct" hint="…on up to this % of your pay, e.g. 4" />
            <PctField label="Expected growth per year" name="expectedReturn" defaultValue="7" hint="7% is a common long-run assumption" />
            <div>
              <Button>Add 401(k)</Button>
            </div>
          </ActionForm>
        </Card>
        <Card title="Add Roth IRA">
          <ActionForm action={addRetirementAction} resetOnSuccess className="grid gap-3">
            <input type="hidden" name="kind" value="roth_ira" />
            <TextField label="Name" name="name" required defaultValue="Roth IRA" />
            <TextField label="Bank or company" name="institution" placeholder="e.g. Fidelity" />
            <MoneyField label="Current balance" name="balance" required />
            <MoneyField label="Put in so far this year" name="contributedThisYear" hint="Saved for this tax year; add later ones on the Retirement page" />
            <MoneyField label="Amount you plan to put in per year" name="annualContribution" />
            <MoneyField label="Goal amount" name="goal" />
            <DateField label="Goal date" name="goalDate" fromYear={new Date().getFullYear()} toYear={new Date().getFullYear() + 50} />
            <PctField label="Expected growth per year" name="expectedReturn" defaultValue="7" hint="7% is a common long-run assumption" />
            <div>
              <Button>Add Roth IRA</Button>
            </div>
          </ActionForm>
        </Card>
      </div>
    </div>
  );
}

export function RecurringStep({ o }: { o: Overview }) {
  const categoryOptions = Object.entries(CATEGORIES) as [string, string][];
  return (
    <div className="grid gap-6">
      <BillsChecklist o={o} />
      <Card title="Bills & subscriptions">
        <List
          empty="Anything that charges you on a schedule: rent, phone, streaming, insurance."
          items={o.recurring.map((r) => ({
            key: r.id,
            main: r.name,
            sub: `${KIND_LABEL[r.kind] ?? "Bill"} · ${formatMoney(r.amountCents, r.currency)} ${FREQ_LABEL[r.frequency]?.toLowerCase()}${nextLabel(r, o)}${
              r.paidWithAccountId ? ` · paid with ${o.accounts.find((a) => a.id === r.paidWithAccountId)?.name ?? "?"}` : ""
            }`,
            del: <DeleteButton kind="recurring" id={r.id} label={`${KIND_LABEL[r.kind]?.toLowerCase() ?? "bill"} ${r.name}`} />,
          }))}
        />
      </Card>
      <Card title="Add a bill or subscription">
        <ActionForm action={addRecurringAction} resetOnSuccess className="grid gap-4">
          <div className={grid}>
            <TextField label="Name" name="name" required placeholder="Netflix, Rent, Phone…" />
            <SelectField label="Type" name="kind" options={[["subscription", "Subscription"], ["bill", "Bill"]]} />
            <MoneyField label="Amount" name="amount" required />
            <SelectField label="How often" name="frequency" defaultValue="monthly" options={[...FREQUENCY_OPTIONS]} />
            <DateField label="Next charge" name="nextChargeOn" hint="Leave blank for gas or everyday spending on a card — we use the card's due date" fromYear={new Date().getFullYear()} toYear={new Date().getFullYear() + 2} />
            <SelectField label="Paid with" name="paidWithAccountId" options={accountOptions(o)} hint="The card or account it's paid from" />
          </div>
          <Disclosure summary="More options">
            <div className={grid}>
              <SelectField label="Currency" name="currency" options={[["USD", "USD"], ["CAD", "CAD"], ["GBP", "GBP"], ["EUR", "EUR"]]} />
              <SelectField label="Category" name="category" defaultValue="streaming" options={categoryOptions} />
            </div>
          </Disclosure>
          <div>
            <Button>Add</Button>
          </div>
        </ActionForm>
      </Card>
    </div>
  );
}

/** Common bills people forget; each has an inline amount + Add that creates the bill with sensible defaults. */
function BillsChecklist({ o }: { o: Overview }) {
  const missing = missingCommonBills(o.recurring);
  if (missing.length === 0) return null;
  return (
    <Card title="Did you forget any of these?">
      <p className="mb-3 text-xs text-slate-500 dark:text-slate-400">Common bills you haven&apos;t added yet. Type the amount and press Add. Skip any that don&apos;t apply (health insurance only if it isn&apos;t already taken out of your pay).</p>
      <ul className="grid gap-2 sm:grid-cols-2">
        {missing.map((b) => (
          <li key={b.key}>
            <ActionForm action={addRecurringAction} resetOnSuccess className="flex items-center gap-2 text-sm">
              <input type="hidden" name="name" value={b.name} />
              <input type="hidden" name="kind" value={b.kind} />
              <input type="hidden" name="category" value={b.category} />
              <input type="hidden" name="frequency" value={b.frequency} />
              <span className="min-w-0 flex-1 truncate" title={b.name}>{b.name}</span>
              <span className="relative">
                <span className="pointer-events-none absolute left-2 top-1.5 text-slate-500 dark:text-slate-400">$</span>
                <Input name="amount" inputMode="decimal" placeholder="0.00" required aria-label={`${b.name} amount`} className="w-24 pl-5" />
              </span>
              <Button variant="secondary" aria-label={`Add ${b.name}`}>Add</Button>
            </ActionForm>
          </li>
        ))}
      </ul>
    </Card>
  );
}
