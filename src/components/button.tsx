"use client";

import { createContext, useContext, type ComponentProps } from "react";
import { useFormStatus } from "react-dom";
import { buttonClass, type ButtonSize, type ButtonVariant } from "./button-styles";

/** Set by <ActionForm> while its action runs (it submits by hand, so useFormStatus can't see it). */
export const FormPendingContext = createContext(false);

type ButtonProps = ComponentProps<"button"> & { variant?: ButtonVariant; size?: ButtonSize };

/**
 * A button. Inside a form it shows a spinner and stays disabled while the form is saving, so a
 * double click can't submit twice.
 */
export function Button({ variant = "primary", size = "md", className, children, disabled, type, ...props }: ButtonProps) {
  const inActionForm = useContext(FormPendingContext);
  const { pending: inPlainForm } = useFormStatus();
  const busy = type !== "button" && type !== "reset" && (inActionForm || inPlainForm);
  return (
    <button {...props} type={type} disabled={disabled || busy} aria-busy={busy || undefined} className={buttonClass(variant, size, className)}>
      {busy && <span aria-hidden className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-current border-t-transparent" />}
      {children}
    </button>
  );
}
