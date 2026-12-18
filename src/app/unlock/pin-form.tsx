"use client";

import { useActionState } from "react";
import { choosePinAction, unlockAction, type PinState } from "@/app/actions/pin";
import { Button } from "@/components/button";
import { Input } from "@/components/ui";

/** Enter the PIN, or choose the first one (twice, so a typo can't lock you out). */
export function PinForm({ profileId, choosing, next }: { profileId: string; choosing: boolean; next: string }) {
  const [state, action, pending] = useActionState<PinState, FormData>(choosing ? choosePinAction : unlockAction, undefined);
  const bad = (name: string) => (state?.fields?.includes(name) ? true : undefined);
  return (
    <form action={action} className="mt-6 grid gap-4">
      <input type="hidden" name="next" value={next} />
      <input type="hidden" name="profileId" value={profileId} />
      <label className="grid gap-1.5">
        <span className="font-medium text-slate-900 dark:text-slate-100">{choosing ? "New PIN" : "PIN"}</span>
        <Input
          name="pin"
          type="password"
          inputMode="numeric"
          pattern="[0-9]{4}"
          title="4 digits"
          minLength={4}
          maxLength={4}
          required
          autoFocus
          autoComplete={choosing ? "new-password" : "current-password"}
          aria-invalid={bad("pin")}
          aria-describedby={state?.error ? "pin-error" : undefined}
          className="w-32 text-center text-2xl tracking-[0.5em]"
        />
      </label>
      {choosing && (
        <label className="grid gap-1.5">
          <span className="font-medium text-slate-900 dark:text-slate-100">The same PIN again</span>
          <Input
            name="confirm"
            type="password"
            inputMode="numeric"
            pattern="[0-9]{4}"
            title="4 digits"
            minLength={4}
            maxLength={4}
            required
            autoComplete="new-password"
            aria-invalid={bad("confirm")}
            className="w-32 text-center text-2xl tracking-[0.5em]"
          />
        </label>
      )}
      {state?.error && (
        <p id="pin-error" role="alert" className="text-sm font-medium text-rose-700 dark:text-rose-400">
          {state.error}
        </p>
      )}
      <Button type="submit" disabled={pending} className="justify-self-start">
        {choosing ? "Save PIN and open" : "Open"}
      </Button>
    </form>
  );
}
