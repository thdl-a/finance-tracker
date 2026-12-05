import { Suspense } from "react";
import { requireProfile } from "@/server/profile-context";
import { loadOverview } from "@/services/overview";
import { buildDebts } from "@/services/debt";
import { ButtonLink, Empty, PageHeader } from "@/components/ui";
import { today } from "@/core/dates";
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

async function DebtContent() {
  const { db } = await requireProfile();
  const overview = await loadOverview(db);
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
  return <DebtPlanner debts={debts} today={today()} />;
}
