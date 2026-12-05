"use client";

import { useActionState, useState, useTransition, type FormEvent, type ReactNode } from "react";
import { FormPendingContext } from "./button";

type State = { error?: string; ok?: string } | undefined;

/**
 * A form bound to a server action that returns { error } or { ok }, with inline feedback.
 *
 * It submits by hand instead of through `<form action>`: React resets a form after every action
 * submit, even a failed one, which would wipe everything the user typed when a field needs fixing.
 * With `resetOnSuccess`, the fields clear only after a successful save.
 */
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
  const [, startTransition] = useTransition();
  // Remount the fields (clearing them) once per successful save.
  const [seen, setSeen] = useState(state);
  const [resetKey, setResetKey] = useState(0);
  if (state !== seen) {
    setSeen(state);
    if (resetOnSuccess && state?.ok) setResetKey((k) => k + 1);
  }

  function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (pending) return;
    const fd = new FormData(e.currentTarget, (e.nativeEvent as SubmitEvent).submitter);
    startTransition(() => formAction(fd));
  }

  return (
    <form onSubmit={onSubmit} className={className} key={resetKey} aria-busy={pending || undefined}>
      <FormPendingContext.Provider value={pending}>
        <fieldset disabled={pending} className="contents">
          {children}
        </fieldset>
      </FormPendingContext.Provider>
      {state?.error && (
        <p role="alert" className="mt-2 rounded-lg border border-rose-300 bg-rose-50 px-3 py-2 text-sm text-rose-800 dark:border-rose-800 dark:bg-rose-950 dark:text-rose-200">
          {state.error}
        </p>
      )}
      {state?.ok && (
        <p role="status" className="mt-2 text-sm text-green-800 dark:text-green-400">
          {state.ok}
        </p>
      )}
    </form>
  );
}
