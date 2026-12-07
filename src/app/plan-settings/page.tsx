import Link from "next/link";
import { Suspense } from "react";
import { requireProfile } from "@/server/profile-context";
import { loadPlan, loadSetAside } from "@/services/plan";
import { formatMoney } from "@/core/money";
import { Card, PageHeader } from "@/components/ui";
import { PageSkeleton } from "@/components/page-skeleton";
import { HowItDecides, MonthlyNumbers } from "../_plan/reference";
import { PlanSettingsForm } from "../_plan/settings-form";

export default function PlanSettingsPage() {
  return (
    <Suspense fallback={<PageSkeleton cards={3} />}>
      <PlanSettingsContent />
    </Suspense>
  );
}

async function PlanSettingsContent() {
  const { profile, db } = await requireProfile();
  const [plan, aside] = await Promise.all([loadPlan(db, "paycheck", { birthYear: profile.birthYear }), loadSetAside(db)]);
  return (
    <>
      <PageHeader
        title="How your plan works"
        subtitle="The order the plan follows, the numbers behind it, and the settings you can change."
        actions={
          <Link href="/" className="rounded-md px-2 py-1.5 text-sm font-medium text-blue-800 underline hover:text-blue-950 dark:text-blue-300 dark:hover:text-blue-100">
            Back to Dashboard
          </Link>
        }
      />
      <div className="grid gap-6">
        <HowItDecides plan={plan} />
        <MonthlyNumbers plan={plan} aside={aside} />
        <Card title="Plan settings">
          <PlanSettingsForm settings={plan.settings} estimateText={plan.spending.source === "override" ? "" : `Estimate now: ${formatMoney(plan.spending.monthlyCents)}. ${plan.spending.detail}.`} />
        </Card>
      </div>
    </>
  );
}
