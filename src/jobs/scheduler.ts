/**
 * Daily jobs inside the server process (nightly backup; later bank sync). Plain Node, no Next.js imports.
 *
 * A job is due once its local hour has come and it hasn't succeeded yet today (local date), so after a
 * restart or a night the PC was off it catches up at the next check. A failed run is retried an hour
 * later. The scheduler checks once a minute, never runs a job twice at the same time, and never lets an
 * error escape the timer. Per job, DATA_DIR/jobs.json records the last success and the last error.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { z } from "zod";
import { dataDir } from "@/db/env";
import { writeFileAtomic } from "@/profiles/fs-retry";

export interface Job {
  name: string;
  /** Local hour (0-23) from which the job may run each day. */
  hour: number;
  run: () => Promise<void>;
}

const JobStateSchema = z.object({
  /** Local date (YYYY-MM-DD) of the last successful run. */
  lastSuccessDate: z.string().nullable().default(null),
  lastSuccessAt: z.string().nullable().default(null),
  lastError: z.string().nullable().default(null),
  lastErrorAt: z.string().nullable().default(null),
});
export type JobState = z.infer<typeof JobStateSchema>;

const StateFileSchema = z.object({ version: z.literal(1), jobs: z.record(z.string(), JobStateSchema) });
type StateFile = z.infer<typeof StateFileSchema>;

export const TICK_MS = 60_000;
/** After a failed run, wait this long before trying again (rather than every minute all day). */
export const RETRY_AFTER_MS = 60 * 60 * 1000;

const pad = (n: number) => String(n).padStart(2, "0");
/** The local calendar date, YYYY-MM-DD. */
export const localDate = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

/** Should this job run now? Pure: `state` is what jobs.json holds for it (undefined if it never ran). */
export function isDue(job: Pick<Job, "hour">, state: Pick<JobState, "lastSuccessDate" | "lastErrorAt"> | undefined, now: Date): boolean {
  if (now.getHours() < job.hour) return false;
  if (state?.lastSuccessDate === localDate(now)) return false;
  if (state?.lastErrorAt) {
    const since = now.getTime() - Date.parse(state.lastErrorAt);
    if (since >= 0 && since < RETRY_AFTER_MS) return false;
  }
  return true;
}

// ---------------------------------------------------------------- state file

export const jobsFile = (root = dataDir()) => path.join(root, "jobs.json");

/** Every job's state. A missing or unreadable file counts as "never ran" (at worst a job runs again). */
export function readJobsState(root = dataDir()): StateFile {
  try {
    return StateFileSchema.parse(JSON.parse(readFileSync(jobsFile(root), "utf8")));
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== "ENOENT") console.error(`[jobs] Couldn't read ${jobsFile(root)}, starting afresh:`, err);
    return { version: 1, jobs: {} };
  }
}

function updateJobState(name: string, patch: Partial<JobState>, root = dataDir()) {
  const file = readJobsState(root);
  const current = JobStateSchema.parse(file.jobs[name] ?? {});
  file.jobs[name] = { ...current, ...patch };
  writeFileAtomic(jobsFile(root), JSON.stringify(file, null, 2) + "\n");
}

// ---------------------------------------------------------------- scheduler

interface SchedulerState {
  jobs: Map<string, Job>;
  running: Set<string>;
  timer: ReturnType<typeof setInterval> | null;
}

// One scheduler per process, even if this module is loaded more than once (dev reloads, bundles).
const g = globalThis as unknown as { __financeJobs?: SchedulerState };
const sched = (g.__financeJobs ??= { jobs: new Map(), running: new Set(), timer: null });

/** Add a job (or replace one with the same name). Doesn't run anything by itself. */
export function registerJob(job: Job) {
  if (!Number.isInteger(job.hour) || job.hour < 0 || job.hour > 23) throw new Error(`Job "${job.name}": hour must be 0-23.`);
  sched.jobs.set(job.name, job);
}

/** Run one job now, recording the outcome. Never throws; does nothing if the job is already running. */
export async function runJob(job: Job, now = new Date()): Promise<"ok" | "failed" | "busy"> {
  if (sched.running.has(job.name)) return "busy";
  sched.running.add(job.name);
  const started = Date.now();
  // "Now" plus the time the job took: the real time in production, consistent with `now` in tests.
  const finishedAt = () => new Date(now.getTime() + (Date.now() - started)).toISOString();
  try {
    console.log(`[jobs] ${job.name}: starting.`);
    await job.run();
    try {
      updateJobState(job.name, { lastSuccessDate: localDate(now), lastSuccessAt: finishedAt(), lastError: null, lastErrorAt: null });
    } catch (err) {
      console.error(`[jobs] ${job.name}: succeeded, but couldn't record it:`, err);
    }
    console.log(`[jobs] ${job.name}: done in ${((Date.now() - started) / 1000).toFixed(1)} s.`);
    return "ok";
  } catch (err) {
    const message = (err instanceof Error ? err.message : String(err)).slice(0, 500);
    console.error(`[jobs] ${job.name}: failed (retrying in an hour):`, err);
    try {
      updateJobState(job.name, { lastError: message, lastErrorAt: finishedAt() });
    } catch (e) {
      console.error(`[jobs] ${job.name}: couldn't record the failure:`, e);
    }
    return "failed";
  } finally {
    sched.running.delete(job.name);
  }
}

/** One check: start every due job that isn't already running (without waiting for it). */
export function tick(now = new Date()) {
  try {
    const state = readJobsState();
    for (const job of sched.jobs.values()) {
      if (sched.running.has(job.name) || !isDue(job, state.jobs[job.name], now)) continue;
      void runJob(job, now);
    }
  } catch (err) {
    console.error("[jobs] Check failed:", err);
  }
}

/** Start checking once a minute. Safe to call more than once: only the first call starts the timer. */
export function startScheduler() {
  if (sched.timer) return;
  sched.timer = setInterval(tick, TICK_MS);
  sched.timer.unref(); // never keeps the process alive on its own
  const names = [...sched.jobs.values()].map((j) => `${j.name} after ${pad(j.hour)}:00`);
  console.log(`[jobs] Scheduler started${names.length ? `: ${names.join(", ")}` : " (no jobs)"}.`);
}

/** Is the timer running, and which jobs are registered? */
export function schedulerInfo(): { started: boolean; jobs: { name: string; hour: number }[] } {
  return { started: sched.timer !== null, jobs: [...sched.jobs.values()].map(({ name, hour }) => ({ name, hour })) };
}

/** For tests: stop the timer and forget all jobs. */
export function stopScheduler() {
  if (sched.timer) clearInterval(sched.timer);
  sched.timer = null;
  sched.jobs.clear();
}
