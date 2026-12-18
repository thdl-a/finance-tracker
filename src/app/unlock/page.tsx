import { Suspense } from "react";
import { connection } from "next/server";
import { redirect } from "next/navigation";
import { listProfiles } from "@/profiles";
import { safeNextPath } from "@/auth/core";
import { requireSession } from "@/server/auth";
import { getActiveProfile, isUnlocked } from "@/server/profile-context";
import { SwitchProfileButton } from "@/components/profile-buttons";
import { Dot } from "@/components/ui";
import { PinForm } from "./pin-form";

export const metadata = { title: "Enter PIN · Finance" };

export default function UnlockPage({ searchParams }: PageProps<"/unlock">) {
  return (
    <div className="mx-auto mt-8 w-full max-w-sm md:mt-24">
      <Suspense fallback={<p className="text-slate-600 dark:text-slate-400">Loading…</p>}>
        <UnlockContent searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

async function UnlockContent({ searchParams }: { searchParams: PageProps<"/unlock">["searchParams"] }) {
  await requireSession();
  await connection();
  const raw = (await searchParams).next;
  const next = safeNextPath(typeof raw === "string" ? raw : null);
  const profile = await getActiveProfile();
  if (!profile) redirect("/profiles?welcome=1");
  if (await isUnlocked(profile)) redirect(next);
  const others = listProfiles().filter((p) => p.id !== profile.id);
  const choosing = !profile.pin;

  return (
    <>
      <h1 className="flex items-center gap-2 text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-100">
        <Dot color={profile.color} />
        <span className="[overflow-wrap:anywhere]">{profile.name}</span>
      </h1>
      <p className="mt-2 text-slate-700 dark:text-slate-300">
        {choosing
          ? "Choose a 4-digit PIN for this profile. You'll enter it to open the profile, so other people using the app can't see it."
          : "Enter this profile's PIN to open it."}
      </p>
      <PinForm profileId={profile.id} choosing={choosing} next={next} />
      {!choosing && (
        <p className="mt-6 text-sm text-slate-600 dark:text-slate-400">
          It locks again after 5 minutes without use. Forgot the PIN? On the computer that runs the app, run{" "}
          <code className="rounded bg-slate-100 px-1 py-0.5 dark:bg-slate-800">npm run profile -- reset-pin &quot;{profile.name}&quot;</code>, then
          choose a new one here.
        </p>
      )}
      {others.length > 0 && (
        <div className="mt-8 border-t border-slate-200 pt-4 dark:border-slate-800">
          <p className="text-sm font-medium text-slate-900 dark:text-slate-100">Not you?</p>
          <ul className="mt-2 grid gap-1">
            {others.map((p) => (
              <li key={p.id}>
                <SwitchProfileButton
                  id={p.id}
                  className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-sm text-slate-700 hover:bg-slate-100 pointer-coarse:min-h-11 dark:text-slate-300 dark:hover:bg-slate-800"
                >
                  <Dot color={p.color} /> {p.name}
                </SwitchProfileButton>
              </li>
            ))}
          </ul>
        </div>
      )}
    </>
  );
}
