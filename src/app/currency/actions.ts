"use server";

import path from "node:path";
import { refresh } from "next/cache";
import { dataDir } from "@/db/env";
import { createFileRateStore } from "@/fx/file-store";
import { providersFromEnv } from "@/fx";
import { createFxService } from "@/fx/service";
import { requireSession } from "@/server/auth";

type State = { error?: string; ok?: string } | undefined;

/** Forces a provider fetch: same providers and file cache as getFxService(), but with a zero max age. */
export async function refreshRatesAction(): Promise<State> {
  await requireSession();
  const forced = createFxService({
    providers: providersFromEnv(process.env),
    store: createFileRateStore(path.join(dataDir(), "fx-cache.json")),
    maxAgeMs: 0,
  });
  try {
    const q = await forced.getLatest();
    if (q.stale) return { error: `Could not reach the rate provider; still showing last saved rates.${q.error ? ` (${q.error})` : ""}` };
    refresh();
    return { ok: "Rates updated." };
  } catch (e) {
    return { error: e instanceof Error ? e.message : "Could not refresh rates." };
  }
}
