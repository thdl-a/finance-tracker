import Link from "next/link";
import { Suspense } from "react";
import { requireProfile } from "@/server/profile-context";
import { loadRetirement, type RetirementView } from "@/services/retirement";
import { formatMoney, formatPct } from "@/core/money";
import { Button, Card, Empty, Input, PageHeader, Select } from "@/components/ui";
import { ActionForm } from "@/components/action-form";
import { addIraContributionAction, deleteIraContributionAction, saveRothEligibilityAction } from "@/app/actions/retirement";
import { MoneyField, SelectField } from "@/components/field";
import { ProjectionChart } from "./projection-chart";

export default function RetirementPage() {
  return (
    <Suspense fallback={<p className="text-sm text-slate-500">Loading…</p>}>
      <Retirement />
    </Suspense>
  );
}

function Row({ label, value, tone }: { label: string; value: string; tone?: "bad" | "good" }) {
  return (
    <div className="flex justify-between gap-4 text-sm">
      <dt className="text-slate-500">{label}</dt>
      <dd className={`tabular-nums font-medium ${tone === "bad" ? "text-rose-600" : tone === "good" ? "text-green-600" : ""}`}>{value}</dd>
    </div>
  );
}

function Bar({ value, max, label }: { value: number; max: number; label: string }) {
  const pct = max > 0 ? Math.min(100, Math.round((value / max) * 100)) : 0;
  return (
    <div role="progressbar" aria-label={label} aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100} className="h-2 w-full rounded-full bg-slate-200 dark:bg-slate-700">
      <div className="h-2 rounded-full bg-blue-600" style={{ width: `${pct}%` }} />
    </div>
  );
}

function EligibilityNote({ v, year, m, compact }: { v: RetirementView["eligibility"]; year: number; m: (c: number) => string; compact?: boolean }) {
  const cls = compact ? "text-xs" : "mt-3 text-sm";
  if (!v.rangesEntered) return <p className={`${cls} text-slate-500`}>IRS Roth IRA income phase-out ranges for {year} not entered yet.</p>;
  if (!v.input) return <p className={`${cls} text-slate-500`}>Enter your filing status and income to check whether you can contribute the full amount.</p>;
  const r = v.result;
  if (!r) return <p className={`${cls} text-slate-500`}>Eligibility can&apos;t be computed yet (IRA limit or income range missing).</p>;
  const range = v.range ? `${m(v.range.lowerCents)} to ${m(v.range.upperCents)}` : "";
  if (r.status === "full")
    return <p className={`${cls} text-green-700 dark:text-green-400`}>Eligible for the full {m(r.limitCents)}: your MAGI is below the {range} phase-out range.</p>;
  if (r.status === "partial")
    return (
      <p className={`${cls} text-amber-700 dark:text-amber-400`}>
        Partly eligible: your MAGI is inside the {range} phase-out range, so your {year} limit is reduced from {m(r.fullLimitCents)} to {m(r.limitCents)}. Room left uses the reduced limit.
      </p>
    );
  return (
    <p className={`${cls} text-rose-700 dark:text-rose-400`}>
      Not eligible to contribute directly: your MAGI is above {m(v.range!.upperCents)}. A backdoor Roth (non-deductible traditional IRA contribution, then conversion) is one option. It has tax pitfalls, so talk to a tax pro first.
    </p>
  );
}

async function Retirement() {
  const { db, profile } = await requireProfile();
  const v = await loadRetirement(db, (c) => formatMoney(c), undefined, { birthYear: profile.birthYear });
  const m = (c: number) => formatMoney(c);

  if (v.isEmpty) {
    return (
      <>
        <PageHeader title="Retirement" />
        <Empty>
          No retirement accounts yet. <Link href="/setup?step=retirement" className="font-medium underline">Add a 401(k) or Roth IRA</Link> to see match, limits and projections.
        </Empty>
      </>
    );
  }

  return (
    <>
      <PageHeader title="Retirement" subtitle={`${v.year} contribution limits and projections`} />
      <div className="grid gap-6">
        {v.catchUp.age == null && (
          <p className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-100">
            Add your birth year on <Link href="/profiles" className="font-medium underline">Profiles</Link> so limits include catch-up contributions (age 50+).
          </p>
        )}
        {v.catchUp.age != null && (v.limit401k.catchUpCents > 0 || v.limitIra.catchUpCents > 0) && (
          <p className="text-sm text-slate-600 dark:text-slate-400">
            You turn {v.catchUp.age} in {v.year}, so limits include catch-up contributions
            {v.limit401k.catchUpCents > 0 && <> — 401(k) +{m(v.limit401k.catchUpCents)}{v.catchUp.k401 === "super" ? " (ages 60–63)" : ""}</>}
            {v.limitIra.catchUpCents > 0 && <>, IRA +{m(v.limitIra.catchUpCents)}</>}.
            {v.limit401k.catchUpCents > 0 && (
              <> If your FICA wages last year were above the IRS threshold ($150,000 for 2026 catch-ups, $155,000 for 2027), 401(k) catch-up must go in as Roth.</>
            )}
          </p>
        )}
        {v.limitNotes.length > 0 && (
          <p className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-sm dark:bg-amber-950">
            {v.limitNotes.join(". ")}. Update them in the yearly limits table when the IRS announces new numbers.
          </p>
        )}

        {v.roth.length > 0 && (
          <Card title={`Roth IRA eligibility (${v.year})`}>
            <ActionForm action={saveRothEligibilityAction} className="flex flex-wrap items-end gap-3">
              <input type="hidden" name="year" value={v.year} />
              <SelectField
                label="Filing status"
                name="filingStatus"
                defaultValue={v.eligibility.input?.filingStatus ?? "single"}
                options={[["single", "Single"], ["married_joint", "Married filing jointly"], ["married_separate", "Married filing separately (lived together)"], ["married_separate_apart", "Married filing separately (lived apart all year)"], ["head_of_household", "Head of household"]]}
              />
              <MoneyField label="Estimated MAGI" name="magi" required defaultValue={v.eligibility.input ? (v.eligibility.input.magiCents / 100).toFixed(2) : v.grossAnnualCents > 0 ? (v.grossAnnualCents / 100).toFixed(2) : ""} hint="Modified adjusted gross income for the year" />
              <Button variant="secondary">Save</Button>
            </ActionForm>
            <EligibilityNote v={v.eligibility} year={v.year} m={m} />
          </Card>
        )}

        <div className="grid gap-4 lg:grid-cols-2">
          {v.k401.map(({ account, plan }) => (
            <Card key={account.id} title={/401\(?k\)?/i.test(account.name) ? account.name : `${account.name} (401k)`}>
              <p className="mb-3 text-2xl font-semibold tabular-nums">{m(account.balanceCents)}</p>
              {v.grossAnnualCents === 0 && <p className="mb-3 text-sm text-slate-500">Add your gross salary in setup to see contribution figures.</p>}
              <dl className="grid gap-1.5">
                <Row label={`Your contribution (${formatPct(plan.employeePct)} of gross)`} value={`${m(plan.employeeAnnualCents)}/yr`} />
                <Row label="Employer match" value={`${m(plan.employerMatchCents)}/yr`} />
                <Row label={`${v.year} employee limit`} value={v.limit401k.amountCents == null ? "not set" : m(v.limit401k.amountCents)} />
                <Row
                  label="Room left under limit"
                  value={plan.roomLeftCents == null ? "n/a" : m(plan.roomLeftCents)}
                  tone={plan.overLimit ? "bad" : undefined}
                />
              </dl>
              {v.limit401k.amountCents != null && <div className="mt-3"><Bar value={plan.employeeAnnualCents} max={v.limit401k.amountCents} label="Share of employee limit used" /></div>}
              {plan.overLimit && <p className="mt-2 text-sm text-rose-600">Planned contributions exceed the annual limit.</p>}
              {plan.message ? (
                <p className="mt-3 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-sm dark:bg-amber-950">{plan.message}</p>
              ) : plan.pctForFullMatch > 0 ? (
                <p className="mt-3 text-sm text-green-600">You are getting the full employer match.</p>
              ) : null}
            </Card>
          ))}

          {v.roth.map(({ account, plan, goalCents, goalDate, taxYears, contributions }) => (
            <Card key={account.id} title={/roth/i.test(account.name) ? account.name : `${account.name} (Roth IRA)`}>
              <p className="mb-3 text-2xl font-semibold tabular-nums">{m(account.balanceCents)}</p>
              {taxYears.map((ty) => (
                <div key={ty.taxYear} className="mb-3">
                  <dl className="grid gap-1.5">
                    <Row label={`Contributed for ${ty.taxYear}`} value={m(ty.contributedCents)} />
                    <Row label={`${ty.taxYear} IRA limit`} value={ty.limitCents == null ? "not set" : m(ty.limitCents)} />
                    <Row label={ty.taxYear === v.year ? "Room left this year" : `Room left for ${ty.taxYear}`} value={ty.roomLeftCents == null ? "n/a" : m(ty.roomLeftCents)} />
                  </dl>
                  {ty.taxYear !== v.year && (
                    <p className="mt-1 text-xs font-medium text-amber-700 dark:text-amber-400">
                      You can still contribute for {ty.taxYear} until {ty.deadline} (tax filing deadline).
                    </p>
                  )}
                  {ty.limitCents != null && <div className="mt-2"><Bar value={ty.contributedCents} max={ty.limitCents} label={`Share of ${ty.taxYear} limit used`} /></div>}
                </div>
              ))}
              <details className="mb-1 text-sm">
                <summary className="cursor-pointer text-slate-500">Record a contribution{contributions.length > 0 ? ` (${contributions.length} recorded)` : ""}</summary>
                <ActionForm action={addIraContributionAction} className="mt-2 flex flex-wrap items-center gap-2" resetOnSuccess>
                  <input type="hidden" name="accountId" value={account.id} />
                  <Input name="amount" inputMode="decimal" placeholder="Amount" aria-label="Contribution amount" className="w-28" required />
                  <Input name="date" type="date" defaultValue={v.now} aria-label="Contribution date" required />
                  <Select name="taxYear" defaultValue={v.year} aria-label="Tax year">
                    {taxYears.map((ty) => (
                      <option key={ty.taxYear} value={ty.taxYear}>
                        for {ty.taxYear}
                      </option>
                    ))}
                  </Select>
                  <Button variant="secondary">Add</Button>
                </ActionForm>
                {contributions.length > 0 && (
                  <ul className="mt-2 divide-y divide-slate-100 text-xs dark:divide-slate-800">
                    {contributions.map((c) => (
                      <li key={c.id} className="flex items-center gap-2 py-1">
                        <span className="tabular-nums">{c.date}</span>
                        <span className="tabular-nums font-medium">{m(c.amountCents)}</span>
                        <span className="text-slate-500">for {c.taxYear}{c.note ? ` · ${c.note}` : ""}</span>
                        <form action={deleteIraContributionAction} className="ml-auto">
                          <input type="hidden" name="id" value={c.id} />
                          <button className="text-slate-400 hover:text-rose-600" aria-label={`Remove ${c.date} contribution`}>remove</button>
                        </form>
                      </li>
                    ))}
                  </ul>
                )}
              </details>
              {plan.goal && goalCents && goalDate ? (
                <div className="mt-4 border-t border-slate-200 pt-3 dark:border-slate-800">
                  <p className="mb-1 text-sm font-medium">Goal: {m(goalCents)} by {goalDate}</p>
                  <Bar value={account.balanceCents} max={goalCents} label="Progress to goal" />
                  <p className="mt-1 text-xs text-slate-500">{Math.round(plan.goal.progress * 100)}% there ({plan.goal.monthsToGoal} months left)</p>
                  <dl className="mt-3 grid gap-1.5">
                    <Row label="Needed per month" value={m(plan.goal.requiredMonthlyCents)} />
                    <Row label="Max per month at the limit" value={m(plan.goal.maxMonthlyAtLimitCents)} />
                    <Row label="Projected if you max out" value={m(plan.goal.projectedAtMaxCents)} />
                  </dl>
                  <p className={`mt-2 text-sm font-medium ${plan.goal.feasible ? "text-green-600" : "text-rose-600"}`}>
                    {plan.goal.feasible
                      ? "On track: the goal is reachable within the IRA limit."
                      : "Not reachable within the IRA limit by that date. Push the date, lower the goal, or use other accounts."}
                  </p>
                </div>
              ) : (
                <p className="mt-3 text-sm text-slate-500">
                  No goal set. <Link href="/setup?step=retirement" className="underline">Add a goal and date</Link> to check feasibility.
                </p>
              )}
              <div className="mt-3"><EligibilityNote v={v.eligibility} year={v.year} m={m} compact /></div>
            </Card>
          ))}
        </div>

        <ProjectionChart seeds={v.projectionSeeds} now={v.now} />
        <p className="text-xs text-slate-500">
          Projections assume steady returns with monthly compounding and the current limits, and ignore taxes and inflation. Not financial advice.
        </p>
      </div>
    </>
  );
}
