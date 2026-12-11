/**
 * Starts the daily jobs in the server process (called from src/instrumentation.ts). Production only,
 * so development, tests and e2e runs never make backups; JOBS_IN_DEV=on runs them under `next dev` too.
 * In production Next calls instrumentation on the first request, which the server scripts make right
 * after starting (/api/health).
 */
import { backupAndPrune, backupSettings } from "@/backup/backup";
import { registerJob, startScheduler } from "./scheduler";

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
  startScheduler();
}
