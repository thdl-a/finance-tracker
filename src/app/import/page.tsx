import Link from "next/link";
import { Suspense } from "react";
import { asc, eq } from "drizzle-orm";
import { accounts } from "@/db/schema";
import { requireProfile } from "@/server/profile-context";
import { Empty, PageHeader } from "@/components/ui";
import { MAX_IMPORT_BYTES } from "@/services/import";
import { ImportFlow } from "./import-flow";

export default function ImportPage() {
  return (
    <>
      <PageHeader
        title="Import transactions"
        subtitle="Upload a CSV exported from your bank or card issuer. The file is read in your browser and is never saved; only the parsed transactions are stored, and the whole import can be undone from History."
      />
      <Suspense fallback={<p className="text-sm text-slate-500">Loading…</p>}>
        <ImportContent />
      </Suspense>
    </>
  );
}

async function ImportContent() {
  const { db } = await requireProfile();
  const rows = await db.select().from(accounts).where(eq(accounts.archived, false)).orderBy(asc(accounts.name));
  const importable = new Set(["credit_card", "checking", "savings", "hysa"]);
  const usable = rows
    .filter((a) => a.currency === "USD" && importable.has(a.type))
    .sort((a, b) => Number(b.type === "credit_card") - Number(a.type === "credit_card")).map((a) => ({ id: a.id, name: a.name, institution: a.institution, type: a.type }));

  if (usable.length === 0) {
    return (
      <Empty>
        {rows.length === 0 ? "You have no accounts yet. " : "You have no USD card or bank accounts to import into. "}
        <Link href="/setup" className="font-medium underline">
          Add an account in Setup
        </Link>{" "}
        first, then come back to import its transactions.
      </Empty>
    );
  }
  return <ImportFlow accounts={usable} maxBytes={MAX_IMPORT_BYTES} />;
}
