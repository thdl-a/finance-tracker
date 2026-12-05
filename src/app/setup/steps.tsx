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
import { FREQUENCY_OPTIONS, PAY_FREQUENCY_OPTIONS, MoneyField, PctField, SelectField, TextField, Field } from "@/components/field";
import { Button, Card, Empty } from "@/components/ui";
import { CATEGORIES } from "@/core/categories";
import { missingCommonBills } from "@/core/bills";
import { Input } from "@/components/ui";
import { DateField } from "@/components/date-field";
import { nextChargeDate } from "@/core/bills";
import { today } from "@/core/dates";
import { formatMoney, formatPct } from "@/core/money";
import type { Overview } from "@/services/overview";

const grid = "grid gap-3 sm:grid-cols-2 lg:grid-cols-3";
const FREQ_LABEL = Object.fromEntries(FREQUENCY_OPTIONS);
const LAG_LABEL: Record<number, string> = { 7: "1 week", 14: "2 weeks" };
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
  return r.nextChargeOn ? ` · next ${next}` : ` · next ${next} (card due date)`;
}

function DeleteButton({ kind, id, label }: { kind: string; id: number; label: string }) {
  return (
    <form action={deleteRecordAction}>
      <input type="hidden" name="kind" value={kind} />
      <input type="hidden" name="id" value={id} />
      <input type="hidden" name="label" value={label} />
      <Button variant="ghost" className="text-xs text-rose-600" title="Undoable from History">
        Delete
      </Button>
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
            {i.sub && <p className="text-xs text-slate-500">{i.sub}</p>}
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
          empty="No income yet."
          items={o.income.map((i) => ({
            key: i.id,
            main: i.name,
            sub: [
              `${i.netPerPaycheckCents != null ? formatMoney(i.netPerPaycheckCents) : "—"} net, ${FREQ_LABEL[i.payFrequency]}`,
              i.grossAnnualCents ? `${formatMoney(i.grossAnnualCents)} gross/yr` : null,
              i.nextPayday ? `next payday ${i.nextPayday}` : null,
              i.payLagDays ? `paid ${LAG_LABEL[i.payLagDays] ?? `${i.payLagDays} days`} after the pay period ends` : null,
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
            <MoneyField label="Gross salary (per year)" name="gross" hint="Used for 401(k) match and Roth eligibility" />
            <SelectField label="Pay frequency" name="frequency" defaultValue="biweekly" options={[...PAY_FREQUENCY_OPTIONS]} />
            <DateField label="Next payday" name="nextPayday" fromYear={new Date().getFullYear()} toYear={new Date().getFullYear() + 1} />
            <SelectField
              label="Paid how long after the pay period ends?"
              name="payLagDays"
              defaultValue="0"
              options={[["0", "Same day (current pay)"], ["7", "1 week later"], ["14", "2 weeks later"]]}
              hint="e.g. 1 week later if each paycheck covers hours worked through the week before"
            />
            <MoneyField label="Net paycheck (take-home)" name="net" required />
          </div>
          <details>
            <summary className="cursor-pointer text-sm text-slate-500">Optional: paycheck breakdown (per paycheck)</summary>
            <div className={`${grid} mt-3`}>
              <MoneyField label="Pre-tax 401(k)" name="pretax401k" />
              <MoneyField label="Roth 401(k)" name="roth401k" />
              <MoneyField label="Health / dental / vision" name="health" />
              <MoneyField label="HSA / FSA" name="hsaFsa" />
              <MoneyField label="Taxes" name="taxes" />
              <MoneyField label="Other deductions" name="otherDeductions" />
            </div>
          </details>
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
          empty="No accounts yet."
          items={o.bankAccounts.map((a) => ({
            key: a.id,
            main: a.name,
            sub: `${a.type.toUpperCase()}${a.institution ? ` · ${a.institution}` : ""} · ${formatMoney(a.balanceCents)}${a.annualRate ? ` · ${formatPct(a.annualRate)} APY` : ""}`,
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
              options={[["checking", "Checking"], ["savings", "Savings"], ["hysa", "High-yield savings"], ["brokerage", "Brokerage"], ["hsa", "HSA"], ["asset", "Asset (car, home…)"]]}
            />
            <TextField label="Institution" name="institution" placeholder="TD Bank, Chase, Ally…" />
            <MoneyField label="Current balance / value" name="balance" required />
            <PctField label="APY / expected return" name="apy" hint="Optional" />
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
        empty="No goals yet (e.g. emergency fund)."
        items={o.goals.map((g) => ({
          key: g.id,
          main: g.name,
          sub: `${formatMoney(g.targetCents)}${g.targetDate ? ` by ${g.targetDate}` : ""}`,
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
          empty="No cards yet."
          items={o.cards.map((c) => ({
            key: c.id,
            main: `${c.account.name} ••${c.last4}`,
            sub: [
              `${formatMoney(c.account.balanceCents)} of ${formatMoney(c.creditLimitCents)}`,
              `${formatPct(c.apr)} APR`,
              c.statementBalanceCents != null ? `statement ${formatMoney(c.statementBalanceCents)}` : null,
              c.dueDay ? `due day ${c.dueDay}` : null,
              c.payStrategy === "statement_full" ? "pays statement in full" : c.payStrategy === "minimum" ? "pays the minimum" : null,
              c.autopay ? "autopay" : null,
              ...[...new Set(c.promotions.map((p) => `${p.kind.replace("_", " ")} until ${p.endsOn}`))],
            ]
              .filter(Boolean)
              .join(" · "),
            del: <DeleteButton kind="account" id={c.accountId} label={`card ${c.account.name} ••${c.last4}`} />,
          }))}
        />
      </Card>
      <Card title="Add credit card">
        <p className="mb-4 text-sm text-slate-500">Only the last 4 digits are stored — never the full card number.</p>
        <ActionForm action={addCardAction} resetOnSuccess className="grid gap-4">
          <div className={grid}>
            <SelectField label="Card" name="cardProductId" options={productOptions} hint="Pick from the catalog to get its rewards" />
            <TextField label="Nickname" name="nickname" hint="Optional, or required if not in the list" />
            <TextField label="Last 4 digits" name="last4" required pattern="\d{4}" maxLength={4} inputMode="numeric" />
            <MoneyField label="Current balance" name="balance" required />
            <MoneyField label="Last statement balance" name="statementBalance" hint="From your latest statement; what to pay to avoid interest" />
            <MoneyField label="Fees on last statement" name="statementFees" hint="Late or annual fee, if any. Part of the minimum due" />
            <MoneyField label="Credit limit" name="limit" required />
            <PctField label="Purchase APR" name="apr" required />
            <TextField label="Statement closes on day" name="statementDay" type="number" min={1} max={31} />
            <TextField label="Payment due day" name="dueDay" type="number" min={1} max={31} />
            <SelectField
              label="I usually pay"
              name="payStrategy"
              defaultValue="statement_full"
              options={[["statement_full", "Statement balance in full"], ["minimum", "Minimum payment due"]]}
              hint="Minimum is worked out for you: 1% of the statement + interest + fees, at least $25"
            />
            <Field label="Autopay">
              <input type="checkbox" name="autopay" className="h-4 w-4" />
            </Field>
          </div>
          <details>
            <summary className="cursor-pointer text-sm text-slate-500">Optional: active promotion (0% APR, balance transfer, deferred interest)</summary>
            <div className={`${grid} mt-3`}>
              <SelectField
                label="Promotion"
                name="promoKind"
                options={[
                  ["", "None"],
                  ["intro_apr", "Intro APR on purchases"],
                  ["balance_transfer", "Balance transfer APR"],
                  ["deferred_interest", "Deferred interest (store card / financing)"],
                ]}
              />
              <DateField label="Ends on" name="promoEndsOn" fromYear={new Date().getFullYear() - 1} toYear={new Date().getFullYear() + 6} />
              <PctField label="Promo APR" name="promoApr" defaultValue="0" />
              <MoneyField label="Amount on this promo" name="promoBalance" hint="Leave empty if it covers the whole card. Needed for deferred interest" />
              <MoneyField label="Transfer fee" name="promoFee" hint="Balance transfer only" />
            </div>
            <fieldset className="mt-3 grid gap-3 rounded-lg border border-slate-200 p-3 sm:grid-cols-3 dark:border-slate-800">
              <legend className="px-1 text-xs text-slate-500">Deferred interest only</legend>
              <MoneyField label="Original purchase amount" name="promoOriginal" hint="Back-interest is charged on this if not paid off in time" />
              <DateField label="Purchase date" name="promoPurchasedOn" fromYear={new Date().getFullYear() - 6} toYear={new Date().getFullYear()} />
              <PctField label="APR charged back if not paid in time" name="promoRetroApr" hint="Leave empty to use the card's regular APR" />
            </fieldset>
          </details>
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
          empty="No loans yet."
          items={o.loans.map((l) => ({
            key: l.id,
            main: l.account.name,
            sub: `${l.loanType}${l.federalLoanType ? ` (${FEDERAL_LABEL[l.federalLoanType]})` : l.studentLoanKind === "private" ? " (private)" : ""}${l.account.institution ? ` · ${l.account.institution}` : ""} · ${formatMoney(l.account.balanceCents)} at ${formatPct(l.rate)} · ${formatMoney(l.monthlyPaymentCents)}/mo`,
            del: <DeleteButton kind="account" id={l.accountId} label={`loan ${l.account.name}`} />,
          }))}
        />
      </Card>
      <Card title="Add loan">
        <p className="mb-4 text-sm text-slate-500">
          Student loans from one servicer (e.g. CRI) are often several loans with different rates — add each one separately for accurate payoff dates.
        </p>
        <ActionForm action={addLoanAction} resetOnSuccess className="grid gap-4">
          <div className={grid}>
            <TextField label="Name" name="name" required placeholder="CRI loan 1-01" />
            <TextField label="Servicer / lender" name="institution" placeholder="CRI" />
            <SelectField label="Type" name="loanType" options={[["student", "Student"], ["auto", "Auto"], ["mortgage", "Mortgage"], ["personal", "Personal"], ["other", "Other"]]} />
            <MoneyField label="Current balance" name="balance" required />
            <PctField label="Interest rate" name="rate" required />
            <MoneyField label="Monthly payment" name="payment" required />
            <MoneyField label="Extra payment / month" name="extra" />
            <TextField label="Due day" name="dueDay" type="number" min={1} max={31} />
            <TextField label="Remaining term (months)" name="termMonths" type="number" min={1} />
            <SelectField label="Rate type" name="rateType" options={[["fixed", "Fixed"], ["variable", "Variable"]]} />
          </div>
          <fieldset className="grid gap-4 rounded-lg border border-slate-200 p-3 sm:grid-cols-3 dark:border-slate-800">
            <legend className="px-1 text-xs text-slate-500">Student loans only</legend>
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
              hint="Shown on studentaid.gov or your servicer's loan details"
            />
            <SelectField
              label="Repayment plan"
              name="repaymentPlan"
              options={[["", "—"], ["standard", "Standard"], ["graduated", "Graduated"], ["extended", "Extended"], ["income_driven", "Income-driven (IDR)"]]}
              hint="On IDR or PSLF, paying extra may not save you money"
            />
            <label className="flex items-center gap-2 self-end text-sm">
              <input type="checkbox" name="pursuingPslf" /> Pursuing Public Service Loan Forgiveness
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
          empty="No retirement accounts yet."
          items={o.retirement.map((r) => ({
            key: r.id,
            main: r.account.name,
            sub: [
              r.account.type === "401k" ? "401(k)" : "Roth IRA",
              r.account.institution,
              formatMoney(r.account.balanceCents),
              r.traditionalPct != null ? `${formatPct(r.traditionalPct)} traditional` : null,
              r.rothPct != null ? `${formatPct(r.rothPct)} Roth` : null,
              r.goalCents ? `goal ${formatMoney(r.goalCents)}${r.goalDate ? ` by ${r.goalDate}` : ""}` : null,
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
            <TextField label="Provider" name="institution" placeholder="Vanguard" />
            <MoneyField label="Current balance" name="balance" required />
            <PctField label="Your traditional contribution" name="traditionalPct" hint="% of gross pay" />
            <PctField label="Your Roth 401(k) contribution" name="rothPct" hint="% of gross pay" />
            <PctField label="Employer match rate" name="matchRate" hint="e.g. 100 for dollar-for-dollar, 50 for half" />
            <PctField label="Match up to" name="matchUpToPct" hint="% of salary the match applies to, e.g. 4" />
            <PctField label="Expected yearly return" name="expectedReturn" defaultValue="7" />
            <div>
              <Button>Add 401(k)</Button>
            </div>
          </ActionForm>
        </Card>
        <Card title="Add Roth IRA">
          <ActionForm action={addRetirementAction} resetOnSuccess className="grid gap-3">
            <input type="hidden" name="kind" value="roth_ira" />
            <TextField label="Name" name="name" required defaultValue="Roth IRA" />
            <TextField label="Provider" name="institution" placeholder="Fidelity" />
            <MoneyField label="Current balance" name="balance" required />
            <MoneyField label="Contributed so far this year" name="contributedThisYear" hint="Saved as a contribution for this tax year; record later ones on the Retirement page" />
            <MoneyField label="Planned contribution per year" name="annualContribution" />
            <MoneyField label="Goal amount" name="goal" />
            <DateField label="Goal date" name="goalDate" fromYear={new Date().getFullYear()} toYear={new Date().getFullYear() + 50} />
            <PctField label="Expected yearly return" name="expectedReturn" defaultValue="7" />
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
      <Card title="Subscriptions & bills">
        <List
          empty="Nothing yet."
          items={o.recurring.map((r) => ({
            key: r.id,
            main: r.name,
            sub: `${r.kind} · ${formatMoney(r.amountCents, r.currency)} ${FREQ_LABEL[r.frequency]?.toLowerCase()}${nextLabel(r, o)}${
              r.paidWithAccountId ? ` · paid with ${o.accounts.find((a) => a.id === r.paidWithAccountId)?.name ?? "?"}` : ""
            }`,
            del: <DeleteButton kind="recurring" id={r.id} label={`${r.kind} ${r.name}`} />,
          }))}
        />
      </Card>
      <BillsChecklist o={o} />
      <Card title="Add subscription or bill">
        <ActionForm action={addRecurringAction} resetOnSuccess className="grid gap-4">
          <div className={grid}>
            <TextField label="Name" name="name" required placeholder="Netflix, Rent, Phone…" />
            <SelectField label="Kind" name="kind" options={[["subscription", "Subscription"], ["bill", "Fixed bill"]]} />
            <MoneyField label="Amount" name="amount" required />
            <SelectField label="Currency" name="currency" options={[["USD", "USD"], ["CAD", "CAD"], ["GBP", "GBP"], ["EUR", "EUR"]]} />
            <SelectField label="How often" name="frequency" defaultValue="monthly" options={[...FREQUENCY_OPTIONS]} />
            <DateField label="Next charge" name="nextChargeOn" hint="Leave empty for gas or other spending on a card: the card's due date is used" fromYear={new Date().getFullYear()} toYear={new Date().getFullYear() + 2} />
            <SelectField label="Paid with" name="paidWithAccountId" options={accountOptions(o)} hint="Lets the app suggest a better card" />
            <SelectField label="Category" name="category" defaultValue="streaming" options={categoryOptions} />
          </div>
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
    <Card title="Did you include…?">
      <p className="mb-3 text-xs text-slate-500">Common bills not entered yet. Type the amount and add; skip any that don&apos;t apply (health insurance only if it isn&apos;t deducted from your pay).</p>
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
                <span className="pointer-events-none absolute left-2 top-1.5 text-slate-400">$</span>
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
