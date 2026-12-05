"use client";

import { useEffect } from "react";
import Link from "next/link";

/** Shown instead of a page when something unexpected breaks while loading or saving. */
export default function ErrorPage({ error, retry }: { error: unknown; retry: () => void }) {
  useEffect(() => {
    console.error(error);
  }, [error]);
  return (
    <div className="mx-auto mt-16 max-w-lg rounded-xl border border-slate-200 bg-white p-8 text-center shadow-sm dark:border-slate-800 dark:bg-slate-900">
      <h1 className="text-xl font-semibold">Something went wrong</h1>
      <p className="mt-2 text-base text-slate-600 dark:text-slate-400">
        Your data is safe — nothing was lost. This was probably a one-off; try again. If it keeps happening, the last change can be
        undone from History.
      </p>
      <div className="mt-6 flex justify-center gap-2">
        <button
          onClick={() => retry()}
          className="rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600"
        >
          Try again
        </button>
        <Link href="/" className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-medium hover:bg-slate-50 dark:border-slate-600 dark:hover:bg-slate-800">
          Go to your dashboard
        </Link>
      </div>
    </div>
  );
}
