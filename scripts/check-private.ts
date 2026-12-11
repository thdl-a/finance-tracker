/**
 * Stop personal details reaching the public repo. Lists every line of `.private-strings` (gitignored;
 * one string per line, # for comments: your real figures, names, PC or tailnet name, paths) that
 * appears in the given commits: their messages, authors and changes.
 *   npx tsx scripts/check-private.ts <git range>     e.g. origin/main..HEAD
 * Run by the pre-push hook (.githooks/pre-push) and by `npm run deploy`. Exit code 1 on a match.
 */
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";

export function privateStrings(file = ".private-strings"): string[] {
  if (!existsSync(file)) return [];
  return readFileSync(file, "utf8")
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith("#"));
}

/** Which of the strings appear in this text (case-insensitive), with the first line each appears on. */
export function findPrivate(text: string, strings: string[]): { value: string; line: string }[] {
  const lines = text.split("\n");
  const hits: { value: string; line: string }[] = [];
  for (const value of strings) {
    const needle = value.toLowerCase();
    const line = lines.find((l) => l.toLowerCase().includes(needle));
    if (line !== undefined) hits.push({ value, line: line.trim().slice(0, 160) });
  }
  return hits;
}

function main() {
  const range = process.argv[2];
  if (!range) {
    console.error("Usage: npx tsx scripts/check-private.ts <git range>");
    process.exit(2);
  }
  const strings = privateStrings();
  if (strings.length === 0) {
    console.warn("No .private-strings file (or it's empty), so nothing was checked. Add your private details to it, one per line.");
    return;
  }
  const text = execFileSync("git", ["log", "-p", "--format=commit %H%nAuthor: %an <%ae>%n%n%B", range], { encoding: "utf8", maxBuffer: 512 * 1024 * 1024 });
  const hits = findPrivate(text, strings);
  if (hits.length === 0) {
    console.log(`Checked ${range}: none of your ${strings.length} private strings appear.`);
    return;
  }
  console.error(`Private details found in ${range}. Remove them before pushing:`);
  for (const h of hits) console.error(`  "${h.value}"  in: ${h.line}`);
  process.exit(1);
}

if (process.argv[1]?.endsWith("check-private.ts")) main();
