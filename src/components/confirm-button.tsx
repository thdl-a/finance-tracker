"use client";

import type { ComponentProps, MouseEvent } from "react";
import { Button } from "./button";

/**
 * A submit button that asks first. `confirm` is the plain-English question; with `typeToConfirm`
 * the user must type that word (e.g. the profile's name) for actions that can't be undone.
 */
export function ConfirmButton({
  confirm,
  typeToConfirm,
  onClick,
  ...props
}: ComponentProps<typeof Button> & { confirm: string; typeToConfirm?: string }) {
  function ask(e: MouseEvent<HTMLButtonElement>) {
    const ok = typeToConfirm
      ? window.prompt(`${confirm}\n\nType ${typeToConfirm} to confirm.`)?.trim() === typeToConfirm
      : window.confirm(confirm);
    if (!ok) {
      e.preventDefault();
      return;
    }
    onClick?.(e);
  }
  return <Button {...props} onClick={ask} />;
}
