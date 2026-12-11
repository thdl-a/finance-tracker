import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { schedulerInfo, stopScheduler } from "./scheduler";
import { start } from "./start";

const BACKUP = { BACKUP_DIR: path.resolve(tmpdir(), "finance-start-backups"), BACKUP_PASSPHRASE: "orbit lantern meadow 42", DATA_DIR: path.resolve(tmpdir(), "finance-start-data") };

function env(vars: Record<string, string>) {
  for (const [k, v] of Object.entries(vars)) vi.stubEnv(k, v);
}

describe("starting the daily jobs", () => {
  afterEach(() => {
    stopScheduler();
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });
  const quiet = () => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    vi.spyOn(console, "error").mockImplementation(() => {});
  };

  it("with SIMPLEFIN_AUTO_SYNC=on, schedules the daily bank sync too", () => {
    quiet();
    env({ ...BACKUP, NODE_ENV: "production", NEXT_PHASE: "", BACKUP_HOUR: "3", SIMPLEFIN_AUTO_SYNC: "on", SIMPLEFIN_SYNC_HOUR: "" });
    start();
    expect(schedulerInfo().jobs).toEqual([
      { name: "backup", hour: 3 },
      { name: "bank-sync", hour: 7 },
    ]);
  });

  it("does nothing outside production (development, tests, e2e)", () => {
    env({ ...BACKUP, NODE_ENV: "development", JOBS_IN_DEV: "" });
    start();
    expect(schedulerInfo()).toEqual({ started: false, jobs: [] });
  });

  it("does nothing while `next build` loads it", () => {
    env({ ...BACKUP, NODE_ENV: "production", NEXT_PHASE: "phase-production-build" });
    start();
    expect(schedulerInfo()).toEqual({ started: false, jobs: [] });
  });

  it("in production, schedules the backup when it's set up", () => {
    quiet();
    env({ ...BACKUP, NODE_ENV: "production", NEXT_PHASE: "", BACKUP_HOUR: "3" });
    start();
    start(); // a second call changes nothing
    expect(schedulerInfo()).toEqual({ started: true, jobs: [{ name: "backup", hour: 3 }] });
  });

  it("in production without backup settings, runs the scheduler with no backup job", () => {
    quiet();
    env({ NODE_ENV: "production", NEXT_PHASE: "", BACKUP_DIR: "", BACKUP_PASSPHRASE: "", DATA_DIR: BACKUP.DATA_DIR });
    start();
    expect(schedulerInfo()).toEqual({ started: true, jobs: [] });
  });

  it("JOBS_IN_DEV=on runs them under next dev too", () => {
    quiet();
    env({ ...BACKUP, NODE_ENV: "development", JOBS_IN_DEV: "on", NEXT_PHASE: "" });
    start();
    expect(schedulerInfo().jobs).toEqual([{ name: "backup", hour: 2 }]);
  });
});
