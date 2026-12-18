"use client";

import { useTransition, type ReactNode } from "react";
import { switchProfileAction } from "@/app/actions/profiles";
import { lockAction } from "@/app/actions/pin";

/**
 * Switching profile and locking end with a full page load, not a client navigation: Next keeps pages
 * already visited in the browser's memory (hidden), and those would still hold the profile just left.
 */
function go(href: string) {
  window.location.assign(href);
}

export function SwitchProfileButton({ id, className, children }: { id: string; className?: string; children: ReactNode }) {
  const [pending, start] = useTransition();
  return (
    <button
      type="button"
      disabled={pending}
      className={className}
      onClick={() =>
        start(async () => {
          const fd = new FormData();
          fd.set("id", id);
          go(await switchProfileAction(fd));
        })
      }
    >
      {children}
    </button>
  );
}

export function LockButton({ className, title, children }: { className?: string; title?: string; children: ReactNode }) {
  const [pending, start] = useTransition();
  return (
    <button type="button" disabled={pending} title={title} className={className} onClick={() => start(async () => go(await lockAction()))}>
      {children}
    </button>
  );
}
