import Link from "next/link";
import type { ReactNode } from "react";
import {
  addAccountAction,
  addCardAction,
  addGoalAction,
  addIncomeAction,
  addLoanAction,
  addRecurringAction,
  addRetirementAction,
} from "@/app/actions/setup";
import { ActionForm } from "@/components/action-form";
import { DateField } from "@/components/date-field";
import { FREQUENCY_OPTIONS, MONTH_OPTIONS, PAY_FREQUENCY_OPTIONS, MoneyField, PctField, SelectField, TextField } from "@/components/field";
import { Card, Disclosure, Empty, Input } from "@/components/ui";
import { CardPanel } from "@/components/card-panel";
import { PayFields } from "@/components/pay-fields";
import { cardFactsFrom, dueSortKey, nextPayment } from "@/core/card-panel";
import { Button } from "@/components/ui";
import { missingCommonBills, nextChargeDate } from "@/core/bills";
import { CATEGORIES } from "@/core/categories";
import { formatDate, today } from "@/core/dates";
import { formatMoney, formatPct } from "@/core/money";
import type { Overview } from "@/services/overview";
import type { SetupProgress } from "@/services/setup-progress";
import { skipCommonBillAction } from "./actions";
import { Choice } from "./choice";
import { UpcomingPaychecks } from "./paychecks";
import { LoanFields } from "./loan-fields";
import {
  ACCOUNT_TYPE_LABEL,
  anchorId,
  DeleteButton,
  EditingTitle,
  EditLink,
  FormActions,
  FREQ_LABEL,
  grid,
  hint,
  KIND_LABEL,
  List,
  LOAN_TYPE_LABEL,
  accountOptions,
  dollars,
  moneyOr,
  numId,
  pctOr,
  pctVal,
  stepHref,
  RecordChips,
} from "./shared";

const LAG_LABEL: Record<number, string> = { 7: "1 week", 14: "2 weeks" };
const FEDERAL_LABEL: Record<string, string> = {
  direct_subsidized: "Direct Subsidized",
  direct_unsubsidized: "Direct Unsubsidized",
  plus: "PLUS",
  consolidation: "Consolidation",
  other: "federal",
};
const year = () => new Date().getFullYear();


/** " · next <date>", using the paying card's due date when the item has no date of its own. */
export function nextLabel(r: Overview["recurring"][number], o: Overview) {
  const dueDay = o.cards.find((c) => c.accountId === r.paidWithAccountId)?.dueDay;
  const next = nextChargeDate(r, dueDay, today());
  if (!next) return "";
  return r.nextChargeOn ? ` · next ${formatDate(next)}` : ` · next ${formatDate(next)} (card due date)`;
}

/** `add`: the setup wizard, shown in place of the step's own "Add" form (not while editing). */
type StepProps = { o: Overview; edit?: string; add?: ReactNode; progress?: SetupProgress };

// ---------------------------------------------------------------- income

function IncomeForm({ income, o }: { income?: Overview["income"][number]; o: Overview }) {
  const editing = !!income;
  const depositOptions = accountOptions(o, ["checking", "savings", "hysa"]);
  const hasMore = Boolean(
    income &&
      (income.grossAnnualCents || income.payLagDays || income.paydayShift !== "before" || income.pretax401kCents || income.roth401kCents || income.healthCents || income.hsaFsaCents || income.taxesCents || income.otherDeductionsCents),
  );
  return (
    <ActionForm action={addIncomeAction} resetOnSuccess={!editing} doneHref={editing ? stepHref("income") : undefined} className="grid gap-4">
      {income && <input type="hidden" name="id" value={income.id} />}
      <div className={grid}>
        <TextField label="Employer / source" name="name" required placeholder="Employer" defaultValue={income?.name} />
        <SelectField label="Type" name="kind" defaultValue={income?.kind ?? "salary"} options={[["salary", "Salary"], ["hourly", "Hourly"], ["bonus", "Bonus"], ["side", "Side income"], ["other", "Other"]]} />
        <MoneyField
          label="Take-home pay per paycheck"
          name="net"
          required
          defaultValue={dollars(income?.netPerPaycheckCents)}
          hint="'Net pay' on your pay stub. If it changes from paycheck to paycheck, use a low, typical one."
        />
      </div>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" name="irregular" defaultChecked={income?.irregular} className="h-4 w-4" />
        My pay changes from paycheck to paycheck (tips, commission, changing hours)
      </label>
      <div className="rounded-lg border border-blue-200 bg-blue-50 p-3 dark:border-blue-900 dark:bg-blue-950/30">
        <p className="mb-3 text-sm font-medium text-slate-900 dark:text-slate-100">Your plan lines up with your paydays, so these two matter most.</p>
        <div className="grid gap-3 sm:grid-cols-2">
          <SelectField label="Pay frequency" name="frequency" defaultValue={income?.payFrequency ?? "biweekly"} options={[...PAY_FREQUENCY_OPTIONS]} />
          <DateField
            label="Next payday"
            name="nextPayday"
            defaultValue={income?.nextPayday}
            fromYear={year() - 1}
            toYear={year() + 1}
            hint="Your regular payday. If it falls on a holiday, enter the usual date; the plan moves it for you."
          />
          <DateField
            label="Job start date (only if you started recently)"
            name="startDate"
            defaultValue={income?.startDate}
            fromYear={year() - 1}
            toYear={year() + 1}
            hint="Your first paycheck only covers the weekdays you worked, so the plan counts less for it. Also set 'Does each paycheck cover work from an earlier week?' under More options."
          />
        </div>
      </div>
      <div className="grid gap-1">
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          <SelectField
            label="Deposited into"
            name="depositAccountId"
            defaultValue={income?.depositAccountId != null ? String(income.depositAccountId) : ""}
            options={depositOptions}
            hint="One of the accounts from step 1"
          />
        </div>
        {depositOptions.length === 1 && (
          <p className={hint}>
            No bank account yet. <Link href={stepHref("accounts")} className="font-medium text-blue-700 underline dark:text-blue-400">Add one in step 1</Link>, then come back.
          </p>
        )}
      </div>
      <Disclosure summary="More options" open={hasMore}>
        <div className="grid gap-4">
          <div className={grid}>
            <MoneyField label="Yearly pay before taxes" name="gross" defaultValue={dollars(income?.grossAnnualCents)} hint="Used to work out your employer's 401(k) match and Roth IRA limit" />
            <SelectField
              label="Does each paycheck cover work from an earlier week?"
              name="payLagDays"
              defaultValue={String(income?.payLagDays ?? 0)}
              options={[["0", "No — it covers up to payday"], ["7", "Yes — 1 week behind"], ["14", "Yes — 2 weeks behind"]]}
              hint="Choose '1 week behind' if your paycheck covers work through the week before payday"
            />
            <SelectField
              label="If payday is on a weekend or holiday, you're paid"
              name="paydayShift"
              defaultValue={income?.paydayShift ?? "before"}
              options={[["before", "The business day before (most common)"], ["after", "The business day after"], ["none", "That day anyway"]]}
              hint="Federal holidays are built in, e.g. Christmas on a Friday means Thursday."
            />
          </div>
          <fieldset className="grid gap-3">
            <legend className="mb-2 text-sm font-medium text-slate-800 dark:text-slate-200">Paycheck breakdown (per paycheck)</legend>
            <div className={grid}>
              <MoneyField label="401(k) before tax" name="pretax401k" defaultValue={dollars(income?.pretax401kCents)} />
              <MoneyField label="Roth 401(k)" name="roth401k" defaultValue={dollars(income?.roth401kCents)} />
              <MoneyField label="Health / dental / vision" name="health" defaultValue={dollars(income?.healthCents)} />
              <MoneyField label="Health savings (HSA/FSA)" name="hsaFsa" defaultValue={dollars(income?.hsaFsaCents)} />
              <MoneyField label="Taxes" name="taxes" defaultValue={dollars(income?.taxesCents)} />
              <MoneyField label="Other deductions" name="otherDeductions" defaultValue={dollars(income?.otherDeductionsCents)} />
            </div>
          </fieldset>
        </div>
      </Disclosure>
      <FormActions editing={editing} addLabel="Add income" step="income" />
    </ActionForm>
  );
}

export function IncomeStep({ o, edit, add, progress }: StepProps) {
  const editId = numId(edit);
  const editing = o.income.find((i) => i.id === editId);
  return (
    <div className="grid gap-6">
      {!editing && add}
      {(o.income.length > 0 || !add) && (
        <Card title="Your income">
          <List
            empty="Your take-home pay is where your plan starts. Find it on a recent pay stub as 'Net pay'."
            items={o.income.map((i) => ({
              key: i.id,
                chips: <RecordChips progress={progress} kind="income" id={i.id} />,
              main: i.name,
              sub: [
                `${i.netPerPaycheckCents != null ? formatMoney(i.netPerPaycheckCents) : "—"} take-home${i.irregular ? " (amount varies)" : ""}, ${FREQ_LABEL[i.payFrequency]?.toLowerCase()}`,
                i.grossAnnualCents ? `${formatMoney(i.grossAnnualCents)} a year before taxes` : null,
                i.nextPayday ? `next payday ${formatDate(i.nextPayday)}` : null,
                i.depositAccountId ? `deposited into ${o.accounts.find((a) => a.id === i.depositAccountId)?.name ?? "an account"}` : null,
                i.payLagDays ? `each paycheck is ${LAG_LABEL[i.payLagDays] ?? `${i.payLagDays} days`} behind` : null,
                i.startDate ? `started ${formatDate(i.startDate)}` : null,
              ]
                .filter(Boolean)
                .join(" · "),
              actions:
                editing?.id === i.id ? undefined : (
                  <>
                    <EditLink step="income" editKey={i.id} name={i.name} />
                    <DeleteButton kind="income" id={i.id} label={`income ${i.name}`} />
                  </>
                ),
              editing:
                editing?.id === i.id ? (
                  <>
                    <EditingTitle>{i.name}</EditingTitle>
                    <IncomeForm income={i} o={o} />
                  </>
                ) : undefined,
            }))}
          />
        </Card>
      )}
      {!editing && o.income.some((i) => (i.netPerPaycheckCents ?? 0) > 0) && <UpcomingPaychecks income={o.income} />}
      {!editing &&
        !add && (
          <Card title="Add income">
            <IncomeForm o={o} />
          </Card>
        )}
    </div>
  );
}

// ---------------------------------------------------------------- accounts

function AccountForm({ account }: { account?: Overview["bankAccounts"][number] }) {
  const editing = !!account;
  return (
    <ActionForm action={addAccountAction} resetOnSuccess={!editing} doneHref={editing ? stepHref("accounts") : undefined} className="grid gap-4">
      {account && <input type="hidden" name="id" value={account.id} />}
      <div className={grid}>
        <TextField label="Name" name="name" required placeholder="Ally Savings" defaultValue={account?.name} />
        <SelectField label="Type" name="type" defaultValue={account?.type ?? "checking"} options={Object.entries(ACCOUNT_TYPE_LABEL)} />
        <MoneyField label="Current balance (or value)" name="balance" required defaultValue={dollars(account?.balanceCents)} hint="From your banking app" />
        <MoneyField
          label="Minimum balance to avoid fees"
          name="minBalance"
          defaultValue={dollars(account?.minBalanceCents)}
          hint="Some checking accounts charge a monthly fee below a set balance, e.g. $250. Leave blank if none."
        />
      </div>
      <Disclosure summary="More options" open={Boolean(account?.institution || account?.annualRate)}>
        <div className={grid}>
          <TextField label="Bank or company" name="institution" placeholder="e.g. TD Bank, Chase, Ally" defaultValue={account?.institution ?? ""} />
          <PctField label="Interest or growth rate per year" name="apy" defaultValue={pctVal(account?.annualRate)} />
        </div>
      </Disclosure>
      <FormActions editing={editing} addLabel="Add account" step="accounts" />
    </ActionForm>
  );
}

export function AccountsStep({ o, edit, add, progress }: StepProps) {
  const accountEdit = numId(edit);
  const editingAccount = o.bankAccounts.find((a) => a.id === accountEdit);
  return (
    <div className="grid gap-6">
      {!editingAccount && add}
      {(o.bankAccounts.length > 0 || !add) && (
        <Card title="Bank & other accounts">
          <p className={`mb-4 ${hint}`}>
            Your plan keeps about 1 month of expenses in checking and puts the rest in savings. Add your checking and savings accounts first — later steps let you pick from them.
          </p>
          <List
            empty="Add the accounts where you keep money, like checking and savings. Use your banking app for the current balance."
            items={o.bankAccounts.map((a) => ({
              key: a.id,
                chips: <RecordChips progress={progress} kind="account" id={a.id} />,
              main: a.name,
              sub: [
                ACCOUNT_TYPE_LABEL[a.type] ?? "Account",
                a.institution,
                formatMoney(a.balanceCents),
                a.annualRate ? `${formatPct(a.annualRate)} a year` : null,
                a.minBalanceCents ? `keep at least ${formatMoney(a.minBalanceCents)} to avoid fees` : null,
              ]
                .filter(Boolean)
                .join(" · "),
              actions:
                editingAccount?.id === a.id ? undefined : (
                  <>
                    <EditLink step="accounts" editKey={a.id} name={a.name} />
                    <DeleteButton kind="account" id={a.id} label={`account ${a.name}`} />
                  </>
                ),
              editing:
                editingAccount?.id === a.id ? (
                  <>
                    <EditingTitle>{a.name}</EditingTitle>
                    <AccountForm account={a} />
                  </>
                ) : undefined,
            }))}
          />
        </Card>
      )}
      {!editingAccount &&
        !add && (
          <Card title="Add account">
            <AccountForm />
          </Card>
        )}
    </div>
  );
}

// ---------------------------------------------------------------- cards

function CardForm({ card, o, focusField }: { card?: Overview["cards"][number]; o: Overview; focusField?: string }) {
  const editing = !!card;
  const productOptions = [["", "Not in the list / other"] as const, ...o.products.map((p) => [String(p.id), `${p.issuer} — ${p.name}`] as const)];
  // The account name is the nickname, or the card's name when there isn't one.
  const nickname = card && card.account.name !== card.product?.name && card.account.name !== "Credit card" ? card.account.name : "";
  const hasStatement = Boolean(card && (card.statementBalanceCents != null || card.statementDay || card.statementFeesCents || card.autopay || card.payStrategySetting !== "auto" || card.extraPaymentCents));
  const hasDetails = Boolean(card && (card.openedOn || card.annualFeeMonth || card.annualFeeCents != null));
  const focus = (name: string) => (focusField === name ? { autoFocus: true } : {});
  return (
    <ActionForm action={addCardAction} resetOnSuccess={!editing} doneHref={editing ? stepHref("cards") : undefined} className="grid gap-5">
      {card && <input type="hidden" name="id" value={card.id} />}
      <section className="grid gap-3" aria-labelledby={`basics-${card?.id ?? "new"}`}>
        <h4 id={`basics-${card?.id ?? "new"}`} className="text-base font-semibold">
          The basics
        </h4>
        <div className={grid}>
          <SelectField label="Card" name="cardProductId" defaultValue={card?.cardProductId != null ? String(card.cardProductId) : ""} options={productOptions} hint="Pick your card so we can show its rewards" />
          <TextField label="Nickname" name="nickname" defaultValue={nickname} hint="Optional" />
          <TextField label="Last 4 digits" name="last4" required pattern="\d{4}" maxLength={4} inputMode="numeric" defaultValue={card?.last4} />
          <MoneyField label="Current balance" name="balance" required defaultValue={dollars(card?.account.balanceCents)} hint="What you owe right now" />
          <MoneyField label="Credit limit" name="limit" defaultValue={dollars(card?.creditLimitCents)} />
          <PctField label="Interest rate (APR)" name="apr" defaultValue={pctVal(card?.apr)} hint="On your statement under 'Interest charges'" />
          <TextField
            label="Payment due day"
            name="dueDay"
            type="number"
            min={1}
            max={31}
            defaultValue={card?.dueDay ?? ""}
            hint="Day of the month, 1–31. Find it on your statement — your plan needs it."
            {...focus("dueDay")}
          />
        </div>
      </section>
      <Disclosure summary="Your statement and how you pay" open={hasStatement}>
        <div className="grid gap-4">
          <div className={grid}>
            <MoneyField label="Statement balance" name="statementBalance" defaultValue={dollars(card?.statementBalanceCents)} hint="The total on your last statement — what to pay to avoid interest" />
            <TextField label="Day your statement closes" name="statementDay" type="number" min={1} max={31} defaultValue={card?.statementDay ?? ""} hint="1–31, printed on your statement" />
            <MoneyField label="Fees on last statement" name="statementFees" defaultValue={dollars(card?.statementFeesCents)} hint="Late or yearly fee on your last statement, if any" />
            <PayFields card={card} />
          </div>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" name="autopay" defaultChecked={card?.autopay} className="h-4 w-4" />
            Autopay is turned on for this card
          </label>
        </div>
      </Disclosure>
      <Disclosure summary="Card details: open date and yearly fee" open={hasDetails}>
        <div className={grid}>
          <DateField label="Card opened on" name="openedOn" defaultValue={card?.openedOn} fromYear={year() - 50} toYear={year()} hint="In your card account's details. Older cards help your credit score." />
          <SelectField
            label="Month the yearly fee is charged"
            name="annualFeeMonth"
            defaultValue={card?.annualFeeMonth != null ? String(card.annualFeeMonth) : ""}
            options={[["", "The month I opened the card"], ...MONTH_OPTIONS]}
            hint="We remind you before it's charged"
          />
          <MoneyField
            label="Yearly fee"
            name="annualFee"
            defaultValue={dollars(card?.annualFeeCents)}
            hint={
              card?.product
                ? `Leave empty to use ${card.product.annualFeeCents ? `${formatMoney(card.product.annualFeeCents)}, the fee in the card's terms` : "the card's terms (no fee)"}`
                : "Leave empty if there's no yearly fee"
            }
          />
        </div>
      </Disclosure>
      {editing ? (
        <p className={hint}>
          Special rates (0% offers, balance transfers, store financing) are on the{" "}
          <Link href="/cards" className="font-medium text-blue-700 underline dark:text-blue-400">
            Cards page
          </Link>
          .
        </p>
      ) : (
        <Disclosure summary="Special rate: is part of this balance on a 0% or special offer?">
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
            <DateField label="Ends on" name="promoEndsOn" fromYear={year() - 1} toYear={year() + 6} />
            <PctField label="Special interest rate" name="promoApr" defaultValue="0" />
            <MoneyField label="Amount at the special rate" name="promoBalance" hint="Leave empty if it covers the whole card" />
            <MoneyField label="Transfer fee" name="promoFee" hint="Balance transfer only" />
          </div>
          <fieldset className="mt-3 grid gap-3 rounded-lg border border-slate-200 p-3 sm:grid-cols-3 dark:border-slate-800">
            <legend className="px-1 text-sm text-slate-600 dark:text-slate-400">Store financing only</legend>
            <MoneyField label="Original purchase amount" name="promoOriginal" hint="Interest is charged back on this amount if not paid off in time" />
            <DateField label="Purchase date" name="promoPurchasedOn" fromYear={year() - 6} toYear={year()} />
            <PctField label="Interest rate charged if not paid in time" name="promoRetroApr" hint="Leave empty to use the card's regular rate" />
          </fieldset>
        </Disclosure>
      )}
      <FormActions editing={editing} addLabel="Add card" step="cards" />
    </ActionForm>
  );
}

/** A card's facts for its panel. */
const factsOf = (c: Overview["cards"][number]) => cardFactsFrom(c, c.product, c.account.balanceCents, c.promotions);

export function CardsStep({ o, edit, field, add, progress }: StepProps & { field?: string }) {
  const editId = numId(edit);
  const editing = o.cards.find((c) => c.id === editId);
  const now = today();
  const cards = [...o.cards].sort((a, b) => dueSortKey(factsOf(a), now).localeCompare(dueSortKey(factsOf(b), now)) || a.account.name.localeCompare(b.account.name));
  const owed = cards.reduce((sum, c) => sum + Math.max(0, c.account.balanceCents), 0);
  // Cards whose limit isn't added yet are left out of both totals, so the share used stays right.
  const withLimit = cards.filter((c) => c.creditLimitCents != null);
  const owedWithLimit = withLimit.reduce((sum, c) => sum + Math.max(0, c.account.balanceCents), 0);
  const limit = withLimit.reduce((sum, c) => sum + (c.creditLimitCents ?? 0), 0);
  const soonest = cards.map((c) => ({ c, pay: nextPayment(factsOf(c), now) })).find((x) => x.pay && "dueDate" in x.pay);
  return (
    <div className="grid gap-6">
      {!editing &&
        (add ?? (
          <Card>
            <Disclosure summary={<span className="text-base font-semibold">＋ Add a card</span>} open={cards.length === 0}>
              <p className={`mb-4 ${hint}`}>Grab your latest statement: it lists the balance, limit, interest rate (APR), closing date and due date. Only the last 4 digits are stored, never the full card number.</p>
              <CardForm o={o} />
            </Disclosure>
          </Card>
        ))}
      {cards.length > 0 && (
        <p className="flex flex-wrap gap-x-5 gap-y-1 text-base">
          <span>
            Total owed <strong className="tabular-nums">{formatMoney(owed)}</strong>
            {limit > 0 && (
              <>
                {" "}
                · {Math.round((owedWithLimit / limit) * 100)}% of <span className="tabular-nums">{formatMoney(limit)}</span> in limits used
                {withLimit.length < cards.length ? " (cards with a limit added)" : ""}
              </>
            )}
          </span>
          {soonest?.pay && "dueDate" in soonest.pay && (
            <span>
              Next payment: {soonest.c.account.name} ••{soonest.c.last4}
              {soonest.pay.amountCents != null ? `, ${formatMoney(soonest.pay.amountCents)}` : ""} by {formatDate(soonest.pay.dueDate)}
            </span>
          )}
        </p>
      )}
      {cards.length === 0 ? (
        <Empty>No cards yet. Add your first one above.</Empty>
      ) : (
        <div className="grid gap-4 md:grid-cols-2">
          {cards.map((c) => {
            const name = `${c.account.name} ••${c.last4}`;
            if (editing?.id === c.id) {
              return (
                <div key={c.id} id={anchorId(c.id)} className="scroll-mt-4 rounded-xl border border-blue-200 bg-blue-50/60 p-5 md:col-span-2 dark:border-blue-900 dark:bg-blue-950/30">
                  <EditingTitle>{name}</EditingTitle>
                  <CardForm card={c} o={o} focusField={field} />
                  <div className="mt-6 flex flex-wrap items-center justify-between gap-3 border-t border-blue-200 pt-4 dark:border-blue-900">
                    <p className={hint}>Closed this card? Deleting it removes its balance history and special rates too. You can undo it.</p>
                    <DeleteButton kind="account" id={c.accountId} label={`card ${name}`} />
                  </div>
                </div>
              );
            }
            return (
              <CardPanel
                key={c.id}
                id={anchorId(c.id)}
                name={name}
                issuer={c.product?.issuer ?? c.account.institution}
                network={c.product?.network}
                facts={{ ...factsOf(c), limitSkipped: progress?.skippedFields.some((f) => f.kind === "card" && f.id === c.id && f.field === "limit") }}
                today={now}
                actions={<EditLink step="cards" editKey={c.id} name={name} />}
                fixHref={(f) => `${stepHref("cards", c.id)}&field=${f}#${anchorId(c.id)}`}
              />
            );
          })}
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- loans

function LoanForm({ loan }: { loan?: Overview["loans"][number] }) {
  const editing = !!loan;
  return (
    <ActionForm action={addLoanAction} resetOnSuccess={!editing} doneHref={editing ? stepHref("loans") : undefined} className="grid gap-4">
      {loan && <input type="hidden" name="id" value={loan.id} />}
      <LoanFields
        defaults={
          loan && {
            name: loan.account.name,
            institution: loan.account.institution,
            loanType: loan.loanType,
            balance: dollars(loan.account.balanceCents),
            rate: pctVal(loan.rate),
            payment: dollars(loan.monthlyPaymentCents),
            extra: dollars(loan.extraPaymentCents),
            dueDay: loan.dueDay,
            termMonths: loan.termMonths,
            rateType: loan.rateType,
            studentLoanKind: loan.studentLoanKind,
            federalLoanType: loan.federalLoanType,
            repaymentPlan: loan.repaymentPlan,
            pursuingPslf: loan.pursuingPslf,
          }
        }
      />
      <FormActions editing={editing} addLabel="Add loan" step="loans" />
    </ActionForm>
  );
}

export function LoansStep({ o, edit, add, progress }: StepProps) {
  const editId = numId(edit);
  const editing = o.loans.find((l) => l.id === editId);
  return (
    <div className="grid gap-6">
      {!editing && add}
      {(o.loans.length > 0 || !add) && (
        <Card title="Your loans">
          <List
            empty="Use your loan company's website or statement. Add each loan separately — one company often holds several loans at different rates."
            items={o.loans.map((l) => ({
              key: l.id,
                chips: <RecordChips progress={progress} kind="loan" id={l.id} />,
              main: l.account.name,
              sub: `${LOAN_TYPE_LABEL[l.loanType] ?? "Loan"}${l.federalLoanType ? ` (${FEDERAL_LABEL[l.federalLoanType] ?? "federal"})` : l.studentLoanKind === "private" ? " (private)" : ""}${l.account.institution ? ` · ${l.account.institution}` : ""} · ${formatMoney(l.account.balanceCents)} at ${pctOr(l.rate)} · ${l.monthlyPaymentCents == null ? "no payment yet" : `${formatMoney(l.monthlyPaymentCents)}/mo`}`,
              actions:
                editing?.id === l.id ? undefined : (
                  <>
                    <EditLink step="loans" editKey={l.id} name={l.account.name} />
                    <DeleteButton kind="account" id={l.accountId} label={`loan ${l.account.name}`} />
                  </>
                ),
              editing:
                editing?.id === l.id ? (
                  <>
                    <EditingTitle>{l.account.name}</EditingTitle>
                    <LoanForm loan={l} />
                  </>
                ) : undefined,
            }))}
          />
        </Card>
      )}
      {!editing &&
        !add && (
          <Card title="Add loan">
            <p className={`mb-4 ${hint}`}>One company often holds several loans with different rates. Add each loan separately so payoff dates are accurate.</p>
            <LoanForm />
          </Card>
        )}
    </div>
  );
}

// ---------------------------------------------------------------- retirement

type RetirementKind = "401k" | "roth_ira";

function RetirementForm({ kind, r }: { kind: RetirementKind; r?: Overview["retirement"][number] }) {
  const editing = !!r;
  const is401k = kind === "401k";
  const hasMore = Boolean(
    r && (r.account.institution || (is401k ? r.rothPct || r.vestingSchedule || r.vestedPct != null || r.employerBalanceCents != null : r.goalCents || r.goalDate) || r.expectedReturn !== 0.07),
  );
  return (
    <ActionForm action={addRetirementAction} resetOnSuccess={!editing} doneHref={editing ? stepHref("retirement") : undefined} className="grid gap-4">
      {r && <input type="hidden" name="id" value={r.accountId} />}
      <input type="hidden" name="kind" value={kind} />
      <div className={grid}>
        <TextField label="Name" name="name" required defaultValue={r?.account.name ?? (is401k ? "401(k)" : "Roth IRA")} />
        <MoneyField label="Current balance" name="balance" required defaultValue={dollars(r?.account.balanceCents)} hint="From your 401(k) or IRA website" />
        {is401k ? (
          <>
            <PctField label="% of pay you put in (before tax)" name="traditionalPct" defaultValue={pctVal(r?.traditionalPct)} hint="Percent of your pay before taxes" />
            <PctField label="Employer match" name="matchRate" defaultValue={pctVal(r?.matchRate)} hint="How much your employer adds per $1 you put in — e.g. 100 for dollar-for-dollar, 50 for 50¢" />
            <PctField label="Match up to" name="matchUpToPct" defaultValue={pctVal(r?.matchUpToPct)} hint="…on up to this % of your pay, e.g. 4" />
          </>
        ) : (
          <>
            {!editing && <MoneyField label="Put in so far this year" name="contributedThisYear" hint="Saved for this tax year; add later ones on the Retirement page" />}
            <MoneyField label="Amount you plan to put in per year" name="annualContribution" defaultValue={dollars(r?.annualContributionCents)} />
          </>
        )}
      </div>
      <Disclosure summary="More options" open={hasMore}>
        <div className={grid}>
          <TextField label="Bank or company" name="institution" placeholder={is401k ? "e.g. Vanguard" : "e.g. Fidelity"} defaultValue={r?.account.institution ?? ""} />
          {is401k ? (
            <PctField label="% of pay you put in (Roth)" name="rothPct" defaultValue={pctVal(r?.rothPct)} hint="Percent of your pay before taxes" />
          ) : (
            <>
              <MoneyField label="Goal amount" name="goal" defaultValue={dollars(r?.goalCents)} />
              <DateField label="Goal date" name="goalDate" defaultValue={r?.goalDate} fromYear={year() - 1} toYear={year() + 50} />
            </>
          )}
          <PctField label="Expected growth per year" name="expectedReturn" defaultValue={r ? pctVal(r.expectedReturn) : "7"} hint="7% is a common long-run assumption" />
        </div>
        {is401k && (
          <fieldset className="mt-4 grid gap-3 rounded-lg border border-slate-200 p-3 sm:grid-cols-2 lg:grid-cols-3 dark:border-slate-800">
            <legend className="px-1 text-sm text-slate-600 dark:text-slate-400">When your employer&apos;s money becomes yours (vesting)</legend>
            <SelectField
              label="Vesting schedule"
              name="vestingSchedule"
              defaultValue={r?.vestingSchedule ?? ""}
              options={[
                ["", "Not sure"],
                ["immediate", "It's mine right away"],
                ["cliff", "All of it after a number of years"],
                ["graded", "A bit more each year"],
              ]}
              hint="In your plan's summary, under 'Vesting'"
            />
            <TextField label="Years until it's all yours" name="vestingYears" type="number" min={1} max={10} defaultValue={r?.vestingYears ?? ""} hint="e.g. 3 for a 3-year cliff, 5 for 20% a year" />
            <DateField label="Counting from" name="vestingStartDate" defaultValue={r?.vestingStartDate} fromYear={year() - 45} toYear={year()} hint="Usually your hire date" />
            <MoneyField label="Employer money in the account" name="employerBalance" defaultValue={dollars(r?.employerBalanceCents)} hint="On your 401(k) website, often under 'Sources'" />
            <PctField label="Share that's yours now" name="vestedPct" defaultValue={pctVal(r?.vestedPct)} hint="Only if your plan works differently: the vested % from your 401(k) website" />
          </fieldset>
        )}
      </Disclosure>
      <FormActions editing={editing} addLabel={is401k ? "Add 401(k)" : "Add Roth IRA"} step="retirement" />
    </ActionForm>
  );
}

export function RetirementStep({ o, edit, add, progress }: StepProps) {
  const editId = numId(edit);
  const editing = o.retirement.find((r) => r.accountId === editId);
  return (
    <div className="grid gap-6">
      {!editing && add}
      {(o.retirement.length > 0 || !add) && (
        <Card title="Retirement accounts">
          <List
            empty="If your job offers a 401(k), or you have an IRA, add it here. No retirement account yet? That's OK — skip this step."
            items={o.retirement.map((r) => ({
              key: r.accountId,
                chips: <RecordChips progress={progress} kind="retirement" id={r.accountId} />,
              main: r.account.name,
              sub: [
                r.account.type === "401k" ? "401(k)" : "Roth IRA",
                r.account.institution,
                formatMoney(r.account.balanceCents),
                r.traditionalPct != null ? `${formatPct(r.traditionalPct)} before tax` : null,
                r.rothPct != null ? `${formatPct(r.rothPct)} Roth` : null,
                r.goalCents ? `goal ${formatMoney(r.goalCents)}${r.goalDate ? ` by ${formatDate(r.goalDate)}` : ""}` : null,
                r.vestingSchedule === "immediate"
                  ? "employer money is yours right away"
                  : r.vestingSchedule && r.vestingYears
                    ? `${r.vestingSchedule === "cliff" ? `${r.vestingYears}-year cliff` : `vests over ${r.vestingYears} years`}`
                    : r.vestedPct != null
                      ? `${formatPct(r.vestedPct)} of employer money is yours`
                      : null,
              ]
                .filter(Boolean)
                .join(" · "),
              actions:
                editing?.accountId === r.accountId ? undefined : (
                  <>
                    <EditLink step="retirement" editKey={r.accountId} name={r.account.name} />
                    <DeleteButton kind="account" id={r.accountId} label={`retirement account ${r.account.name}`} />
                  </>
                ),
              editing:
                editing?.accountId === r.accountId ? (
                  <>
                    <EditingTitle>{r.account.name}</EditingTitle>
                    <RetirementForm kind={r.account.type === "401k" ? "401k" : "roth_ira"} r={r} />
                  </>
                ) : undefined,
            }))}
          />
        </Card>
      )}
      {!editing &&
        !add && (
          <Card title="Add a retirement account">
            <Choice
              legend="What kind of account?"
              options={[
                { value: "401k", label: "401(k)", content: <RetirementForm kind="401k" /> },
                { value: "roth_ira", label: "Roth IRA", content: <RetirementForm kind="roth_ira" /> },
              ]}
            />
          </Card>
        )}
    </div>
  );
}

// ---------------------------------------------------------------- bills & subscriptions

function RecurringForm({ item, o }: { item?: Overview["recurring"][number]; o: Overview }) {
  const editing = !!item;
  const categoryOptions = Object.entries(CATEGORIES) as [string, string][];
  return (
    <ActionForm action={addRecurringAction} resetOnSuccess={!editing} doneHref={editing ? stepHref("recurring") : undefined} className="grid gap-4">
      {item && <input type="hidden" name="id" value={item.id} />}
      <div className={grid}>
        <TextField label="Name" name="name" required placeholder="Netflix, Rent, Phone…" defaultValue={item?.name} />
        <SelectField label="Type" name="kind" defaultValue={item?.kind ?? "subscription"} options={[["subscription", "Subscription"], ["bill", "Bill"]]} />
        <MoneyField label="Amount" name="amount" defaultValue={dollars(item?.amountCents)} />
        <SelectField label="How often" name="frequency" defaultValue={item?.frequency ?? "monthly"} options={[...FREQUENCY_OPTIONS]} />
        <DateField
          label="Next charge date"
          name="nextChargeOn"
          defaultValue={item?.nextChargeOn}
          hint="Leave blank for gas or everyday spending on a card — we use the card's due date"
          fromYear={year() - 1}
          toYear={year() + 2}
        />
        <SelectField
          label="Paid with"
          name="paidWithAccountId"
          defaultValue={item?.paidWithAccountId != null ? String(item.paidWithAccountId) : ""}
          options={accountOptions(o)}
          hint="The card or account it's paid from"
        />
      </div>
      <Disclosure summary="More options" open={Boolean(item && (item.currency !== "USD" || item.category !== "streaming"))}>
        <div className={grid}>
          <SelectField label="Currency" name="currency" defaultValue={item?.currency ?? "USD"} options={[["USD", "USD"], ["CAD", "CAD"], ["GBP", "GBP"], ["EUR", "EUR"]]} />
          <SelectField label="Category" name="category" defaultValue={item?.category ?? "streaming"} options={categoryOptions} />
        </div>
      </Disclosure>
      <FormActions editing={editing} addLabel="Add" step="recurring" />
    </ActionForm>
  );
}

export function RecurringStep({ o, edit, add, progress, skippedBills }: StepProps & { skippedBills?: string[] }) {
  const editId = numId(edit);
  const editing = o.recurring.find((r) => r.id === editId);
  return (
    <div className="grid gap-6">
      {!editing && <BillsChecklist o={o} skipped={skippedBills} />}
      {!editing && add}
      {(o.recurring.length > 0 || !add) && (
        <Card title="Bills & subscriptions">
          <List
            empty="Anything that charges you on a schedule: rent, phone, streaming, insurance."
            items={o.recurring.map((r) => ({
              key: r.id,
                chips: <RecordChips progress={progress} kind="recurring" id={r.id} />,
              main: r.name,
              sub: `${KIND_LABEL[r.kind] ?? "Bill"} · ${moneyOr(r.amountCents, "no amount yet,", r.currency)} ${FREQ_LABEL[r.frequency]?.toLowerCase()}${nextLabel(r, o)}${
                r.paidWithAccountId ? ` · paid with ${o.accounts.find((a) => a.id === r.paidWithAccountId)?.name ?? "?"}` : ""
              }`,
              actions:
                editing?.id === r.id ? undefined : (
                  <>
                    <EditLink step="recurring" editKey={r.id} name={r.name} />
                    <DeleteButton kind="recurring" id={r.id} label={`${KIND_LABEL[r.kind]?.toLowerCase() ?? "bill"} ${r.name}`} />
                  </>
                ),
              editing:
                editing?.id === r.id ? (
                  <>
                    <EditingTitle>{r.name}</EditingTitle>
                    <RecurringForm item={r} o={o} />
                  </>
                ) : undefined,
            }))}
          />
        </Card>
      )}
      {!editing &&
        !add && (
          <Card title="Add a bill or subscription">
            <RecurringForm o={o} />
          </Card>
        )}
    </div>
  );
}

/**
 * Common bills people forget. Each one: type the amount and Add, "Add later" (added without an amount,
 * listed under Still to add), or "Doesn't apply" (not suggested again; Undo below).
 */
function BillsChecklist({ o, skipped = [] }: { o: Overview; skipped?: string[] }) {
  const missing = missingCommonBills(o.recurring);
  const shown = missing.filter((b) => !skipped.includes(b.key));
  const hidden = missing.filter((b) => skipped.includes(b.key));
  if (missing.length === 0) return null;
  return (
    <Card title="Did you forget any of these?">
      {shown.length > 0 && (
        <>
          <p className={`mb-3 ${hint}`}>Common bills you haven&apos;t added yet. Health insurance only if it isn&apos;t already taken out of your pay.</p>
          <ul className="divide-y divide-slate-200 dark:divide-slate-800">
            {shown.map((b) => (
              <li key={b.key} className="flex flex-wrap items-center gap-x-2 gap-y-2 py-2.5 text-sm">
                {/* `contents`: the form's pieces wrap in the row with "Doesn't apply", so a phone shows two lines, not four. */}
                <ActionForm action={addRecurringAction} resetOnSuccess className="contents">
                  <input type="hidden" name="name" value={b.name} />
                  <input type="hidden" name="kind" value={b.kind} />
                  <input type="hidden" name="category" value={b.category} />
                  <input type="hidden" name="frequency" value={b.frequency} />
                  <span className="min-w-0 basis-full truncate text-base sm:flex-1 sm:basis-40" title={b.name}>
                    {b.name}
                  </span>
                  <span className="relative">
                    <span className="pointer-events-none absolute left-2 top-2 text-slate-500 dark:text-slate-400">$</span>
                    <Input name="amount" inputMode="decimal" placeholder="0.00" required aria-label={`${b.name} amount`} className="w-24 pl-5" />
                  </span>
                  <Button variant="secondary" aria-label={`Add ${b.name}`}>
                    Add
                  </Button>
                  <Button variant="ghost" size="sm" name="__later" value="1" formNoValidate aria-label={`${b.name}: add later`}>
                    Add later
                  </Button>
                </ActionForm>
                <form action={skipCommonBillAction}>
                  <input type="hidden" name="key" value={b.key} />
                  <input type="hidden" name="skip" value="1" />
                  <Button variant="ghost" size="sm" aria-label={`${b.name} doesn't apply`}>
                    Doesn&apos;t apply
                  </Button>
                </form>
              </li>
            ))}
          </ul>
        </>
      )}
      {shown.length === 0 && <p className={hint}>You&apos;ve gone through all the common bills.</p>}
      {hidden.length > 0 && (
        <div className="mt-3 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-slate-600 dark:text-slate-400">
          <span>Doesn&apos;t apply:</span>
          {hidden.map((b) => (
            <form key={b.key} action={skipCommonBillAction} className="inline-flex items-center gap-1 rounded-full border border-slate-300 py-0.5 pl-2.5 pr-1 dark:border-slate-700">
              <input type="hidden" name="key" value={b.key} />
              <input type="hidden" name="skip" value="0" />
              {b.name}
              <button className="rounded-full px-1.5 font-medium underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-blue-600" aria-label={`Undo: ${b.name} doesn't apply`}>
                Undo
              </button>
            </form>
          ))}
        </div>
      )}
    </Card>
  );
}

// ---------------------------------------------------------------- goals

function GoalForm({ goal, o }: { goal?: Overview["goals"][number]; o: Overview }) {
  const editing = !!goal;
  return (
    <ActionForm action={addGoalAction} resetOnSuccess={!editing} doneHref={editing ? stepHref("goals") : undefined} className="grid gap-4">
      {goal && <input type="hidden" name="id" value={goal.id} />}
      <div className={grid}>
        <TextField
          label="Goal"
          name="name"
          required
          placeholder="e.g. Vacation"
          defaultValue={goal?.name}
          hint="Your emergency fund is already part of your plan (see its settings), so it doesn't need a goal."
        />
        <MoneyField label="Target" name="target" defaultValue={dollars(goal?.targetCents)} />
        <DateField label="Target date" name="targetDate" defaultValue={goal?.targetDate} fromYear={year() - 1} toYear={year() + 40} />
      </div>
      <Disclosure summary="More options" open={Boolean(goal?.linkedAccountId || goal?.monthlyContributionCents)}>
        <div className={grid}>
          <SelectField
            label="Saved in account"
            name="linkedAccountId"
            defaultValue={goal?.linkedAccountId != null ? String(goal.linkedAccountId) : ""}
            options={accountOptions(o, ["checking", "savings", "hysa", "brokerage"])}
          />
          <MoneyField label="Monthly contribution" name="monthly" defaultValue={dollars(goal?.monthlyContributionCents)} />
        </div>
      </Disclosure>
      <FormActions editing={editing} addLabel="Add goal" step="goals" />
    </ActionForm>
  );
}

export function GoalsStep({ o, edit, add, progress }: StepProps) {
  const editId = numId(edit);
  const editingGoal = o.goals.find((g) => g.id === editId);
  return (
    <div className="grid gap-6">
      {!editingGoal && add}
      {(o.goals.length > 0 || !add) && (
        <Card title="Savings goals">
          <List
            empty="A savings goal gives your money a purpose, like a trip or a new car. Add one below."
            items={o.goals.map((g) => ({
              key: g.id,
                chips: <RecordChips progress={progress} kind="goal" id={g.id} />,
              main: g.name,
              sub: `${moneyOr(g.targetCents, "No target yet")}${g.targetDate ? ` by ${formatDate(g.targetDate)}` : ""}`,
              actions:
                editingGoal?.id === g.id ? undefined : (
                  <>
                    <EditLink step="goals" editKey={g.id} name={g.name} />
                    <DeleteButton kind="goal" id={g.id} label={`goal ${g.name}`} />
                  </>
                ),
              editing:
                editingGoal?.id === g.id ? (
                  <>
                    <EditingTitle>{g.name}</EditingTitle>
                    <GoalForm goal={g} o={o} />
                  </>
                ) : undefined,
            }))}
          />
          {!editingGoal && !add && (
            <div className="mt-4">
              <GoalForm o={o} />
            </div>
          )}
        </Card>
      )}
    </div>
  );
}
