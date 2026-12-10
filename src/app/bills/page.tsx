import { Suspense } from "react";
import { requireProfile } from "@/server/profile-context";
import { loadOverview } from "@/services/overview";
import { ButtonLink, Card, PageHeader } from "@/components/ui";
import { PageSkeleton } from "@/components/page-skeleton";
import { monthlyEquivalent, type Frequency } from "@/core/dates";
import { formatMoney } from "@/core/money";
import { numId } from "@/app/setup/shared";
import { today } from "@/core/dates";
import { payFromOf } from "@/services/payments";
import { BillForm, BillList } from "./bill-parts";

export default function BillsPage({ searchParams }: PageProps<"/bills">) {
  return (
    <>
      <PageHeader
        title="Bills & subscriptions"
        subtitle="Everything that charges you on a schedule. Pause one you've stopped for now; it stays here, out of your plan, until you resume it."
        actions={<ButtonLink href="/bills#add-bill">Add bill</ButtonLink>}
      />
      <Suspense fallback={<PageSkeleton />}>
        <BillsContent searchParams={searchParams} />
      </Suspense>
    </>
  );
}

async function BillsContent({ searchParams }: { searchParams: PageProps<"/bills">["searchParams"] }) {
  const edit = (await searchParams).edit;
  const { db } = await requireProfile();
  const o = await loadOverview(db);
  const editId = numId(typeof edit === "string" ? edit : undefined);
  const active = o.recurring.filter((r) => r.active);
  const monthly = active.reduce((sum, r) => sum + (r.amountCents == null ? 0 : monthlyEquivalent(r.amountCents, r.frequency as Frequency)), 0);
  const paused = o.recurring.length - active.length;
  return (
    <div className="grid gap-6">
      <Card title="Your bills">
        {o.recurring.length > 0 && (
          <p className="mb-2 text-sm text-slate-600 dark:text-slate-400">
            About <span className="font-semibold text-slate-900 dark:text-slate-100">{formatMoney(monthly)} a month</span> for {active.length} active bill{active.length === 1 ? "" : "s"}
            {paused > 0 ? ` · ${paused} paused` : ""}.
          </p>
        )}
        <BillList o={o} editId={editId} base="/bills" payFrom={payFromOf(o, today())} empty="No bills yet. Add rent, phone, streaming, insurance: anything that charges you on a schedule." />
      </Card>
      {editId == null && (
        <section id="add-bill" className="scroll-mt-4">
          <Card title="Add a bill or subscription">
            <BillForm o={o} base="/bills" />
          </Card>
        </section>
      )}
    </div>
  );
}
