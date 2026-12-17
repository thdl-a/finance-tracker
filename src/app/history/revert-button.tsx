"use client";

import { useActionState } from "react";
import { revertAction, type RevertState } from "@/app/actions/history";
import { Button } from "@/components/ui";

/** Undo or Redo for one entry. `change` names it, so a screen reader doesn't hear a long list of plain "Undo". */
export function RevertButton({ batchId, label, change }: { batchId: number; label: "Undo" | "Redo"; change: string }) {
  const [state, action, pending] = useActionState<RevertState, FormData>(revertAction, undefined);
  return (
    <div className="flex flex-col items-end gap-1">
      <form action={action}>
        <input type="hidden" name="batchId" value={batchId} />
        <Button variant="ghost" size="sm" disabled={pending} aria-label={`${label} ${change}`}>
          {label}
        </Button>
      </form>
      {state?.error && <p className="text-sm text-rose-700 dark:text-rose-300">{state.error}</p>}
      {state?.conflicts && (
        <div className="max-w-sm rounded-lg border border-amber-300 bg-amber-50 p-2 text-xs text-amber-900 dark:bg-amber-950 dark:text-amber-100">
          <p className="font-medium">
            You changed {state.conflicts.length > 1 ? `${state.conflicts.length} of these items` : "this"} again later, so this can&apos;t be {label === "Redo" ? "redone" : "undone"} on its own.
          </p>
          <p>If you go ahead anyway, those later edits will be lost.</p>
          <form action={action} className="mt-2">
            <input type="hidden" name="batchId" value={batchId} />
            <input type="hidden" name="force" value="1" />
            <Button variant="danger" disabled={pending} aria-label={`${label} anyway and lose the later edits: ${change}`}>
              {label} anyway and lose the later edits
            </Button>
          </form>
        </div>
      )}
    </div>
  );
}
