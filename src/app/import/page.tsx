import { Suspense } from "react";
import { asc, eq } from "drizzle-orm";
import { accounts } from "@/db/schema";
import { requireProfile } from "@/server/profile-context";
import { ButtonLink, Disclosure, Empty, PageHeader } from "@/components/ui";
import { MAX_IMPORT_BYTES } from "@/services/import";
import { ImportFlow } from "./import-flow";
import { PageSkeleton } from "@/components/page-skeleton";

export default function ImportPage({ searchParams }: PageProps<"/import">) {
  return (
    <>
      <PageHeader
        title="Import spending"
        subtitle="Optional, and it saves typing. On your bank's website, look for “Download transactions” and choose CSV (a spreadsheet file), then add that bank file here."
      />
      <Disclosure summary="How this works" className="mb-6">
        <p className="text-sm text-slate-600 dark:text-slate-300">
          The file is read in your browser and is never saved. Only the spending rows in it are stored, rows you already imported are skipped, and the whole import can be undone from History.
        </p>
      </Disclosure>
      <Suspense fallback={<PageSkeleton />}>
        <ImportContent searchParams={searchParams} />
      </Suspense>
    </>
  );
}

async function ImportContent({ searchParams }: { searchParams: PageProps<"/import">["searchParams"] }) {
  const wanted = Number((await searchParams).account);
  const { db } = await requireProfile();
  const rows = await db.select().from(accounts).where(eq(accounts.archived, false)).orderBy(asc(accounts.name));
  const importable = new Set(["credit_card", "checking", "savings", "hysa"]);
  const usable = rows
    .filter((a) => a.currency === "USD" && importable.has(a.type))
    .sort((a, b) => Number(b.type === "credit_card") - Number(a.type === "credit_card")).map((a) => ({ id: a.id, name: a.name, institution: a.institution, type: a.type }));

  if (usable.length === 0) {
    return (
      <Empty action={<ButtonLink href="/setup?step=accounts">Add an account</ButtonLink>}>
        {rows.length === 0 ? "You have no accounts yet. " : "You have no US-dollar card or bank accounts to import into. "}
        Add one first, then come back to import its spending.
      </Empty>
    );
  }
  // `?account=<id>` (from Debit spending's Import button) starts on that account.
  return <ImportFlow accounts={usable} maxBytes={MAX_IMPORT_BYTES} initialAccountId={usable.some((a) => a.id === wanted) ? wanted : undefined} />;
}
