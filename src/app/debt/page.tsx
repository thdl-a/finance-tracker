import Link from "next/link";
import { Suspense } from "react";
import { requireProfile } from "@/server/profile-context";
import { loadDebts } from "@/services/debt-load";
import { Empty, PageHeader } from "@/components/ui";
import { today } from "@/core/dates";
import { DebtPlanner } from "./planner";

export default function DebtPage() {
  return (
    <>
      <PageHeader title="Debt payoff" subtitle="Compare avalanche and snowball strategies. Calculations are estimates and nothing here is saved." />
      <Suspense fallback={<p className="text-sm text-slate-500">Loading…</p>}>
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
      <Empty>
        No debt with a balance found. Add{" "}
        <Link href="/setup?step=cards" className="underline">credit cards</Link> or{" "}
        <Link href="/setup?step=loans" className="underline">loans</Link>, or{" "}
        <Link href="/balances" className="underline">update balances</Link>.
      </Empty>
    );
  }
  return <DebtPlanner debts={debts} today={today()} />;
}
