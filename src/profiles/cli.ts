/**
 * Profile management from the terminal:
 *   npm run profile -- list
 *   npm run profile -- create "Name"
 *   npm run profile -- rename <id> "New name"
 *   npm run profile -- delete <id>          (moves to trash)
 *   npm run profile -- trash                (list deleted)
 *   npm run profile -- restore <trashId>
 *   npm run profile -- purge <trashId>      (erase a deleted profile for good)
 *   npm run profile -- fingerprint [<id>]   (integrity check + row counts, to compare two copies)
 *   npm run profile -- snapshot <id> "label"
 *   npm run profile -- snapshots <id>
 *   npm run profile -- reset-pin <id or name>   (forgotten PIN: the next person to open it chooses a new one)
 */
import { loadEnvForScripts } from "@/db/env";

/** A profile for the terminal: never its PIN record (hash and signing secret). */
const show = <T extends { pin?: unknown }>(p: T) => {
  const { pin, ...rest } = p;
  return { ...rest, pin: pin ? "set" : "none" };
};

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
      console.log(show(await p.createProfile({ name: a })));
      break;
    case "rename":
      console.log(show(p.updateProfile(a, { name: b })));
      break;
    case "delete":
      {
        const d = await p.deleteProfile(a);
        console.log({ ...d, profile: show(d.profile) });
      }
      break;
    case "trash":
      console.table(p.listDeletedProfiles().map((d) => ({ trashId: d.trashId, name: d.profile.name, deletedAt: d.deletedAt })));
      break;
    case "restore":
      console.log(show(p.restoreDeletedProfile(a)));
      break;
    case "purge":
      p.purgeDeletedProfile(a);
      console.log(`Erased ${a} for good.`);
      break;
    case "fingerprint": {
      const { fingerprint } = await import("./fingerprint");
      const ids = a ? [a] : p.listProfiles().map((x) => x.id);
      for (const id of ids) {
        const f = await fingerprint((await p.openProfileDb(id)).client);
        console.log(`${p.getProfile(id).name} (${id})  digest ${f.digest}  integrity ${f.integrity}  latest balances ${f.latestBalancesCents}`);
        if (b === "--tables") console.table(f.tables);
        if (f.integrity !== "ok") process.exitCode = 1;
      }
      break;
    }
    case "reset-pin": {
      const target = p.listProfiles().find((x) => x.id === a || x.name.toLowerCase() === (a ?? "").toLowerCase());
      if (!target) {
        console.error(`No profile "${a}". Run: npm run profile -- list`);
        process.exitCode = 1;
        break;
      }
      p.resetProfilePin(target.id);
      console.log(`Reset the PIN for ${target.name}. The next person to open it chooses a new one.`);
      break;
    }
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
