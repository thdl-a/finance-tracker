/**
 * Profile management from the terminal:
 *   npm run profile -- list
 *   npm run profile -- create "Name"
 *   npm run profile -- rename <id> "New name"
 *   npm run profile -- delete <id>          (moves to trash)
 *   npm run profile -- trash                (list deleted)
 *   npm run profile -- restore <trashId>
 *   npm run profile -- snapshot <id> "label"
 *   npm run profile -- snapshots <id>
 */
import { loadEnvForScripts } from "@/db/env";

async function main() {
  loadEnvForScripts();
  const p = await import("@/profiles");
  const { closeAllConnections } = await import("@/db/client");
  const [cmd, a, b] = process.argv.slice(2);
  switch (cmd) {
    case "list":
    case undefined:
      console.table(p.listProfiles().map(({ id, name, color, createdAt }) => ({ id, name, color, createdAt })));
      break;
    case "create":
      console.log(await p.createProfile({ name: a }));
      break;
    case "rename":
      console.log(p.updateProfile(a, { name: b }));
      break;
    case "delete":
      console.log(await p.deleteProfile(a));
      break;
    case "trash":
      console.table(p.listDeletedProfiles().map((d) => ({ trashId: d.trashId, name: d.profile.name, deletedAt: d.deletedAt })));
      break;
    case "restore":
      console.log(p.restoreDeletedProfile(a));
      break;
    case "snapshot":
      console.log(await p.createRestorePoint(a, b ?? "manual"));
      break;
    case "snapshots":
      console.table(p.listRestorePoints(a));
      break;
    default:
      console.error(`Unknown command "${cmd}".`);
      process.exitCode = 1;
  }
  await closeAllConnections();
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
