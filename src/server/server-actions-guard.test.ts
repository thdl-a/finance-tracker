/**
 * Every Server Function must check the session itself: the proxy alone isn't enough (Next.js docs,
 * "Always verify authentication and authorization inside each Server Function").
 * This scans every "use server" file and fails on an exported action that doesn't call
 * requireSession() or requireProfile() (which calls requireSession first).
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

/** Actions that must work without a session, and why. */
const PUBLIC_ACTIONS = new Set([
  "src/app/sign-in/actions.ts#signOutAction", // only clears the cookie
]);

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) return walk(full);
    return /\.(ts|tsx)$/.test(name) && !/\.test\.tsx?$/.test(name) ? [full] : [];
  });
}

function serverActionFiles(): string[] {
  return walk("src").filter((f) => /^\s*["']use server["'];?/m.test(readFileSync(f, "utf8").split("\n").slice(0, 3).join("\n")));
}

/** Exported async functions and their bodies (up to the next top-level export). */
function exportedActions(source: string): { name: string; body: string }[] {
  const re = /^export async function (\w+)/gm;
  const starts = [...source.matchAll(re)];
  return starts.map((m, i) => ({ name: m[1], body: source.slice(m.index, starts[i + 1]?.index ?? source.length) }));
}

describe("server actions check the session", () => {
  const files = serverActionFiles();

  it("finds the server action files", () => {
    expect(files.length).toBeGreaterThanOrEqual(15);
  });

  it.each(files.map((f) => [f.split(path.sep).join("/")]))("%s", (file) => {
    const unguarded = exportedActions(readFileSync(file, "utf8"))
      .filter((a) => !PUBLIC_ACTIONS.has(`${file}#${a.name}`))
      .filter((a) => !/\b(requireSession|requireProfile)\(/.test(a.body))
      .map((a) => a.name);
    expect(unguarded, `call requireSession() or requireProfile() in these actions`).toEqual([]);
  });

  it("only the sign-in file is public", () => {
    for (const key of PUBLIC_ACTIONS) expect(key.startsWith("src/app/sign-in/")).toBe(true);
  });
});
