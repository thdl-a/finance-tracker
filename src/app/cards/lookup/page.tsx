import { Suspense } from "react";
import { requireProfile } from "@/server/profile-context";
import { PageHeader } from "@/components/ui";
import { LookupClient } from "./lookup-client";
import { PageSkeleton } from "@/components/page-skeleton";

export default function CardLookupPage() {
  return (
    <>
      <PageHeader
        title="Find a card's rewards"
        subtitle="Look up a card's current rewards, review and edit the draft, then approve it. Nothing is saved until you do."
      />
      <Suspense fallback={<PageSkeleton />}>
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
