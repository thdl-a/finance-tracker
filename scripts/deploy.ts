/**
 * Ship main to the home server:  npm run deploy
 * Checks that main is clean, pushed and green in CI and free of private details, then moves the
 * `production` branch to it. The PC checks `production` every 10 minutes and deploys it
 * (scripts/windows/deploy.ps1), checking CI again and rolling back if the new release isn't healthy.
 */
import { execFileSync } from "node:child_process";

const git = (...args: string[]) => execFileSync("git", args, { encoding: "utf8" }).trim();

function stop(message: string): never {
  console.error(`Not deploying: ${message}`);
  process.exit(1);
}

async function ciState(repo: string, sha: string): Promise<"passed" | "pending" | "failed"> {
  const res = await fetch(`https://api.github.com/repos/${repo}/commits/${sha}/check-runs?per_page=100`, {
    headers: { "User-Agent": "finance-deploy", Accept: "application/vnd.github+json" },
  });
  if (!res.ok) stop(`couldn't read CI results from GitHub (${res.status}).`);
  const body = (await res.json()) as { total_count: number; check_runs: { name: string; status: string; conclusion: string | null }[] };
  if (body.total_count === 0) return "pending";
  if (body.check_runs.some((r) => r.status !== "completed")) return "pending";
  const failed = body.check_runs.filter((r) => !["success", "skipped", "neutral"].includes(r.conclusion ?? ""));
  if (failed.length) {
    console.error(`Failed checks: ${failed.map((r) => r.name).join(", ")}`);
    return "failed";
  }
  return "passed";
}

async function main() {
  if (git("rev-parse", "--abbrev-ref", "HEAD") !== "main") stop("switch to main first (git checkout main).");
  if (git("status", "--porcelain", "--untracked-files=no") !== "") stop("there are uncommitted changes.");
  git("fetch", "--quiet", "origin");
  const sha = git("rev-parse", "HEAD");
  if (sha !== git("rev-parse", "origin/main")) stop("main isn't pushed (or is behind GitHub). Push or pull first.");

  const url = git("remote", "get-url", "origin");
  const repo = url.match(/github\.com[:/]([^/]+\/[^/]+?)(\.git)?$/)?.[1];
  if (!repo) stop(`origin isn't a GitHub address (${url}).`);

  const state = await ciState(repo, sha);
  if (state === "pending") stop("CI is still running for this commit. Try again when it's green.");
  if (state === "failed") stop("CI failed for this commit.");

  const hasProduction = git("ls-remote", "--heads", "origin", "production") !== "";
  const range = hasProduction ? `origin/production..${sha}` : sha;
  try {
    execFileSync("npx", ["--no-install", "tsx", "scripts/check-private.ts", range], { stdio: "inherit" });
  } catch {
    stop("private details found (see above).");
  }

  execFileSync("git", ["push", "origin", `${sha}:refs/heads/production`], { stdio: "inherit" });
  console.log(`\nproduction is now ${sha.slice(0, 8)}. The PC deploys it within about 10 minutes.`);
  console.log("Its log: C:\\Finance\\logs\\deploy-<month>.log");
}

main().catch((err) => stop(err instanceof Error ? err.message : String(err)));
