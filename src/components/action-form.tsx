"use client";

import { useActionState, useEffect, useRef, useState, useTransition, type FormEvent, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { FormPendingContext } from "./button";
import { FORM_ERROR, useFieldErrors } from "./field-error";
import { useToast } from "./undo-toast";

type State = { error?: string; ok?: string; fields?: string[] } | undefined;

/**
 * The visible controls for the named fields (the first name the form has, per problem). A date is
 * submitted through a hidden input next to its month/day/year dropdowns, so those get the outline.
 */
function invalidTargets(form: HTMLFormElement, names: string[]): HTMLElement[] {
  const out: HTMLElement[] = [];
  for (const name of names) {
    const el = form.querySelector<HTMLElement>(`[name="${CSS.escape(name)}"]`);
    if (!el) continue;
    if (el instanceof HTMLInputElement && el.type === "hidden") {
      const selects = el.parentElement?.querySelectorAll<HTMLElement>("select");
      if (!selects?.length) continue;
      // The first dropdown still unset, else the first one.
      const empty = [...selects].find((s) => !(s as HTMLSelectElement).value);
      out.push(empty ?? selects[0]);
    } else out.push(el);
  }
  return [...new Set(out)];
}

/**
 * A form bound to a server action that returns { error } or { ok }, with inline feedback.
 *
 * It submits by hand instead of through `<form action>`: React resets a form after every action
 * submit, even a failed one, which would wipe everything the user typed when a field needs fixing.
 * With `resetOnSuccess`, the fields clear only after a successful save. With `doneHref` (an edit
 * form), a successful save goes there, closing the form, and the message shows at the bottom.
 * Required fields left empty (and other values the browser refuses) are explained next to the field.
 */
export function ActionForm({
  action,
  children,
  className,
  resetOnSuccess,
  doneHref,
  id,
}: {
  action: (state: State, fd: FormData) => Promise<State>;
  children: ReactNode;
  className?: string;
  resetOnSuccess?: boolean;
  doneHref?: string;
  /** For fields elsewhere on the page that join this form (`form={id}`); with resetOnSuccess, their checkboxes clear too. */
  id?: string;
}) {
  const [state, formAction, pending] = useActionState(action, undefined);
  useEffect(() => {
    if (!id || !resetOnSuccess || !state?.ok) return;
    document.querySelectorAll<HTMLInputElement>(`input[type="checkbox"][form="${CSS.escape(id)}"]`).forEach((el) => (el.checked = false));
  }, [id, resetOnSuccess, state]);
  const [, startTransition] = useTransition();
  // Remount the fields (clearing them) once per successful save.
  const [seen, setSeen] = useState(state);
  const [resetKey, setResetKey] = useState(0);
  if (state !== seen) {
    setSeen(state);
    if (resetOnSuccess && state?.ok) setResetKey((k) => k + 1);
  }

  // An edit form closes after a successful save; its message moves to the bottom of the screen.
  const router = useRouter();
  const toast = useToast();
  useEffect(() => {
    if (!doneHref || !state?.ok) return;
    toast({ message: state.ok, tone: "ok" });
    router.push(doneHref, { scroll: false });
  }, [state, doneHref, router, toast]);

  // After a failed save, outline the field(s) with the problem and move the cursor to the first one.
  const formRef = useRef<HTMLFormElement>(null);
  useEffect(() => {
    const form = formRef.current;
    if (!form || !state?.error || !state.fields?.length) return;
    const targets = invalidTargets(form, state.fields);
    for (const el of targets) {
      el.setAttribute("aria-invalid", "true");
      // Typing or picking a new value clears the outline.
      const clear = () => {
        el.removeAttribute("aria-invalid");
        el.removeEventListener("input", clear);
        el.removeEventListener("change", clear);
      };
      el.addEventListener("input", clear);
      el.addEventListener("change", clear);
    }
    targets[0]?.focus();
    targets[0]?.scrollIntoView?.({ block: "center", behavior: "smooth" });
  }, [state]);

  const { formProps, wrap, clear } = useFieldErrors();

  function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (pending) return;
    clear();
    const fd = new FormData(e.currentTarget, (e.nativeEvent as SubmitEvent).submitter);
    startTransition(() => formAction(fd));
  }

  return (
    // The key comes before the spread: after it, React treats the form's contents as a list and warns about keys.
    <form key={resetKey} ref={formRef} id={id} onSubmit={onSubmit} {...formProps} className={className} aria-busy={pending || undefined}>
      <FormPendingContext.Provider value={pending}>
        <fieldset disabled={pending} className="contents">
          {wrap(children)}
        </fieldset>
      </FormPendingContext.Provider>
      {state?.error && (
        <p role="alert" className={FORM_ERROR}>
          {state.error}
        </p>
      )}
      {state?.ok && !doneHref && (
        <p role="status" className="mt-2 text-sm text-green-800 dark:text-green-400">
          {state.ok}
        </p>
      )}
    </form>
  );
}
