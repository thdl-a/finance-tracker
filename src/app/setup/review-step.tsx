import Link from "next/link";
import { setFieldSkippedAction } from "@/app/actions/setup";
import { Button, ButtonLink, Card, Disclosure } from "@/components/ui";
import { nextChargeDate } from "@/core/bills";
import { officialNameUnder } from "@/core/card-names";
import { formatDate, today } from "@/core/dates";
import { formatMoney } from "@/core/money";
import { requireProfile } from "@/server/profile-context";
import { loadHousing } from "@/services/housing";
import type { Overview } from "@/services/overview";
import type { SetupProgress, StillToAdd } from "@/services/setup-progress";
import { SETUP_STEPS, type DataStepId } from "@/services/setup-progress";
import { ACCOUNT_TYPE_LABEL, FREQ_LABEL, hint, KIND_LABEL, LOAN_TYPE_LABEL, moneyOr, pctOr, stepHref } from "./shared";
import { prevBefore } from "./wizard/flow";

/** Quick setup's steps for later, as Still to add shows them. */
const LATER_TEXT: Partial<Record<DataStepId, string>> = {
  retirement: "Retirement accounts: a 401(k) or IRA, and any employer match",
  goals: "Savings goals: a trip, a car, a down payment",
};

interface ReviewItem {
  key: string;
  text: string;
  /** Present for items that open in an edit form. */
  edit?: { step: DataStepId; key: string | number; name: string };
  /** Items without their own form (housing) just link to the step. */
  href?: string;
}
interface Gap {
  key: string;
  text: string;
  /** Short name for "Add now: …". */
  label: string;
  href: string;
}

const link = "font-medium text-blue-700 underline pointer-coarse:inline-flex pointer-coarse:min-h-11 pointer-coarse:items-center dark:text-blue-400";

/**
 * Review: what's still to add (plan-critical first, each opening its field), a short summary of every
 * step, and a finish panel.
 */
export async function ReviewStep({ o, progress }: { o: Overview; progress: SetupProgress }) {
  const { db } = await requireProfile();
  const h = await loadHousing(db);
  const now = today();
  const skipped = new Set<string>(progress.skipped);

  const groups: Record<DataStepId, ReviewItem[]> = {
    accounts: [
      ...o.bankAccounts.map((a) => ({
        key: `a${a.id}`,
        text: [
          `${a.name} · ${ACCOUNT_TYPE_LABEL[a.type] ?? "Account"} · ${formatMoney(a.balanceCents)}`,
          a.minBalanceCents ? `keep at least ${formatMoney(a.minBalanceCents)}` : null,
        ]
          .filter(Boolean)
          .join(" · "),
        edit: { step: "accounts" as const, key: a.id, name: a.name },
      })),
    ],
    income: o.income.map((i) => ({
      key: `i${i.id}`,
      text: `${i.name} · take-home ${i.netPerPaycheckCents != null ? formatMoney(i.netPerPaycheckCents) : "—"} ${FREQ_LABEL[i.payFrequency]?.toLowerCase()}${i.nextPayday ? ` · next payday ${formatDate(i.nextPayday)}` : ""}`,
      edit: { step: "income" as const, key: i.id, name: i.name },
    })),
    housing: h
      ? [
          {
            key: "h",
            text: `${h.row.mode === "rent" ? "Renting" : "Own"} · ${formatMoney(h.monthlyCostCents)}/mo`,
            href: stepHref("housing"),
          },
        ]
      : [],
    cards: o.cards.map((c) => ({
      key: `c${c.id}`,
      text: [`${c.account.name} ••${c.last4}`, officialNameUnder(c)].filter(Boolean).join(" · "),
      edit: { step: "cards" as const, key: c.id, name: `${c.account.name} ••${c.last4}` },
    })),
    loans: o.loans.map((l) => ({
      key: `l${l.id}`,
      text: `${l.account.name} · ${LOAN_TYPE_LABEL[l.loanType] ?? "Loan"} · ${formatMoney(l.account.balanceCents)} owed · ${pctOr(l.rate)} · ${l.monthlyPaymentCents == null ? "no payment yet" : `${formatMoney(l.monthlyPaymentCents)}/mo`}`,
      edit: { step: "loans" as const, key: l.id, name: l.account.name },
    })),
    retirement: o.retirement.map((r) => ({
      key: `r${r.accountId}`,
      text: `${r.account.name} · ${r.account.type === "401k" ? "401(k)" : "Roth IRA"} · ${formatMoney(r.account.balanceCents)}`,
      edit: { step: "retirement" as const, key: r.accountId, name: r.account.name },
    })),
    recurring: o.recurring.map((r) => {
      const dueDay = o.cards.find((c) => c.accountId === r.paidWithAccountId)?.dueDay;
      const next = nextChargeDate(r, dueDay, now);
      return {
        key: `b${r.id}`,
        text: `${r.name} · ${KIND_LABEL[r.kind] ?? "Bill"} · ${moneyOr(r.amountCents, "no amount yet,", r.currency)} ${FREQ_LABEL[r.frequency]?.toLowerCase()}${!r.active ? " · paused" : next ? ` · next ${formatDate(next)}` : " · no date"}`,
        edit: { step: "recurring" as const, key: r.id, name: r.name },
      };
    }),
    goals: o.goals.map((g) => ({
      key: `g${g.id}`,
      text: `${g.name} · ${moneyOr(g.targetCents, "no target yet")}${g.targetDate ? ` by ${formatDate(g.targetDate)}` : ""}${g.monthlyContributionCents ? ` · ${formatMoney(g.monthlyContributionCents)}/mo` : ""}`,
      edit: { step: "goals" as const, key: g.id, name: g.name },
    })),
  };

  // Things with no record to attach a field to. Everything else comes from the field registry (progress.stillToAdd).
  const gaps: Gap[] = [];
  if (!o.accounts.some((a) => a.type === "checking")) {
    gaps.push({ key: "checking", label: "a checking account", text: "A checking account: where your paycheck lands and bills come from", href: stepHref("accounts") });
  }
  if (o.income.length === 0 && !skipped.has("income")) {
    gaps.push({ key: "income", label: "your income", text: "Your income: the plan starts from your take-home pay", href: stepHref("income") });
  }
  if (!h && !skipped.has("housing")) {
    gaps.push({ key: "housing", label: "rent or mortgage", text: "Rent or mortgage: usually your biggest bill", href: stepHref("housing") });
  }
  const high = progress.stillToAdd.filter((f) => f.planImpact === "high");
  const low = progress.stillToAdd.filter((f) => f.planImpact !== "high");
  const needed = gaps.length + high.length;

  return (
    <div className="grid gap-6">
      <Card title="Still to add">
        {needed + low.length + progress.later.length === 0 ? (
          <p className="text-base text-slate-700 dark:text-slate-300">Nothing left to add. Your plan has everything it needs.</p>
        ) : (
          <div className="grid gap-4">
            {needed > 0 && (
              <div>
                <h3 className="text-base font-semibold">Needed for an accurate plan ({needed})</h3>
                <p className={hint}>Until you add these, your plan uses safe estimates or leaves them out.</p>
                <ul className="mt-2 divide-y divide-slate-200 dark:divide-slate-800">
                  {gaps.map((g) => (
                    <ToAddRow key={g.key} text={g.text} href={g.href} label={g.label} />
                  ))}
                  {high.map((f) => (
                    <ToAddRow key={`${f.kind}-${f.id}-${f.field}`} text={`${f.name} — ${f.label}`} href={f.href} label={`${f.label} for ${f.name}`} />
                  ))}
                </ul>
              </div>
            )}
            {progress.later.length > 0 && (
              <div>
                <h3 className="text-base font-semibold">For later</h3>
                <p className={hint}>Your plan works without these. Add them when you have a few minutes.</p>
                <ul className="mt-2 divide-y divide-slate-200 dark:divide-slate-800">
                  {progress.later.map((id) => (
                    <ToAddRow key={id} text={LATER_TEXT[id] ?? id} href={stepHref(id)} label={LATER_TEXT[id] ?? id} />
                  ))}
                </ul>
              </div>
            )}
            {low.length > 0 && (
              <Disclosure summary={`${low.length} more detail${low.length === 1 ? "" : "s"} you can add any time`} open={needed === 0}>
                <ul className="grid gap-2">
                  {groupByRecord(low).map((g) => (
                    <li key={g.key} className="text-base">
                      <span className="font-medium">{g.name}:</span>{" "}
                      {g.fields.map((f, n) => (
                        <span key={f.field}>
                          {n > 0 && <span aria-hidden> · </span>}
                          <Link href={f.href} className={link} aria-label={`Add ${f.label} for ${g.name}`}>
                            {f.label}
                          </Link>
                        </span>
                      ))}
                    </li>
                  ))}
                </ul>
              </Disclosure>
            )}
          </div>
        )}
        {progress.skippedFields.length > 0 && (
          <Disclosure summary={`Skipped as doesn't apply (${progress.skippedFields.length})`} className="mt-4">
            <ul className="grid gap-1">
              {progress.skippedFields.map((f) => (
                <li key={`${f.kind}-${f.id}-${f.field}`} className="flex flex-wrap items-center gap-x-3 text-base">
                  <span>
                    {f.name} — {f.label}
                  </span>
                  <form action={setFieldSkippedAction}>
                    <input type="hidden" name="kind" value={f.kind} />
                    <input type="hidden" name="id" value={f.id} />
                    <input type="hidden" name="field" value={f.field} />
                    <input type="hidden" name="skip" value="0" />
                    <Button variant="ghost" size="sm" aria-label={`Undo skip: ${f.label} for ${f.name}`}>
                      Undo
                    </Button>
                  </form>
                </li>
              ))}
            </ul>
          </Disclosure>
        )}
      </Card>

      <Card title="What you entered">
        <ul className="divide-y divide-slate-200 dark:divide-slate-800">
          {SETUP_STEPS.filter((s): s is Extract<typeof s, { id: DataStepId }> => s.id !== "review").map((s) => {
            const items = groups[s.id];
            const isSkipped = skipped.has(s.id);
            const later = progress.laterCount[s.id];
            return (
              <li key={s.id} className="grid gap-2 py-3 sm:grid-cols-[11rem_minmax(0,1fr)_auto] sm:items-start sm:gap-4">
                <h3 id={`review-${s.id}`} className="text-base font-semibold">
                  {s.title}
                </h3>
                <div className="min-w-0">
                  {items.length > 0 ? (
                    <ul className="grid gap-1">
                      {items.map((i) => (
                        <li key={i.key} className="text-base">
                          {i.text}
                          {i.edit && (
                            <>
                              {" "}
                              <Link href={`${stepHref(i.edit.step, i.edit.key)}#item-${i.edit.key}`} className={`${link} text-sm`} aria-label={`Edit ${i.edit.name}`}>
                                Edit
                              </Link>
                            </>
                          )}
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="text-base text-slate-600 dark:text-slate-400">{isSkipped ? "Doesn't apply" : "Nothing added yet"}</p>
                  )}
                  {later > 0 && <p className="mt-1 text-sm text-amber-800 dark:text-amber-300">{later} to add later</p>}
                </div>
                <ButtonLink variant="secondary" size="sm" href={stepHref(s.id)} aria-label={`${items.length === 0 && !isSkipped ? "Add" : "Edit"} ${s.title}`} className="justify-self-start">
                  {items.length === 0 && !isSkipped ? "Add" : "Edit"}
                </ButtonLink>
              </li>
            );
          })}
        </ul>
      </Card>

      <Card>
        <h2 className="text-lg font-semibold">Your plan is ready</h2>
        <p className="mt-1 text-base text-slate-700 dark:text-slate-300">
          {needed > 0
            ? `It uses estimates for ${needed} thing${needed === 1 ? "" : "s"} until you add ${needed === 1 ? "it" : "them"}. You can come back here any time from Setup.`
            : "From now on, just keep your balances up to date on Accounts."}
        </p>
        <div className="mt-4 flex flex-col-reverse gap-3 sm:flex-row sm:items-center sm:justify-between">
          <ButtonLink variant="secondary" href={stepHref(prevBefore("review", progress) ?? "goals")}>
            ← Back
          </ButtonLink>
          <ButtonLink size="lg" href="/" className="w-full sm:w-auto">
            See my dashboard →
          </ButtonLink>
        </div>
      </Card>
    </div>
  );
}

/** One thing still to add, with "Add now". */
function ToAddRow({ text, href, label }: { text: string; href: string; label: string }) {
  return (
    <li className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2">
      <span className="min-w-0 flex-1 basis-60 text-base">{text}</span>
      <ButtonLink variant="secondary" size="sm" href={href} aria-label={`Add now: ${label}`}>
        Add now
      </ButtonLink>
    </li>
  );
}

/** Still-to-add fields grouped by record, in their order. */
function groupByRecord(fields: StillToAdd[]) {
  const groups: { key: string; name: string; fields: StillToAdd[] }[] = [];
  for (const f of fields) {
    const key = `${f.kind}-${f.id}`;
    const g = groups.find((x) => x.key === key);
    if (g) g.fields.push(f);
    else groups.push({ key, name: f.name, fields: [f] });
  }
  return groups;
}
