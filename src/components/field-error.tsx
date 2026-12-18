"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useState, type FormEvent, type ReactNode } from "react";
import { fieldProblem } from "./field-problem";

/** A control that stopped the form from saving. `id` is the <Field> it sits in; null when it isn't in one. */
interface Problem {
  key: string;
  id: string | null;
  label: string;
  message: string;
}

const ProblemsContext = createContext<Problem[]>([]);

type Control = HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;
const isControl = (t: EventTarget | null): t is Control => t instanceof HTMLInputElement || t instanceof HTMLSelectElement || t instanceof HTMLTextAreaElement;

/** The control's field: its <Field>, else its group (a DateField's three dropdowns, a row of radio buttons), else itself. */
function fieldOf(el: Control): { key: string; id: string | null; label: string } {
  const field = el.closest<HTMLElement>("[data-field]");
  if (field) return { key: field.dataset.field!, id: field.dataset.field!, label: "" };
  const date = el.closest('[role="group"][aria-labelledby]');
  const groupName =
    el.type === "radio"
      ? el.closest("fieldset")?.querySelector(":scope > legend")?.textContent
      : date?.querySelector(':scope > input[type="hidden"]')
        ? document.getElementById(date.getAttribute("aria-labelledby")!)?.textContent
        : null;
  const label = groupName || el.getAttribute("aria-label") || el.labels?.[0]?.querySelector("span")?.textContent || el.labels?.[0]?.textContent || el.name;
  return { key: groupName || el.name || label, id: null, label: label.trim() };
}

const controls = (form: HTMLFormElement) => [...form.elements].filter(isControl);

/**
 * Shows a form's missing or wrong values next to their fields, instead of the browser's own bubble.
 * Spread `formProps` on the <form> and wrap the fields in `wrap`. The browser still does the checking
 * (`required`, `min`, …), so nothing can be saved past it, and without JavaScript its bubble shows as usual.
 */
export function useFieldErrors() {
  const [problems, setProblems] = useState<Problem[]>([]);

  const onInvalidCapture = useCallback((e: FormEvent<HTMLFormElement>) => {
    const el = e.target;
    if (!isControl(el)) return;
    e.preventDefault(); // no bubble
    const { key, id, label } = fieldOf(el);
    const isDate = id == null && el instanceof HTMLSelectElement && !!el.closest('[role="group"]')?.querySelector(':scope > input[type="hidden"]');
    const message = fieldProblem(el.validity, { tag: el instanceof HTMLSelectElement && !isDate ? "select" : "input", type: isDate ? "date" : el.type, min: el.getAttribute("min"), max: el.getAttribute("max"), native: el.validationMessage });
    el.setAttribute("aria-invalid", "true");
    // A half-picked date already says which part is missing, right under it (see DateField).
    const halfDate = id == null && [...(el.closest('[role="group"]')?.querySelectorAll("select") ?? [])].some((s) => s.validity.customError);
    if (!halfDate) setProblems((prev) => (prev.some((p) => p.key === key) ? prev.map((p) => (p.key === key ? { key, id, label, message } : p)) : [...prev, { key, id, label, message }]));
    // The browser asks about every wrong control in order: the first one gets the cursor, opened up if it's folded away.
    if (controls(e.currentTarget).find((c) => c.willValidate && !c.validity.valid) !== el) return;
    for (let d = el.closest("details:not([open])"); d; d = d.parentElement?.closest("details:not([open])") ?? null) (d as HTMLDetailsElement).open = true;
    el.focus();
    el.scrollIntoView?.({ block: "center" });
  }, []);

  /** Typing or picking a value clears that field's message. */
  const onInput = useCallback((e: FormEvent<HTMLFormElement>) => {
    const el = e.target;
    if (!isControl(el)) return;
    const { key } = fieldOf(el);
    for (const c of controls(e.currentTarget)) if (c === el || (c.getAttribute("aria-invalid") === "true" && fieldOf(c).key === key)) c.removeAttribute("aria-invalid");
    setProblems((prev) => (prev.some((p) => p.key === key) ? prev.filter((p) => p.key !== key) : prev));
  }, []);

  const clear = useCallback(() => setProblems((prev) => (prev.length ? [] : prev)), []);
  const formProps = useMemo(() => ({ onInvalidCapture, onInput }), [onInvalidCapture, onInput]);
  const loose = problems.filter((p) => p.id == null);
  const wrap = (children: ReactNode) => (
    <ProblemsContext.Provider value={problems}>
      {children}
      {/* Controls outside a <Field> have no place of their own for a message. */}
      {loose.length > 0 && (
        <p role="alert" className={FORM_ERROR}>
          {loose.map((p) => `${p.label}: ${p.message[0].toLowerCase()}${p.message.slice(1)}`).join(" ")}
        </p>
      )}
    </ProblemsContext.Provider>
  );
  return { formProps, wrap, clear };
}

export const FORM_ERROR = "mt-2 rounded-lg border border-rose-300 bg-rose-50 px-3 py-2 text-sm text-rose-800 dark:border-rose-800 dark:bg-rose-950 dark:text-rose-200";

/** The message under a <Field>, when its value stopped the form from saving. Screen readers hear it with the field. */
export function FieldError({ id }: { id: string }) {
  const message = useContext(ProblemsContext).find((p) => p.id === id)?.message;
  const errorId = `${id}-error`;
  useEffect(() => {
    if (!message) return;
    const control = document.querySelector(`[data-field="${CSS.escape(id)}"]`)?.querySelector('[aria-invalid="true"]');
    control?.setAttribute("aria-describedby", errorId);
    return () => control?.removeAttribute("aria-describedby");
  }, [id, errorId, message]);
  if (!message) return null;
  return (
    <span id={errorId} className="text-sm font-medium text-rose-700 dark:text-rose-300">
      {message}
    </span>
  );
}
