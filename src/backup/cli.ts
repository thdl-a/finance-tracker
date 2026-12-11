/**
 * Encrypted backups from the terminal (settings in .env.local: BACKUP_DIR, BACKUP_PASSPHRASE):
 *   npm run backup                                   back up every profile now, then remove old backups
 *   npm run backup:restore -- <file> <empty folder>  restore a backup into a new folder
 * Restoring uses BACKUP_PASSPHRASE if it is set; otherwise it asks for the passphrase (hidden), or
 * reads one line from stdin when piped. It never writes into the data folder in use.
 */
import { createInterface } from "node:readline";
import path from "node:path";
import { loadEnvForScripts } from "@/db/env";

function askHidden(question: string): Promise<string> {
  const rl = createInterface({ input: process.stdin, output: process.stdout, terminal: true });
  // Print the question, but not what's typed.
  const w = rl as unknown as { _writeToOutput: (s: string) => void };
  w._writeToOutput = (s) => {
    if (s.startsWith(question) || s === "\r\n" || s === "\n") process.stdout.write(s.startsWith(question) ? question : s);
  };
  return new Promise((resolve) => {
    rl.question(question, (answer) => {
      rl.close();
      process.stdout.write("\n");
      resolve(answer);
    });
  });
}

/** Piped input: the first line. */
async function firstPipedLine(): Promise<string> {
  let text = "";
  for await (const chunk of process.stdin) text += chunk;
  return text.split(/\r?\n/)[0] ?? "";
}

async function passphrase(): Promise<string> {
  if (process.env.BACKUP_PASSPHRASE) return process.env.BACKUP_PASSPHRASE;
  return process.stdin.isTTY ? askHidden("Backup passphrase: ") : firstPipedLine();
}

/** npm runs scripts from the project folder; resolve paths from where the command was typed. */
const fromShell = (p: string) => path.resolve(process.env.INIT_CWD ?? process.cwd(), p);

async function main() {
  loadEnvForScripts();
  const b = await import("./backup");
  const { closeAllConnections } = await import("@/db/client");
  const [cmd, a, c] = process.argv.slice(2);
  try {
    if (cmd === undefined) {
      const settings = b.backupSettings();
      if (settings.state !== "ok") {
        console.error(settings.state === "off" ? "Backups aren't set up: set BACKUP_DIR and BACKUP_PASSPHRASE in .env.local." : settings.problem);
        process.exitCode = 1;
        return;
      }
      const r = await b.backupAndPrune(settings.config);
      console.log(`Backed up ${r.profiles.length} profile(s) to ${r.file} (${Math.max(1, Math.round(r.sizeBytes / 1024))} KB). It was read back and checked.`);
      for (const p of r.profiles) console.log(`  ${p.name} (${p.id})  digest ${p.digest}  integrity ${p.integrity}`);
      if (r.pruned.length) console.log(`Removed ${r.pruned.length} old backup(s).`);
      const status = b.readBackupStatus();
      if (status.lastError) console.error(status.lastError);
    } else if (cmd === "restore") {
      if (!a || !c) {
        console.error("Usage: npm run backup:restore -- <backup file> <new empty folder>");
        process.exitCode = 1;
        return;
      }
      const r = await b.restoreBackup({ file: fromShell(a), passphrase: await passphrase(), targetDir: fromShell(c) });
      console.log(`Restored the backup from ${new Date(r.createdAt).toLocaleString()} into ${r.targetDir}. Checksums and fingerprints match.`);
      for (const p of r.profiles) console.log(`  ${p.name} (${p.id})  digest ${p.digest}  integrity ${p.integrity}`);
      console.log("Compare with the live data: npm run profile -- fingerprint (same digests = same data).");
    } else {
      console.error(`Unknown command "${cmd}". Use no command to back up now, or "restore <file> <folder>".`);
      process.exitCode = 1;
    }
  } finally {
    await closeAllConnections();
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
