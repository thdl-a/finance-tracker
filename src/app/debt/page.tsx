import { Suspense } from "react";
import { requireProfile } from "@/server/profile-context";
import { loadOverview } from "@/services/overview";
import { loadPlan } from "@/services/plan";
import { formatPct } from "@/core/money";
import { payoffIsNext, zeroAdvice, type Plan } from "@/core/plan";
import { buildDebts } from "@/services/debt";
import { ButtonLink, Empty, PageHeader } from "@/components/ui";
import { today } from "@/core/dates";
import { DebtPlanner, type PlanSays } from "./planner";
import { PageSkeleton } from "@/components/page-skeleton";

export default function DebtPage() {
  return (
    <>
      <PageHeader
        title="Debt payoff"
        subtitle="See how fast you can be debt-free and which debt to pay first. These are estimates; nothing here is saved."
      />
      <Suspense fallback={<PageSkeleton />}>
        <DebtContent />
      </Suspense>
    </>
  );
}

/**
 * What the plan does with extra money for debt, in its own order, so this page never contradicts it:
 * a headline, what to do about each 0% offer, and why the rest is ordered this way.
 */
function planSays(plan: Plan): PlanSays {
  const list = (l: Plan["highRateDebts"]) => l.map((d) => `${d.name} (${formatPct(d.apr)})`).join(", ");
  const verb = (n: number, one: string, many: string) => (n === 1 ? one : many);
  const { highRateDebts: high, lowRateDebts: low, cheapDebts: cheap, zeroOffers: zero } = plan;
  const why: string[] = [];
  // Due this cycle and covered: that comes first, and the what-ifs below count it as paid.
  const payNow = zero.filter((z) => z.checked && z.shortCents === 0 && payoffIsNext(z));
  const rest = high.length ? `Your plan puts extra money on ${list(high)} first, highest rate first.` : "Your plan doesn't put extra money on any debt right now.";
  if (low.length) why.push(`${list(low)} ${verb(low.length, "gets", "get")} extra only after investing, which is expected to earn more than ${verb(low.length, "it costs", "they cost")}.`);
  if (cheap.length) why.push(`${list(cheap)} ${verb(cheap.length, "charges", "charge")} no more than your savings pays, so ${verb(cheap.length, "it gets", "they get")} only the minimum.`);
  const headline = payNow.length ? `Pay off ${payNow.map((z) => z.name).join(" and ")} now, before the 0% ends.` : rest;
  if (payNow.length) why.unshift(high.length ? rest : "Your plan doesn't put extra money on any other debt right now.");
  return { headline, paidNow: payNow.map((z) => ({ id: z.debtId, name: z.name })), zero: zero.map((z) => ({ id: z.debtId, name: z.name, text: zeroAdvice(z) })), why };
}

async function DebtContent() {
  const { db, profile } = await requireProfile();
  const [overview, plan] = await Promise.all([loadOverview(db), loadPlan(db, "paycheck", { birthYear: profile.birthYear })]);
  const debts = buildDebts(overview, today());
  if (debts.length === 0) {
    if (overview.cards.length + overview.loans.length > 0) {
      return (
        <Empty
          action={
            <ButtonLink variant="secondary" href="/">
              Back to your dashboard
            </ButtonLink>
          }
        >
          You have no debt right now. Every card and loan you entered is at $0, so there is nothing to pay off. Nice work!
        </Empty>
      );
    }
    return (
      <Empty action={<ButtonLink href="/setup?step=cards">Add cards or loans</ButtonLink>}>
        You haven&apos;t entered any credit cards or loans yet. Add them so we can show how fast you can be debt-free and which debt to pay first.
      </Empty>
    );
  }
  // The Dashboard's total also counts cards paid in full every month, which aren't debt to plan for.
  const owed = [...overview.cards, ...overview.loans].reduce((s, x) => s + Math.max(0, x.account.balanceCents), 0);
  const paidInFullCents = Math.max(0, owed - debts.reduce((s, d) => s + d.balanceCents, 0));
  return <DebtPlanner debts={debts} today={today()} planSays={planSays(plan)} paidInFullCents={paidInFullCents} />;
}
