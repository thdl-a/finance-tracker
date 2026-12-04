/** Apply pending migrations to every profile (each gets an automatic restore point first). */
import { loadEnvForScripts } from "./env";

async function main() {
  loadEnvForScripts();
  const { listProfiles, openProfileDb } = await import("@/profiles");
  const { closeAllConnections } = await import("./client");
  const profiles = listProfiles();
  for (const p of profiles) {
    await openProfileDb(p.id); // opening migrates if needed
    console.log(`Migrated profile "${p.name}" (${p.id})`);
  }
  if (profiles.length === 0) console.log("No profiles yet. Create one in the app or with `npm run profile -- create <name>`.");
  await closeAllConnections();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
