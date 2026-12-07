"use client";

import { useEffect } from "react";

/**
 * Puts the cursor in one field when the page opens (a "Still to add" link opens the edit form at that
 * field). A date is submitted through a hidden input beside its dropdowns, so the first dropdown gets it.
 */
export function FocusField({ name, within }: { name: string; within?: string }) {
  useEffect(() => {
    const root = (within && document.getElementById(within)) || document;
    const el = root.querySelector<HTMLElement>(`[name="${CSS.escape(name)}"]`);
    const target = el instanceof HTMLInputElement && el.type === "hidden" ? el.parentElement?.querySelector<HTMLElement>("select") : el;
    if (!target) return;
    // A field inside a closed "More options" can't take focus until it's open.
    for (let d = target.closest("details"); d; d = d.parentElement?.closest("details") ?? null) d.open = true;
    target.focus();
    target.scrollIntoView?.({ block: "center" });
  }, [name, within]);
  return null;
}
