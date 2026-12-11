/**
 * Starts the daily jobs in the server process (called from src/instrumentation.ts). Production only,
 * so development, tests and e2e runs never make backups; JOBS_IN_DEV=on runs them under `next dev` too.
 * In production Next calls instrumentation on the first request, which the server scripts make right
 * after starting (/api/health).
 */
import { backupAndPrune, backupSettings } from "@/backup/backup";
import { listProfiles, openProfileDb } from "@/profiles";
import { isConnected } from "@/simplefin/setup";
import { syncProfile, SyncRefused } from "@/simplefin/sync";
import { registerJob, startScheduler } from "./scheduler";

/** Bank sync for every connected profile. Throws (so the scheduler retries in an hour) if any failed. */
export async function syncAllProfiles(): Promise<void> {
  const failed: string[] = [];
  for (const p of listProfiles()) {
    if (!isConnected(p.id)) continue;
    try {
      const { db } = await openProfileDb(p.id);
      const out = await syncProfile(db, p.id, { trigger: "auto" });
      if (out.ok) console.log(`[bank-sync] ${p.id}: ${out.label}.`);
      else failed.push(`${p.id}: ${out.messages.join(" ")}`);
    } catch (err) {
      if (err instanceof SyncRefused && (err.code === "no_links" || err.code === "not_connected")) continue;
      failed.push(`${p.id}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
  if (failed.length) throw new Error(`Bank sync failed for ${failed.join("; ")}`);
}

/** Local hour of the daily bank sync (SIMPLEFIN_SYNC_HOUR, default 7). */
function syncHour(): number {
  const raw = process.env.SIMPLEFIN_SYNC_HOUR?.trim();
  if (!raw) return 7;
  const n = Number(raw);
  return Number.isInteger(n) && n >= 0 && n <= 23 ? n : 7;
}

export function start() {
  // `next build` may load instrumentation while prerendering: never start jobs there.
  if (process.env.NEXT_PHASE === "phase-production-build") return;
  if (process.env.NODE_ENV !== "production" && process.env.JOBS_IN_DEV !== "on") return;

  const backup = backupSettings();
  if (backup.state === "ok") {
    const { config } = backup;
    registerJob({
      name: "backup",
      hour: config.hour,
      run: async () => {
        const r = await backupAndPrune(config);
        const removed = r.pruned.length ? `; removed ${r.pruned.length} old backup(s)` : "";
        console.log(`[backup] Wrote ${r.file} (${r.profiles.length} profile(s): ${r.profiles.map((p) => `${p.id} ${p.digest}`).join(", ")})${removed}.`);
      },
    });
  } else if (backup.state === "invalid") {
    console.error(`[backup] Nightly backup is off: ${backup.problem}`);
  } else {
    console.log("[backup] Nightly backup is off: set BACKUP_DIR and BACKUP_PASSPHRASE to turn it on.");
  }
  if (process.env.SIMPLEFIN_AUTO_SYNC === "on") {
    registerJob({ name: "bank-sync", hour: syncHour(), run: syncAllProfiles });
  } else {
    console.log("[bank-sync] Daily bank sync is off: set SIMPLEFIN_AUTO_SYNC=on to turn it on.");
  }
  startScheduler();
}
