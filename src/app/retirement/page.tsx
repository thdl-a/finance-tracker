import Link from "next/link";
import { Suspense, type ReactNode } from "react";
import { requireProfile } from "@/server/profile-context";
import { loadRetirement, type RetirementView } from "@/services/retirement";
import { loadPlan } from "@/services/plan";
import { formatDate } from "@/core/dates";
import { formatMoney, formatPct } from "@/core/money";
import type { RothOutlook } from "@/core/plan";
import { rothGoalStatus } from "@/core/retirement";
import {
  Button,
  ButtonLink,
  Card,
  Disclosure,
  Empty,
  Input,
  PageHeader,
  Select,
} from "@/components/ui";
import { ActionForm } from "@/components/action-form";
import { DeleteForm } from "@/components/undo-toast";
import {
  addIraContributionAction,
  deleteIraContributionAction,
  saveRothEligibilityAction,
} from "@/app/actions/retirement";
import { MoneyField, SelectField } from "@/components/field";
import { ProjectionChart } from "./projection-chart";
import { HsaCard } from "./hsa-card";
import { PageSkeleton } from "@/components/page-skeleton";

export default function RetirementPage() {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <Retirement />
    </Suspense>
  );
}

/** How much of the employer's money is yours, and when more becomes yours. */
function Vesting({ vesting: vs }: { vesting: NonNullable<RetirementView["k401"][number]["vesting"]> }) {
  const pct = `${Math.round(vs.vestedPct * 100)}%`;
  return (
    <div className="mt-4 border-t border-slate-200 pt-3 dark:border-slate-800">
      <h3 className="mb-1.5 text-base font-semibold">Employer money that&apos;s yours</h3>
      <dl className="grid gap-1.5">
        <Row label="Yours now (vested)" value={vs.vestedCents != null ? `${formatMoney(vs.vestedCents)} (${pct})` : pct} />
        {vs.unvestedCents != null && vs.unvestedCents > 0 && (
          <Row label="Not yours yet" value={formatMoney(vs.unvestedCents)} />
        )}
      </dl>
      {vs.vestedPct < 1 && (
        <div className="mt-2">
          <Bar value={Math.round(vs.vestedPct * 100)} max={100} label="Share of employer money that's yours" />
        </div>
      )}
      <p className="mt-2 text-sm text-slate-600 dark:text-slate-400">
        {vs.vestedPct >= 1
          ? "All of your employer's contributions are yours, even if you leave."
          : vs.next
            ? `On ${formatDate(vs.next.on)}, ${Math.round(vs.next.pct * 100)}% becomes yours${
                vs.fullOn && vs.fullOn !== vs.next.on ? `; all of it on ${formatDate(vs.fullOn)}` : ""
              }. If you leave before then, you keep only what's yours at that point. Your own contributions are always yours.`
            : "Your own contributions are always yours. If you leave, the part that isn't vested goes back to your employer."}
      </p>
    </div>
  );
}

/** Where the Roth goal stands, judged against what the plan really puts in (the Dashboard shows the same figures). */
function RothVerdict({
  goal,
  year,
  roomLeftCents,
  outlook,
}: {
  goal: NonNullable<RetirementView["roth"][number]["plan"]["goal"]>;
  year: number;
  roomLeftCents: number | null;
  outlook: RothOutlook | null;
}) {
  const status = rothGoalStatus(goal, year, roomLeftCents, outlook);
  return (
    <>
      <p
        className={`mt-2 text-sm font-medium ${status === "on_track" ? "text-green-700 dark:text-green-400" : status === "possible" ? "text-amber-800 dark:text-amber-300" : "text-rose-700 dark:text-rose-400"}`}
      >
        {status === "on_track"
          ? goal.requiredMonthlyCents <= 0
            ? "On track: your balance should grow to this goal without adding more."
            : "On track: what you're putting in this year is enough."
          : status === "possible"
            ? `Possible if you add ${formatMoney(goal.requiredMonthlyCents)} a month.`
            : "You can't reach this goal by then with a Roth IRA alone. Try a later date or a smaller goal."}
      </p>
      {outlook && outlook.shortCents > 0 && (
        <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
          Your plan adds {formatMoney(outlook.plannedCents)} for {outlook.taxYear} by {formatDate(outlook.deadline)}. That&apos;s {formatMoney(outlook.shortCents)} short of the yearly limit.
        </p>
      )}
    </>
  );
}

function EditLink({ id, name }: { id: number; name: string }) {
  return (
    <ButtonLink
      variant="secondary"
      size="sm"
      href={`/setup?step=retirement&edit=${id}`}
      aria-label={`Edit ${name}`}
    >
      Edit
    </ButtonLink>
  );
}

function Row({
  label,
  value,
  tone,
}: {
  label: string;
  value: string;
  tone?: "bad" | "good";
}) {
  return (
    <div className="flex justify-between gap-4 text-sm">
      <dt className="text-slate-600 dark:text-slate-400">{label}</dt>
      <dd
        className={`tabular-nums font-medium ${tone === "bad" ? "text-rose-700 dark:text-rose-400" : tone === "good" ? "text-green-700 dark:text-green-400" : ""}`}
      >
        {value}
      </dd>
    </div>
  );
}

function Bar({
  value,
  max,
  label,
}: {
  value: number;
  max: number;
  label: string;
}) {
  const pct = max > 0 ? Math.min(100, Math.round((value / max) * 100)) : 0;
  return (
    <div
      role="progressbar"
      aria-label={label}
      aria-valuenow={pct}
      aria-valuemin={0}
      aria-valuemax={100}
      className="h-2 w-full rounded-full bg-slate-200 dark:bg-slate-700"
    >
      <div
        className="h-2 rounded-full bg-blue-600"
        style={{ width: `${pct}%` }}
      />
    </div>
  );
}

function EligibilityNote({
  v,
  m,
  compact,
  prefilled,
}: {
  v: RetirementView["eligibility"];
  year: number;
  m: (c: number) => string;
  compact?: boolean;
  /** The income field shows your salary, not yet saved. */
  prefilled?: boolean;
}) {
  const cls = compact ? "text-xs" : "mt-3 text-sm";
  if (!v.rangesEntered)
    return (
      <p className={`${cls} text-slate-500 dark:text-slate-400`}>
        We can&apos;t check your eligibility yet because this year&apos;s
        official income limits aren&apos;t in the app.
      </p>
    );
  if (!v.input)
    return (
      <p className={`${cls} text-slate-500 dark:text-slate-400`}>
        {compact
          ? "Not confirmed: this is the full yearly limit. A high income lowers it, so save your filing status and income in Roth IRA eligibility to confirm yours."
          : prefilled
            ? "We filled in your salary as your yearly income. Check it and your filing status, then press Save to confirm how much you can put in. Until then we use the full yearly limit."
            : "Enter your filing status and yearly income above, then press Save to confirm how much you can put in. Until then we use the full yearly limit."}
      </p>
    );
  const r = v.result;
  if (!r)
    return (
      <p className={`${cls} text-slate-500 dark:text-slate-400`}>
        We can&apos;t check your eligibility yet because this year&apos;s
        official limit is missing from the app.
      </p>
    );
  if (r.status === "full")
    return (
      <p className={`${cls} text-green-700 dark:text-green-400`}>
        Your income is under the limit, so you can put in the full{" "}
        {m(r.limitCents)}.
      </p>
    );
  if (r.status === "partial")
    return (
      <p className={`${cls} text-amber-700 dark:text-amber-400`}>
        Your income is high enough that you can only put in part of the limit:
        up to {m(r.limitCents)} this year instead of {m(r.fullLimitCents)}.
      </p>
    );
  return (
    <p className={`${cls} text-rose-700 dark:text-rose-400`}>
      Your income is too high to put money into a Roth IRA directly. A tax
      professional can explain other options.
    </p>
  );
}

/** Turn the service's internal notes into plain sentences. */
function plainLimitNote(n: string): string {
  const fallback = /^(\d{4}) limits not entered yet, using (\d{4})$/.exec(n);
  if (fallback)
    return `The official ${fallback[1]} limits aren't in the app yet, so we're using the ${fallback[2]} limits for now.`;
  if (/^No .* limit entered yet$/.test(n))
    return "We don't have a yearly contribution limit for one of your accounts yet, so some figures show a dash.";
  return n;
}

async function Retirement() {
  const { db, profile } = await requireProfile();
  const v = await loadRetirement(db, (c) => formatMoney(c), undefined, {
    birthYear: profile.birthYear,
  });
  // What following the plan puts in the Roth IRA: the same figure the Dashboard shows.
  const outlook = v.roth.length > 0 ? (await loadPlan(db, "paycheck", { birthYear: profile.birthYear })).rothOutlook : null;
  const m = (c: number) => formatMoney(c);

  if (v.isEmpty) {
    return (
      <>
        <PageHeader
          title="Retirement"
          subtitle="Make sure you get your employer's free match and use your tax-advantaged room each year."
        />
        <Empty
          action={
            <ButtonLink href="/setup?step=retirement">
              Add a retirement account
            </ButtonLink>
          }
        >
          No retirement accounts yet. If your job offers a 401(k), or you have
          an IRA, add it in Setup. No account yet? That&apos;s OK.
        </Empty>
        <div className="mt-6">
          <HsaCard db={db} birthYear={profile.birthYear} />
        </div>
      </>
    );
  }

  const headsUp: ReactNode[] = [];
  if (v.catchUp.age == null) {
    headsUp.push(
      <>
        Add your birth year on{" "}
        <Link href="/profiles" className="font-medium underline pointer-coarse:inline-flex pointer-coarse:min-h-11 pointer-coarse:items-center">
          Profiles
        </Link>{" "}
        so limits include catch-up contributions (age 50+).
      </>,
    );
  } else if (v.limit401k.catchUpCents > 0 || v.limitIra.catchUpCents > 0) {
    headsUp.push(
      <>
        You turn {v.catchUp.age} in {v.year}, so your limits include catch-up
        contributions
        {v.limit401k.catchUpCents > 0 && (
          <>
            : 401(k) +{m(v.limit401k.catchUpCents)}
            {v.catchUp.k401 === "super" ? " (ages 60–63)" : ""}
          </>
        )}
        {v.limitIra.catchUpCents > 0 && (
          <>
            {v.limit401k.catchUpCents > 0 ? "," : ":"} IRA +
            {m(v.limitIra.catchUpCents)}
          </>
        )}
        .
        {v.limit401k.catchUpCents > 0 &&
          " If you earned over $150,000 last year, catch-up money must go in as Roth (after-tax)."}
      </>,
    );
  }
  for (const n of v.limitNotes) headsUp.push(plainLimitNote(n));

  return (
    <>
      <PageHeader
        title="Retirement"
        subtitle="Make sure you get your employer's free match and use your tax-advantaged room each year."
      />
      <div className="grid gap-6">
        {headsUp.length > 0 && (
          <div className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-100">
            <p className="font-medium">Heads-up</p>
            <ul className="mt-1 list-disc pl-5">
              {headsUp.map((n, i) => (
                <li key={i}>{n}</li>
              ))}
            </ul>
          </div>
        )}

        {v.roth.length > 0 && (
          <Card title={`Roth IRA eligibility (${v.year})`}>
            <ActionForm
              action={saveRothEligibilityAction}
              className="flex flex-wrap items-end gap-3"
            >
              <input type="hidden" name="year" value={v.year} />
              <SelectField
                label="Filing status"
                name="filingStatus"
                defaultValue={v.eligibility.input?.filingStatus ?? "single"}
                options={[
                  ["single", "Single"],
                  ["married_joint", "Married filing jointly"],
                  [
                    "married_separate",
                    "Married filing separately (lived together)",
                  ],
                  [
                    "married_separate_apart",
                    "Married filing separately (lived apart all year)",
                  ],
                  ["head_of_household", "Head of household"],
                ]}
              />
              <MoneyField
                label="Estimated MAGI (your yearly income for taxes)"
                name="magi"
                required
                defaultValue={
                  v.eligibility.input
                    ? (v.eligibility.input.magiCents / 100).toFixed(2)
                    : v.grossAnnualCents > 0
                      ? (v.grossAnnualCents / 100).toFixed(2)
                      : ""
                }
                hint="Usually close to your salary minus before-tax 401(k) and HSA contributions"
              />
              <Button variant="secondary">Save</Button>
            </ActionForm>
            <EligibilityNote v={v.eligibility} year={v.year} m={m} prefilled={v.grossAnnualCents > 0} />
          </Card>
        )}

        <div className="grid gap-4 lg:grid-cols-2">
          {v.k401.map(({ account, plan, vesting }) => (
            <Card
              key={account.id}
              title={
                /401\(?k\)?/i.test(account.name)
                  ? account.name
                  : `${account.name} (401(k))`
              }
              actions={<EditLink id={account.id} name={account.name} />}
            >
              <p className="mb-3 text-2xl font-semibold tabular-nums">
                {m(account.balanceCents)}
              </p>
              {v.grossAnnualCents === 0 && (
                <p className="mb-3 text-sm text-slate-500 dark:text-slate-400">
                  Add your pay before taxes in Setup to see contribution
                  figures.
                </p>
              )}
              <dl className="grid gap-1.5">
                <Row
                  label={`Your contribution (${formatPct(plan.employeePct)} of your pay before taxes)`}
                  value={`${m(plan.employeeAnnualCents)}/yr`}
                />
                <Row
                  label="Employer match"
                  value={`${m(plan.employerMatchCents)}/yr`}
                />
                <Row
                  label={"Most you can put in this year"}
                  value={
                    v.limit401k.amountCents == null
                      ? "—"
                      : m(v.limit401k.amountCents)
                  }
                />
                <Row
                  label="You can still add"
                  value={
                    plan.roomLeftCents == null ? "—" : m(plan.roomLeftCents)
                  }
                  tone={plan.overLimit ? "bad" : undefined}
                />
              </dl>
              {v.limit401k.amountCents != null && (
                <div className="mt-3">
                  <Bar
                    value={plan.employeeAnnualCents}
                    max={v.limit401k.amountCents}
                    label="Share of this year's limit used"
                  />
                </div>
              )}
              {plan.overLimit && (
                <p className="mt-2 text-sm text-rose-700 dark:text-rose-400">
                  Your planned contributions are over this year&apos;s limit.
                </p>
              )}
              {plan.message ? (
                <p className="mt-3 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-sm dark:bg-amber-950">
                  {plan.message}
                </p>
              ) : plan.pctForFullMatch > 0 ? (
                <p className="mt-3 text-sm text-green-700 dark:text-green-400">
                  You&apos;re getting the full employer match.
                </p>
              ) : null}
              {vesting && <Vesting vesting={vesting} />}
            </Card>
          ))}

          {v.roth.map(
            ({
              account,
              plan,
              goalCents,
              goalDate,
              taxYears,
              contributions,
            }, i) => (
              <Card
                key={account.id}
                title={
                  /roth/i.test(account.name)
                    ? account.name
                    : `${account.name} (Roth IRA)`
                }
                actions={<EditLink id={account.id} name={account.name} />}
              >
                <p className="mb-3 text-2xl font-semibold tabular-nums">
                  {m(account.balanceCents)}
                </p>
                {taxYears.map((ty) => (
                  <div key={ty.taxYear} className="mb-3">
                    <dl className="grid gap-1.5">
                      <Row
                        label={`Contributed for ${ty.taxYear}`}
                        value={m(ty.contributedCents)}
                      />
                      <Row
                        label={`Most you can put in for ${ty.taxYear}${ty.confirmed ? "" : " (not confirmed)"}`}
                        value={ty.limitCents == null ? "—" : m(ty.limitCents)}
                      />
                      <Row
                        label={
                          (ty.taxYear === v.year
                            ? "You can still add this year"
                            : `You can still add for ${ty.taxYear}`) + (ty.confirmed ? "" : " (not confirmed)")
                        }
                        value={
                          ty.roomLeftCents == null ? "—" : m(ty.roomLeftCents)
                        }
                      />
                    </dl>
                    {ty.taxYear !== v.year && (
                      <p className="mt-1 text-xs font-medium text-amber-700 dark:text-amber-400">
                        You can still contribute for {ty.taxYear} until{" "}
                        {formatDate(ty.deadline)} (tax filing deadline).
                      </p>
                    )}
                    {ty.limitCents != null && (
                      <div className="mt-2">
                        <Bar
                          value={ty.contributedCents}
                          max={ty.limitCents}
                          label={`Share of ${ty.taxYear} limit used`}
                        />
                      </div>
                    )}
                  </div>
                ))}
                <div className="mb-3">
                  <EligibilityNote
                    v={v.eligibility}
                    year={v.year}
                    m={m}
                    compact
                  />
                </div>
                <Disclosure
                  summary={`Record a contribution${contributions.length > 0 ? ` (${contributions.length} recorded)` : ""}`}
                  className="mb-1"
                >
                  <ActionForm
                    action={addIraContributionAction}
                    className="flex flex-wrap items-center gap-2"
                    resetOnSuccess
                  >
                    <input type="hidden" name="accountId" value={account.id} />
                    <Input
                      name="amount"
                      inputMode="decimal"
                      placeholder="Amount"
                      aria-label="Contribution amount"
                      className="w-28"
                      required
                    />
                    <Input
                      name="date"
                      type="date"
                      defaultValue={v.now}
                      aria-label="Contribution date"
                      required
                    />
                    <Select
                      name="taxYear"
                      defaultValue={v.year}
                      aria-label="Tax year"
                    >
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
                          <span className="tabular-nums">
                            {formatDate(c.date)}
                          </span>
                          <span className="tabular-nums font-medium">
                            {m(c.amountCents)}
                          </span>
                          <span className="text-slate-500 dark:text-slate-400">
                            for {c.taxYear}
                            {c.note ? ` · ${c.note}` : ""}
                          </span>
                          <DeleteForm
                            action={deleteIraContributionAction}
                            fields={{ id: c.id }}
                            className="ml-auto"
                            aria-label={`Remove ${formatDate(c.date)} contribution`}
                          >
                            Remove
                          </DeleteForm>
                        </li>
                      ))}
                    </ul>
                  )}
                </Disclosure>
                {plan.goal && goalCents && goalDate ? (
                  <div className="mt-4 border-t border-slate-200 pt-3 dark:border-slate-800">
                    <p className="mb-1 text-sm font-medium">
                      Goal: {m(goalCents)} by {formatDate(goalDate)}
                    </p>
                    <Bar
                      value={account.balanceCents}
                      max={goalCents}
                      label="Progress to goal"
                    />
                    <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                      {Math.round(plan.goal.progress * 100)}% there (
                      {plan.goal.monthsToGoal} months left)
                    </p>
                    <dl className="mt-3 grid gap-1.5">
                      <Row
                        label="Needed each month"
                        value={m(plan.goal.requiredMonthlyCents)}
                      />
                      <Row
                        label={`Most you can add each month${taxYears.every((ty) => ty.confirmed) ? "" : " (not confirmed)"}`}
                        value={m(plan.goal.maxMonthlyAtLimitCents)}
                      />
                      <Row
                        label="Expected total if you add the most"
                        value={m(plan.goal.projectedAtMaxCents)}
                      />
                    </dl>
                    {/* The plan looks at the first Roth IRA, so only that one is checked against it. */}
                    <RothVerdict goal={plan.goal} year={v.year} roomLeftCents={plan.roomLeftCents} outlook={i === 0 ? outlook : null} />
                  </div>
                ) : (
                  <p className="mt-3 text-sm text-slate-500 dark:text-slate-400">
                    No goal set yet.{" "}
                    <Link href="/setup?step=retirement" className="underline pointer-coarse:inline-flex pointer-coarse:min-h-11 pointer-coarse:items-center">
                      Add a goal and date
                    </Link>{" "}
                    to see if you&apos;re on track.
                  </p>
                )}
              </Card>
            ),
          )}
        </div>

        <HsaCard db={db} birthYear={profile.birthYear} />

        <ProjectionChart seeds={v.projectionSeeds} now={v.now} />
        <p className="text-xs text-slate-500 dark:text-slate-400">
          Projections assume steady returns with monthly compounding and the
          current limits, and ignore taxes and inflation. Not financial advice.
        </p>
      </div>
    </>
  );
}
