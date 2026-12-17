import { Suspense } from "react";
import { listDeletedProfiles, listProfiles, PROFILE_COLORS } from "@/profiles";
import { getActiveProfile } from "@/server/profile-context";
import { requireSession } from "@/server/auth";
import {
  createProfileAction,
  deleteProfileAction,
  duplicateProfileAction,
  purgeProfileAction,
  restoreProfileAction,
  switchProfileAction,
  updateProfileAction,
} from "@/app/actions/profiles";
import { ActionForm } from "@/components/action-form";
import { formatDate, formatDateTime } from "@/core/dates";
import { ConfirmButton } from "@/components/confirm-button";
import { Button, Card, Dot, Input, PageHeader, Select } from "@/components/ui";
import { PageSkeleton } from "@/components/page-skeleton";

export default function ProfilesPage({ searchParams }: PageProps<"/profiles">) {
  return (
    <>
      <PageHeader
        title="Profiles"
        subtitle="A profile holds one person's finances. Most people need just one — add another for a partner, or make a practice copy to try 'what if' changes safely."
      />
      <Suspense fallback={<PageSkeleton />}>
        <ProfilesContent searchParams={searchParams} />
      </Suspense>
    </>
  );
}

const COLOR_LABEL: Record<string, string> = { slate: "Gray", blue: "Blue", green: "Green", amber: "Orange", rose: "Red", violet: "Purple", teal: "Teal" };

function ColorSelect({ defaultValue }: { defaultValue?: string }) {
  return (
    <Select name="color" defaultValue={defaultValue} aria-label="Color">
      {PROFILE_COLORS.map((c) => (
        <option key={c} value={c}>
          {COLOR_LABEL[c] ?? c}
        </option>
      ))}
    </Select>
  );
}

async function ProfilesContent({ searchParams }: { searchParams: PageProps<"/profiles">["searchParams"] }) {
  await requireSession();
  const welcome = (await searchParams).welcome === "1";
  const profiles = listProfiles();
  const deleted = listDeletedProfiles();
  const active = await getActiveProfile();

  return (
    <div className="grid gap-6">
      <Card title={welcome && profiles.length === 0 ? "Welcome — create your first profile" : "New profile"}>
        <ActionForm action={createProfileAction} className="flex flex-wrap items-center gap-2" resetOnSuccess>
          <Input name="name" placeholder="Name, e.g. Alex" required maxLength={60} />
          <Input name="birthYear" type="number" inputMode="numeric" min={1900} max={2100} placeholder="Birth year" aria-label="Birth year" required className="w-32" />
          <ColorSelect />
          <Button type="submit">Create</Button>
          <p className="basis-full text-xs text-slate-500 dark:text-slate-400">Birth year is used for retirement limits (extra savings are allowed from age 50).</p>
        </ActionForm>
      </Card>

      {profiles.length > 0 && (
      <Card title="Your profiles">
        {(

          <ul className="divide-y divide-slate-200 dark:divide-slate-800">
            {profiles.map((p) => (
              <li key={p.id} className="grid gap-3 py-4">
                <div className="flex items-center gap-2">
                  <Dot color={p.color} />
                  <span className="font-medium">{p.name}</span>
                  {active?.id === p.id ? (
                    <span className="rounded bg-slate-100 px-1.5 text-xs text-slate-600 dark:bg-slate-800 dark:text-slate-300">active</span>
                  ) : (
                    <form action={switchProfileAction}>
                      <input type="hidden" name="id" value={p.id} />
                      <Button variant="ghost" className="text-xs">
                        Switch to
                      </Button>
                    </form>
                  )}
                  <span className="ml-auto text-xs text-slate-500 dark:text-slate-400">created {formatDate(p.createdAt.slice(0, 10))}</span>
                </div>
                <details>
                  <summary className="cursor-pointer text-sm text-slate-500 dark:text-slate-400">Edit, make a copy, or delete</summary>
                  <div className="mt-3 grid gap-4 pl-4">
                    <ActionForm action={updateProfileAction} className="flex flex-wrap items-center gap-2">
                      <input type="hidden" name="id" value={p.id} />
                      <Input name="name" defaultValue={p.name} required maxLength={60} aria-label="Name" />
                      <Input name="birthYear" type="number" inputMode="numeric" min={1900} max={2100} defaultValue={p.birthYear ?? ""} placeholder="Birth year" aria-label="Birth year" required className="w-32" />
                      <ColorSelect defaultValue={p.color} />
                      <Button variant="secondary">Save</Button>
                    </ActionForm>
                    <ActionForm action={duplicateProfileAction} className="flex flex-wrap items-center gap-2">
                      <input type="hidden" name="id" value={p.id} />
                      <Input name="name" placeholder={`${p.name} – what if`} required maxLength={60} aria-label="Copy name" />
                      <Button variant="secondary">Duplicate</Button>
                      <span className="text-xs text-slate-500 dark:text-slate-400">Copies all your data so you can try &lsquo;what if&rsquo; changes safely.</span>
                    </ActionForm>
                    <ActionForm action={deleteProfileAction} className="flex flex-wrap items-center gap-2">
                      <input type="hidden" name="id" value={p.id} />
                      <input type="hidden" name="name" value={p.name} />
                      <Input name="confirm" placeholder={`Type "${p.name}" to confirm`} aria-label="Confirm name" />
                      <Button variant="danger">Delete</Button>
                      <span className="text-xs text-slate-500 dark:text-slate-400">Moves to Trash — you can bring it back.</span>
                    </ActionForm>
                  </div>
                </details>
              </li>
            ))}
          </ul>
        )}
      </Card>
      )}

      {deleted.length > 0 && (
        <Card title="Trash">
          <ul className="divide-y divide-slate-200 dark:divide-slate-800">
            {deleted.map((d) => (
              <li key={d.trashId} className="flex flex-wrap items-center gap-2 py-3">
                <Dot color={d.profile.color} />
                <span>{d.profile.name}</span>
                <span className="text-xs text-slate-500 dark:text-slate-400">deleted {formatDateTime(d.deletedAt)}</span>
                <div className="ml-auto flex gap-2">
                  <form action={restoreProfileAction}>
                    <input type="hidden" name="trashId" value={d.trashId} />
                    <Button variant="secondary">Restore</Button>
                  </form>
                  <form action={purgeProfileAction}>
                    <input type="hidden" name="trashId" value={d.trashId} />
                    <ConfirmButton
                      variant="danger"
                      title="Permanently delete — cannot be undone"
                      confirm={`Permanently erase ${d.profile.name}'s data? This cannot be undone.`}
                      typeToConfirm={d.profile.name}
                    >
                      Delete forever
                    </ConfirmButton>
                  </form>
                </div>
              </li>
            ))}
          </ul>
        </Card>
      )}
    </div>
  );
}
