import { Suspense } from "react";
import { requireProfile } from "@/server/profile-context";
import { loadDebts } from "@/services/debt-load";
import { ButtonLink, Empty, PageHeader } from "@/components/ui";
import { today } from "@/core/dates";
import { DebtPlanner } from "./planner";
import { PageSkeleton } from "@/components/page-skeleton";

export default function DebtPage() {
  return (
    <>
      <PageHeader title="Debt payoff" subtitle="See how fast you can be debt-free and which debt to pay first. These are estimates; nothing here is saved." />
      <Suspense fallback={<PageSkeleton />}>
        <DebtContent />
      </Suspense>
    </>
  );
}

async function DebtContent() {
  const { db } = await requireProfile();
  const debts = await loadDebts(db);
  if (debts.length === 0) {
    return (
      <Empty action={<ButtonLink href="/setup?step=cards">Add cards or loans</ButtonLink>}>
        No debt to plan right now. If you have credit cards or loans, add them in Setup; if they&apos;re all paid off, nice work!
      </Empty>
    );
  }
  return <DebtPlanner debts={debts} today={today()} />;
}
