import type { Metadata } from "next";
import { ButtonLink } from "@/components/ui";

export const metadata: Metadata = { title: "Page not found · Finance" };

/** Any address the app doesn't have. The menu stays on screen around it. */
export default function NotFound() {
  return (
    <div className="mx-auto mt-8 max-w-lg rounded-xl border border-slate-200 bg-white p-8 text-center md:mt-16 dark:border-slate-800 dark:bg-slate-900">
      <h1 className="text-2xl font-bold tracking-tight">Page not found</h1>
      <p className="mt-2 text-base text-slate-600 dark:text-slate-400">There&apos;s nothing at this address. The link may be old or mistyped. Your data is fine.</p>
      <div className="mt-6 flex justify-center">
        <ButtonLink href="/">Go to your Dashboard</ButtonLink>
      </div>
    </div>
  );
}
