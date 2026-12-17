import { Suspense } from "react";
import { requireProfile } from "@/server/profile-context";
import { loadOverview } from "@/services/overview";
import { loadPlan } from "@/services/plan";
import { formatPct } from "@/core/money";
import type { Plan } from "@/core/plan";
import { buildDebts } from "@/services/debt";
import { ButtonLink, Empty, PageHeader } from "@/components/ui";
import { formatDate, today } from "@/core/dates";
import { formatMoney } from "@/core/money";
import { DebtPlanner } from "./planner";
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
 * the first line is the headline, the rest say why.
 */
function planSays(plan: Plan): string[] {
  const list = (l: Plan["highRateDebts"]) => l.map((d) => `${d.name} (${formatPct(d.apr)})`).join(", ");
  const verb = (n: number, one: string, many: string) => (n === 1 ? one : many);
  const { highRateDebts: high, lowRateDebts: low, cheapDebts: cheap, zeroOffers: zero } = plan;
  const lines = [high.length ? `Your plan puts extra money on ${list(high)} first, highest rate first.` : "Your plan doesn't put extra money on any debt right now."];
  if (low.length) lines.push(`${list(low)} ${verb(low.length, "gets", "get")} extra only after investing, which is expected to earn more than ${verb(low.length, "it costs", "they cost")}.`);
  if (cheap.length) lines.push(`${list(cheap)} ${verb(cheap.length, "charges", "charge")} no more than your savings pays, so ${verb(cheap.length, "it gets", "they get")} only the minimum.`);
  if (zero.length) lines.push(`0% offers (${zero.map((z) => z.name).join(", ")}) get the minimum and are paid off from money set aside in savings, a month before each offer ends.`);
  const short = zero.filter((z) => z.shortCents > 0);
  if (short.length)
    lines.push(
      `Your budget can't set aside enough for ${short.map((z) => `${z.name} (about ${formatMoney(z.shortCents)} short by ${formatDate(z.payoffBy)})`).join(", ")}. What's left then starts charging interest.`,
    );
  return lines;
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
  return <DebtPlanner debts={debts} today={today()} planSays={planSays(plan)} />;
}
