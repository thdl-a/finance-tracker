"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";

/** Re-renders the server data periodically while the page is open (the service caches for 1h, so this is cheap). */
export function AutoRefresh({ everyMs = 15 * 60 * 1000 }: { everyMs?: number }) {
  const router = useRouter();
  useEffect(() => {
    const id = setInterval(() => {
      if (document.visibilityState === "visible") router.refresh();
    }, everyMs);
    return () => clearInterval(id);
  }, [router, everyMs]);
  return null;
}
