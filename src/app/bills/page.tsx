import { Suspense } from "react";
import { redirect } from "next/navigation";
import { requireProfile } from "@/server/profile-context";
import { loadOverview } from "@/services/overview";
import { ButtonLink, Card, Empty, PageHeader } from "@/components/ui";
import { PageSkeleton } from "@/components/page-skeleton";
import { monthlyEquivalent, today, type Frequency } from "@/core/dates";
import { formatMoney } from "@/core/money";
import { numId } from "@/app/setup/shared";
import { payFromOf } from "@/services/payments";
import { BillForm } from "./bill-parts";
import { billsHref, BillsView, GroupToggle } from "./bills-view";

export default function BillsPage({ searchParams }: PageProps<"/bills">) {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <BillsContent searchParams={searchParams} />
    </Suspense>
  );
}

/** The list, grouped by date (default) or `?group=type`; `?add=1` opens the add form, `?edit=<id>` one bill's. */
async function BillsContent({ searchParams }: { searchParams: PageProps<"/bills">["searchParams"] }) {
  const sp = await searchParams;
  const group = sp.group === "type" ? "type" : "date";
  const { db } = await requireProfile();
  const o = await loadOverview(db);
  const editId = numId(typeof sp.edit === "string" ? sp.edit : undefined) ?? null;
  const active = o.recurring.filter((r) => r.active);
  const monthly = active.reduce((sum, r) => sum + (r.amountCents == null ? 0 : monthlyEquivalent(r.amountCents, r.frequency as Frequency)), 0);
  // With no bills the form is open, and stays open (with its "added" message) after the first one.
  if (o.recurring.length === 0 && sp.add !== "1") redirect(billsHref(group, { add: 1 }));
  const adding = editId == null && sp.add === "1";
  return (
    <>
      <PageHeader
        title="Bills & subscriptions"
        subtitle={o.recurring.length > 0 ? `About ${formatMoney(monthly)} a month for ${active.length} active bill${active.length === 1 ? "" : "s"}.` : undefined}
        actions={
          o.recurring.length > 0 && (
            <ButtonLink variant={adding ? "secondary" : "primary"} href={adding ? billsHref(group) : `${billsHref(group, { add: 1 })}#add-bill`}>
              {adding ? "Close" : "Add bill"}
            </ButtonLink>
          )
        }
      />
      <div className="mx-auto grid max-w-2xl gap-4">
        {adding && (
          <section id="add-bill" className="scroll-mt-4">
            <Card title="Add a bill or subscription">
              <BillForm o={o} base={billsHref(group)} />
            </Card>
          </section>
        )}
        {o.recurring.length === 0 ? (
          <Empty>No bills yet. Add rent, phone, streaming, insurance: anything that charges you on a schedule.</Empty>
        ) : (
          <>
            <GroupToggle group={group} />
            <BillsView o={o} group={group} editId={editId} payFrom={payFromOf(o, today())} />
          </>
        )}
      </div>
    </>
  );
}
