"use server";

import { revalidatePath } from "next/cache";
import { unstable_rethrow } from "next/navigation";
import { ZodError } from "zod";
import { requireProfile } from "@/server/profile-context";
import { SimplefinError } from "@/simplefin/client";
import { syncProfile, SyncRefused } from "@/simplefin/sync";
import {
  checkChoices,
  connectSimplefin,
  disconnectSimplefin,
  LinkChoice,
  linkableAccounts,
  loadRemote,
  previewChoices,
  saveChoices,
  type LinkPreview,
} from "@/simplefin/setup";

type State = { ok?: string; error?: string } | undefined;
export type PreviewState = { error?: string; preview?: LinkPreview[] } | undefined;

function problem(err: unknown): string {
  unstable_rethrow(err);
  if (err instanceof SimplefinError || err instanceof SyncRefused) return err.message;
  if (err instanceof ZodError) return "Something in the form wasn't valid. Reload the page and try again.";
  console.error("[bank-sync]", err instanceof Error ? err.message : err);
  return "Something went wrong. Try again, and check the server log if it keeps happening.";
}

/** The matching form's rows: r<i>.remote, r<i>.account, r<i>.txns, r<i>.flip, r<i>.from. */
function readChoices(fd: FormData): LinkChoice[] {
  const count = Math.min(Number(fd.get("count")) || 0, 200);
  const out: LinkChoice[] = [];
  for (let i = 0; i < count; i++) {
    const account = String(fd.get(`r${i}.account`) ?? "");
    out.push(
      LinkChoice.parse({
        remoteAccountId: String(fd.get(`r${i}.remote`) ?? ""),
        accountId: account ? Number(account) : null,
        syncTransactions: fd.get(`r${i}.txns`) === "on",
        flipSign: fd.get(`r${i}.flip`) === "on",
        transactionsFrom: String(fd.get(`r${i}.from`) ?? "") || null,
      }),
    );
  }
  return out;
}

export async function connectAction(_: State, fd: FormData): Promise<State> {
  const { profile } = await requireProfile();
  const token = String(fd.get("token") ?? "").trim();
  if (!token) return { error: "Paste the setup token from SimpleFIN Bridge." };
  try {
    await connectSimplefin(profile.id, token);
  } catch (err) {
    return { error: problem(err) };
  }
  revalidatePath("/bank-sync");
  return { ok: "Connected. Now choose which of your accounts each bank account feeds." };
}

export async function previewLinksAction(_: PreviewState, fd: FormData): Promise<PreviewState> {
  const { profile, db } = await requireProfile();
  try {
    const choices = readChoices(fd);
    const [{ set }, options] = await Promise.all([loadRemote(db, profile.id), linkableAccounts(db)]);
    const bad = checkChoices(choices, set, options);
    if (bad) return { error: bad };
    if (!choices.some((c) => c.accountId != null)) return { error: "Choose an account for at least one bank account." };
    return { preview: await previewChoices(db, set, choices, options) };
  } catch (err) {
    return { error: problem(err) };
  }
}

export async function saveLinksAction(_: State, fd: FormData): Promise<State> {
  const { profile, db } = await requireProfile();
  let linked: number;
  try {
    const choices = readChoices(fd);
    const [{ set }, options] = await Promise.all([loadRemote(db, profile.id), linkableAccounts(db)]);
    const bad = checkChoices(choices, set, options);
    if (bad) return { error: bad };
    ({ linked } = await saveChoices(db, choices, options, set));
  } catch (err) {
    return { error: problem(err) };
  }
  revalidatePath("/", "layout");
  if (linked === 0) return { ok: "Saved. No accounts are linked, so nothing will sync." };
  try {
    const out = await syncProfile(db, profile.id, { trigger: "manual" });
    revalidatePath("/", "layout");
    return out.ok ? { ok: `Saved. ${out.label}.` } : { error: `Saved, but the first sync failed: ${out.messages.join(" ")}` };
  } catch (err) {
    return { ok: `Saved. ${problem(err)}` };
  }
}

export async function syncNowAction(): Promise<State> {
  const { profile, db } = await requireProfile();
  try {
    const out = await syncProfile(db, profile.id, { trigger: "manual" });
    revalidatePath("/", "layout");
    if (!out.ok) return { error: out.messages.join(" ") };
    return { ok: out.batchId ? `${out.label}.` : "Synced. Nothing new since the last sync." };
  } catch (err) {
    return { error: problem(err) };
  }
}

export async function disconnectAction(): Promise<State> {
  const { profile, db } = await requireProfile();
  try {
    await disconnectSimplefin(db, profile.id);
  } catch (err) {
    return { error: problem(err) };
  }
  revalidatePath("/", "layout");
  return { ok: "Disconnected. What was already synced stays. To stop SimpleFIN for good, also remove this app's access at bridge.simplefin.org." };
}
