"use client";

import { useActionState } from "react";
import { Button } from "@/components/ui";
import { refreshRatesAction } from "./actions";

export function RefreshButton() {
  const [state, action, pending] = useActionState(refreshRatesAction, undefined);
  return (
    <form action={action} className="flex flex-col items-end gap-1">
      <Button variant="secondary" disabled={pending}>
        {pending ? "Refreshing…" : "Refresh rates"}
      </Button>
      {state?.error && <p className="max-w-xs text-right text-xs text-rose-600">{state.error}</p>}
      {state?.ok && <p className="text-xs text-green-700 dark:text-green-400">{state.ok}</p>}
    </form>
  );
}
