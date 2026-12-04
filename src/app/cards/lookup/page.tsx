import { Suspense } from "react";
import { requireProfile } from "@/server/profile-context";
import { PageHeader } from "@/components/ui";
import { LookupClient } from "./lookup-client";

export default function CardLookupPage() {
  return (
    <>
      <PageHeader
        title="Add a card product"
        subtitle="Look up a card's current rewards with Claude, review and edit the draft, then approve it. Nothing is saved until you do."
      />
      <Suspense fallback={<p className="text-sm text-slate-500">Loading…</p>}>
        <LookupContent />
      </Suspense>
    </>
  );
}

async function LookupContent() {
  await requireProfile(); // sends first-time users to create a profile; also makes this request-time
  const hasKey = Boolean(process.env.ANTHROPIC_API_KEY?.trim());
  return <LookupClient hasApiKey={hasKey} />;
}
