/**
 * Set or change the app's passcode (run on the computer that runs the app):
 *   npm run passcode              set or change it (asks twice; signs out every device)
 *   npm run passcode -- status    is one set?
 *   npm run passcode -- off       remove it (the app then refuses to open in production)
 * The passcode can also be piped in on one line (used by tests): echo "..." | npm run passcode
 */
import { createInterface } from "node:readline";
import { loadEnvForScripts } from "@/db/env";

function ask(question: string, hidden: boolean): Promise<string> {
  const rl = createInterface({ input: process.stdin, output: process.stdout, terminal: process.stdin.isTTY ?? false });
  if (hidden && process.stdin.isTTY) {
    // Print the question, but not what's typed.
    const w = rl as unknown as { _writeToOutput: (s: string) => void };
    w._writeToOutput = (s) => {
      if (s.startsWith(question) || s === "\r\n" || s === "\n") process.stdout.write(s.startsWith(question) ? question : s);
    };
  }
  return new Promise((resolve) => {
    rl.question(question, (answer) => {
      rl.close();
      if (hidden && process.stdin.isTTY) process.stdout.write("\n");
      resolve(answer);
    });
  });
}

/** Piped input: every line at once (readline would lose the second line between questions). */
async function pipedLines(): Promise<string[]> {
  let text = "";
  for await (const chunk of process.stdin) text += chunk;
  return text.split(/\r?\n/);
}

async function main() {
  loadEnvForScripts();
  const { authFilePath, createAuthFile, passcodeProblem, readAuthFile, removeAuthFile, writeAuthFile } = await import("./core");
  const { dataDir } = await import("@/db/env");
  const file = authFilePath(dataDir());
  const current = readAuthFile(file);
  const cmd = process.argv[2];

  if (cmd === "status") {
    console.log(current ? `A passcode is set (last changed ${current.updatedAt}).` : "No passcode is set.");
    return;
  }
  if (cmd === "off") {
    if (!current) return console.log("No passcode is set.");
    const sure = process.stdin.isTTY ? await ask('Type "remove" to remove the passcode: ', false) : "remove";
    if (sure.trim() !== "remove") return console.log("Kept the passcode.");
    removeAuthFile(file);
    return console.log("Passcode removed. In production the app won't open until a new one is set.");
  }
  if (cmd !== undefined) {
    console.error(`Unknown command "${cmd}". Use no command to set the passcode, or "status" or "off".`);
    process.exitCode = 1;
    return;
  }

  let first: string;
  let second: string;
  if (process.stdin.isTTY) {
    first = await ask(current ? "New passcode: " : "Choose a passcode (8+ characters): ", true);
    const problem = passcodeProblem(first);
    if (problem) {
      console.error(problem);
      process.exitCode = 1;
      return;
    }
    second = await ask("Type it again: ", true);
  } else {
    [first = ""] = await pipedLines();
    second = first;
  }
  if (first !== second) {
    console.error("The two passcodes don't match. Nothing changed.");
    process.exitCode = 1;
    return;
  }
  const problem = passcodeProblem(first);
  if (problem) {
    console.error(problem);
    process.exitCode = 1;
    return;
  }
  writeAuthFile(file, createAuthFile(first, current));
  console.log(current ? "Passcode changed. Every device has been signed out." : "Passcode set. Sign in at the app's address.");
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
