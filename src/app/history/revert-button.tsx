"use client";

import { useActionState } from "react";
import { revertAction, type RevertState } from "@/app/actions/history";
import { Button } from "@/components/ui";

export function RevertButton({ batchId, label }: { batchId: number; label: string }) {
  const [state, action, pending] = useActionState<RevertState, FormData>(revertAction, undefined);
  return (
    <div className="flex flex-col items-end gap-1">
      <form action={action}>
        <input type="hidden" name="batchId" value={batchId} />
        <Button variant="secondary" disabled={pending}>
          {label}
        </Button>
      </form>
      {state?.error && <p className="text-xs text-rose-600">{state.error}</p>}
      {state?.conflicts && (
        <div className="max-w-sm rounded-lg border border-amber-300 bg-amber-50 p-2 text-xs text-amber-900 dark:bg-amber-950 dark:text-amber-100">
          <p className="font-medium">
            This was changed again later{state.conflicts.length > 1 ? ` (${state.conflicts.length} items)` : ""}.
          </p>
          <p>Going back now would replace those later edits.</p>
          <form action={action} className="mt-2">
            <input type="hidden" name="batchId" value={batchId} />
            <input type="hidden" name="force" value="1" />
            <Button variant="danger" disabled={pending}>
              {label} anyway (later edits to it will be lost)
            </Button>
          </form>
        </div>
      )}
    </div>
  );
}
