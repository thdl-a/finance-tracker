"use client";

import { useEffect, useRef } from "react";
import { lockIdleAction } from "@/app/actions/pin";

/** Activity that counts as using the page. */
const EVENTS = ["pointerdown", "pointermove", "keydown", "wheel", "scroll", "touchstart"] as const;
/** How often a page in use tells the server, at most. */
const PING_MS = 60_000;
/** The last use in any tab of this browser: one tab left alone mustn't lock a profile in use in another. */
const SHARED_KEY = "fin_last_used";
const sharedLast = () => {
  try {
    return Number(localStorage.getItem(SHARED_KEY)) || 0;
  } catch {
    return 0;
  }
};

/**
 * Locks the profile after `seconds` without use: no taps, clicks, keys or scrolling. While someone is
 * using the page, it tells the server now and then, which keeps the profile open (the proxy moves the
 * unlock on with each request). A tab left in the background is checked as soon as it's shown again.
 * Use in any tab counts (shared through localStorage), since every tab shares the one unlock.
 */
export function IdleLock({ seconds }: { seconds: number }) {
  const last = useRef(0);
  const pinged = useRef(0);
  const locking = useRef(false);

  useEffect(() => {
    last.current = Date.now();
    pinged.current = Date.now();
    const used = () => {
      const now = Date.now();
      if (now - last.current > 2_000) {
        try {
          localStorage.setItem(SHARED_KEY, String(now));
        } catch {}
      }
      last.current = now;
      if (now - pinged.current > PING_MS) {
        pinged.current = now;
        fetch("/api/keep-alive", { cache: "no-store" }).catch(() => {});
      }
    };
    const check = async () => {
      if (locking.current || Date.now() - Math.max(last.current, sharedLast()) < seconds * 1000) return;
      locking.current = true;
      await lockIdleAction().catch(() => {});
      // A full page load, not router.push: it drops the profile's pages kept in the browser's memory.
      // eslint-disable-next-line @next/next/no-location-assign-relative-destination
      window.location.assign(`/unlock?next=${encodeURIComponent(window.location.pathname + window.location.search)}`);
    };
    for (const e of EVENTS) window.addEventListener(e, used, { passive: true });
    document.addEventListener("visibilitychange", check);
    const timer = window.setInterval(check, 5_000);
    return () => {
      for (const e of EVENTS) window.removeEventListener(e, used);
      document.removeEventListener("visibilitychange", check);
      window.clearInterval(timer);
    };
  }, [seconds]);

  return null;
}
