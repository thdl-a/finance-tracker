"use client";

import { useActionState, type ReactNode } from "react";

type State = { error?: string; ok?: string } | undefined;

/** A form bound to a server action that returns { error } or { ok }, with inline feedback. */
export function ActionForm({
  action,
  children,
  className,
  resetOnSuccess,
}: {
  action: (state: State, fd: FormData) => Promise<State>;
  children: ReactNode;
  className?: string;
  resetOnSuccess?: boolean;
}) {
  const [state, formAction, pending] = useActionState(action, undefined);
  return (
    <form action={formAction} className={className} key={resetOnSuccess && state?.ok ? state.ok : undefined}>
      <fieldset disabled={pending} className="contents">
        {children}
      </fieldset>
      {state?.error && <p className="mt-2 text-sm text-rose-600">{state.error}</p>}
      {state?.ok && <p className="mt-2 text-sm text-green-700 dark:text-green-400">{state.ok}</p>}
    </form>
  );
}
