"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui";
import { fetchQuarterDraftAction } from "@/app/actions/rewards";
import { formatDate } from "@/core/dates";

/**
 * Runs the quarter lookup once when the cell is shown (the server throttles repeats), then
 * refreshes so the draft appears for approval. `auto` false → only the manual button.
 */
export function AutoLookup({
  productId,
  year,
  quarter,
  auto,
  lastStatus,
}: {
  productId: number;
  year: number;
  quarter: number;
  auto: boolean;
  lastStatus?: { status: "not_announced" | "error"; fetchedAt: string; message?: string };
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [status, setStatus] = useState<string | null>(null);
  const ran = useRef(false);

  const run = (force: boolean) =>
    start(async () => {
      const s = await fetchQuarterDraftAction(productId, year, quarter, force);
      setStatus(s);
      router.refresh();
    });

  useEffect(() => {
    if (!auto || ran.current || lastStatus) return;
    ran.current = true;
    run(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [auto, lastStatus]);

  const shown = status ?? lastStatus?.status;
  return (
    <div className="mt-1 text-xs text-slate-500 dark:text-slate-400">
      {pending ? (
        <span>Looking up the categories…</span>
      ) : (
        <>
          {shown === "not_announced" && <span>Not announced yet{lastStatus ? ` (checked ${formatDate(lastStatus.fetchedAt.slice(0, 10))})` : ""}. </span>}
          {shown === "error" && <span className="text-rose-600">{lastStatus?.message ?? "Lookup failed"}. </span>}
          <Button type="button" variant="ghost" size="sm" onClick={() => run(true)}>
            {shown ? "Check again" : "Look up categories"}
          </Button>
        </>
      )}
    </div>
  );
}
