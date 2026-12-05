import Link from "next/link";
import { ButtonLink, Card } from "@/components/ui";
import { nextChargeDate } from "@/core/bills";
import { formatDate, today } from "@/core/dates";
import { formatMoney, formatPct } from "@/core/money";
import { requireProfile } from "@/server/profile-context";
import { loadHousing } from "@/services/housing";
import type { Overview } from "@/services/overview";
import type { SetupProgress } from "@/services/setup-progress";
import { SETUP_STEPS, type DataStepId } from "@/services/setup-progress";
import { ACCOUNT_TYPE_LABEL, EditLink, FREQ_LABEL, KIND_LABEL, LOAN_TYPE_LABEL, stepHref } from "./shared";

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
  href: string;
}

const link = "font-medium text-blue-700 underline dark:text-blue-400";

/** Everything entered, grouped by step, with Edit links and a list of what's missing for an accurate plan. */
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
      text: `${c.account.name} ••${c.last4} · ${formatMoney(c.account.balanceCents)} owed · ${formatPct(c.apr)}${c.dueDay ? ` · due day ${c.dueDay}` : ""}`,
      edit: { step: "cards" as const, key: c.id, name: `${c.account.name} ••${c.last4}` },
    })),
    loans: o.loans.map((l) => ({
      key: `l${l.id}`,
      text: `${l.account.name} · ${LOAN_TYPE_LABEL[l.loanType] ?? "Loan"} · ${formatMoney(l.account.balanceCents)} owed · ${formatPct(l.rate)} · ${formatMoney(l.monthlyPaymentCents)}/mo`,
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
        text: `${r.name} · ${KIND_LABEL[r.kind] ?? "Bill"} · ${formatMoney(r.amountCents, r.currency)} ${FREQ_LABEL[r.frequency]?.toLowerCase()}${next ? ` · next ${formatDate(next)}` : " · no date"}`,
        edit: { step: "recurring" as const, key: r.id, name: r.name },
      };
    }),
    goals: o.goals.map((g) => ({
      key: `g${g.id}`,
      text: `${g.name} · ${formatMoney(g.targetCents)}${g.targetDate ? ` by ${formatDate(g.targetDate)}` : ""}${g.monthlyContributionCents ? ` · ${formatMoney(g.monthlyContributionCents)}/mo` : ""}`,
      edit: { step: "goals" as const, key: g.id, name: g.name },
    })),
  };

  // What's missing, in plain words. Each links to where it's fixed.
  const gaps: Gap[] = [];
  if (!o.accounts.some((a) => a.type === "checking")) {
    gaps.push({ key: "checking", text: "No checking account yet. The plan needs one to know where your paycheck lands and what to keep for bills.", href: stepHref("accounts") });
  }
  if (o.income.length === 0 && !skipped.has("income")) {
    gaps.push({ key: "income", text: "No income yet. Your plan starts from your take-home pay.", href: stepHref("income") });
  }
  for (const i of o.income) {
    if (!i.nextPayday) gaps.push({ key: `payday${i.id}`, text: `${i.name} has no next payday. The plan lines up with your paydays.`, href: stepHref("income", i.id) });
  }
  if (!h && !skipped.has("housing")) {
    gaps.push({ key: "housing", text: "No rent or mortgage yet. It's usually your biggest bill.", href: stepHref("housing") });
  }
  for (const c of o.cards) {
    if (!c.dueDay) gaps.push({ key: `due${c.id}`, text: `${c.account.name} ••${c.last4} has no payment due day, so the plan can't say when to pay it.`, href: stepHref("cards", c.id) });
  }
  for (const r of o.recurring) {
    const paidWith = o.accounts.find((a) => a.id === r.paidWithAccountId);
    const dueDay = o.cards.find((c) => c.accountId === r.paidWithAccountId)?.dueDay;
    // A card with no due day is flagged above; don't flag every bill on it too.
    if (!nextChargeDate(r, dueDay, now) && !(paidWith?.type === "credit_card" && !dueDay)) {
      gaps.push({
        key: `bill${r.id}`,
        text: `${r.name} has no next charge date${paidWith ? ` (paid from ${paidWith.name})` : ""}, so the plan can't tell when to set money aside.`,
        href: stepHref("recurring", r.id),
      });
    }
  }

  return (
    <div className="grid gap-6">
      <Card title="What would make your plan more accurate">
        {gaps.length === 0 ? (
          <p className="text-base text-slate-700 dark:text-slate-300">Nothing is missing. You&apos;re ready to see your dashboard.</p>
        ) : (
          <ul className="grid gap-2">
            {gaps.map((g) => (
              <li key={g.key} className="flex flex-wrap items-baseline gap-x-2 text-base text-slate-800 dark:text-slate-200">
                <span aria-hidden className="text-amber-600 dark:text-amber-400">
                  !
                </span>
                <span className="min-w-0 flex-1 basis-60">{g.text}</span>
                <Link href={g.href} className={link}>
                  Fix this
                </Link>
              </li>
            ))}
          </ul>
        )}
      </Card>

      {SETUP_STEPS.filter((s): s is Extract<typeof s, { id: DataStepId }> => s.id !== "review").map((s) => {
        const items = groups[s.id];
        const isSkipped = skipped.has(s.id);
        return (
          <Card
            key={s.id}
            title={s.title}
            actions={
              <ButtonLink variant="secondary" size="sm" href={stepHref(s.id)} aria-label={`Edit ${s.title}`}>
                {items.length === 0 && !isSkipped ? "Add" : "Edit"}
              </ButtonLink>
            }
          >
            {items.length > 0 ? (
              <ul className="divide-y divide-slate-200 dark:divide-slate-800">
                {items.map((i) => (
                  <li key={i.key} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2">
                    <span className="min-w-0 flex-1 basis-60 text-base">{i.text}</span>
                    {i.edit ? (
                      <EditLink step={i.edit.step} editKey={i.edit.key} name={i.edit.name} />
                    ) : (
                      <ButtonLink variant="secondary" size="sm" href={i.href ?? stepHref(s.id)} aria-label={`Edit ${s.title}`}>
                        Edit
                      </ButtonLink>
                    )}
                  </li>
                ))}
              </ul>
            ) : isSkipped ? (
              <p className="text-base text-slate-600 dark:text-slate-400">Doesn&apos;t apply</p>
            ) : (
              <p className="text-base text-slate-600 dark:text-slate-400">Nothing added yet.</p>
            )}
          </Card>
        );
      })}

      <div className="flex flex-col-reverse gap-3 border-t border-slate-200 pt-4 sm:flex-row sm:items-center sm:justify-between dark:border-slate-800">
        <ButtonLink variant="secondary" href={stepHref("goals")}>
          ← Back
        </ButtonLink>
        <ButtonLink size="lg" href="/" className="w-full sm:w-auto">
          See my dashboard →
        </ButtonLink>
      </div>
    </div>
  );
}
