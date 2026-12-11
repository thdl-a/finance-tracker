import { Suspense } from "react";
import { connection } from "next/server";
import { redirect } from "next/navigation";
import { safeNextPath } from "@/auth/core";
import { hasSession, passcodeIsSet } from "@/server/auth";
import { Button } from "@/components/button";
import { Input } from "@/components/ui";

export const metadata = { title: "Sign in · Finance" };

export default function SignInPage({ searchParams }: PageProps<"/sign-in">) {
  return (
    <div className="mx-auto mt-8 w-full max-w-sm md:mt-24">
      <h1 className="figure text-3xl font-bold tracking-tight text-slate-900 dark:text-slate-100">Finance</h1>
      <Suspense fallback={<p className="mt-6 text-slate-600 dark:text-slate-400">Loading…</p>}>
        <SignInContent searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

async function SignInContent({ searchParams }: { searchParams: PageProps<"/sign-in">["searchParams"] }) {
  await connection();
  const raw = (await searchParams).next;
  const next = safeNextPath(typeof raw === "string" ? raw : null);

  if (!passcodeIsSet()) {
    if (process.env.NODE_ENV !== "production") redirect(next);
    return (
      <div className="mt-6 grid gap-3 text-slate-700 dark:text-slate-300">
        <p className="font-semibold text-slate-900 dark:text-slate-100">Set a passcode to start.</p>
        <p>
          On the computer that runs the app, open a terminal in the app&apos;s folder and run{" "}
          <code className="rounded bg-slate-100 px-1.5 py-0.5 dark:bg-slate-800">npm run passcode</code>. Then reload this page.
        </p>
      </div>
    );
  }
  if (await hasSession()) redirect(next);

  const params = await searchParams;
  const error =
    params.error === "wrong"
      ? "That passcode isn't right."
      : params.error === "wait"
        ? `Too many wrong tries. Wait ${Number(params.seconds) || 30} seconds, then try again.`
        : null;

  return (
    <>
      <p className="mt-2 text-slate-700 dark:text-slate-300">Enter your passcode to open your finances.</p>
      {/* A plain form POST: it works from the sign-in page shown in place of any page, and without JavaScript. */}
      <form method="post" action="/api/sign-in" className="mt-6 grid gap-4">
        <input type="hidden" name="next" value={next} />
        <label className="grid gap-1.5">
          <span className="font-medium text-slate-900 dark:text-slate-100">Passcode</span>
          <Input
            name="passcode"
            type="password"
            autoComplete="current-password"
            required
            autoFocus
            aria-invalid={error ? true : undefined}
            aria-describedby={error ? "sign-in-error" : undefined}
          />
        </label>
        {error && (
          <p id="sign-in-error" role="alert" className="text-sm font-medium text-rose-700 dark:text-rose-400">
            {error}
          </p>
        )}
        <label className="flex items-center gap-2 text-slate-700 dark:text-slate-300">
          <input type="checkbox" name="remember" defaultChecked className="h-4 w-4 accent-blue-600" />
          Remember this device for 90 days
        </label>
        <Button type="submit">Sign in</Button>
      </form>
    </>
  );
}
