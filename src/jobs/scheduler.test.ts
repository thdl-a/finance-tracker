import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { isDue, jobsFile, localDate, readJobsState, registerJob, RETRY_AFTER_MS, runJob, stopScheduler, tick } from "./scheduler";

// Local times (the job hour is the server's local hour), so these hold in any time zone.
const at = (d: number, h: number, m = 0) => new Date(2026, 11, d, h, m);
const job = { hour: 2 };

describe("isDue", () => {
  it("not before the hour", () => {
    expect(isDue(job, undefined, at(10, 1, 59))).toBe(false);
    expect(isDue(job, { lastSuccessDate: "2026-12-09", lastErrorAt: null }, at(10, 0, 30))).toBe(false);
  });
  it("from the hour on, when it never ran or last succeeded on an earlier day", () => {
    expect(isDue(job, undefined, at(10, 2, 0))).toBe(true);
    expect(isDue(job, { lastSuccessDate: "2026-12-09", lastErrorAt: null }, at(10, 2, 1))).toBe(true);
  });
  it("catches up later in the day after a missed night or a restart", () => {
    expect(isDue(job, { lastSuccessDate: "2026-12-07", lastErrorAt: null }, at(10, 15, 30))).toBe(true);
    expect(isDue(job, { lastSuccessDate: "2026-12-09", lastErrorAt: null }, at(10, 23, 59))).toBe(true);
  });
  it("not again on a day it already succeeded", () => {
    expect(isDue(job, { lastSuccessDate: "2026-12-10", lastErrorAt: null }, at(10, 2, 1))).toBe(false);
    expect(isDue(job, { lastSuccessDate: "2026-12-10", lastErrorAt: null }, at(10, 23, 59))).toBe(false);
  });
  it("after a failure, waits an hour before trying again", () => {
    const failed = at(10, 2, 0);
    const state = { lastSuccessDate: "2026-12-09", lastErrorAt: failed.toISOString() };
    expect(isDue(job, state, new Date(failed.getTime() + RETRY_AFTER_MS - 60_000))).toBe(false);
    expect(isDue(job, state, new Date(failed.getTime() + RETRY_AFTER_MS))).toBe(true);
  });
  it("an hour of 0 runs right after midnight", () => {
    expect(isDue({ hour: 0 }, { lastSuccessDate: "2026-12-09", lastErrorAt: null }, at(10, 0, 0))).toBe(true);
  });
  it("uses the local date", () => {
    expect(localDate(at(1, 0, 5))).toBe("2026-12-01");
    expect(localDate(new Date(2027, 0, 1, 23, 59))).toBe("2027-01-01");
  });
});

describe("running jobs", () => {
  let dir: string;
  beforeAll(() => {
    dir = mkdtempSync(path.join(tmpdir(), "finance-jobs-"));
    process.env.DATA_DIR = dir;
  });
  afterEach(() => {
    stopScheduler();
    vi.restoreAllMocks();
  });
  afterAll(() => rmSync(dir, { recursive: true, force: true }));
  const quiet = () => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    vi.spyOn(console, "error").mockImplementation(() => {});
  };

  it("records a success with the local date, then a failure without losing it", async () => {
    quiet();
    expect(await runJob({ name: "a", hour: 2, run: async () => {} }, at(10, 2, 0))).toBe("ok");
    expect(readJobsState().jobs.a).toMatchObject({ lastSuccessDate: "2026-12-10", lastError: null, lastErrorAt: null });
    expect(await runJob({ name: "a", hour: 2, run: async () => Promise.reject(new Error("disk full")) }, at(11, 2, 0))).toBe("failed");
    expect(readJobsState().jobs.a).toMatchObject({ lastSuccessDate: "2026-12-10", lastError: "disk full" });
    expect(readJobsState().jobs.a.lastErrorAt).not.toBeNull();
  });

  it("never runs a job twice at the same time", async () => {
    quiet();
    let release!: () => void;
    const run = vi.fn(() => new Promise<void>((r) => (release = r)));
    const first = runJob({ name: "slow", hour: 0, run });
    expect(await runJob({ name: "slow", hour: 0, run })).toBe("busy");
    release();
    expect(await first).toBe("ok");
    expect(run).toHaveBeenCalledTimes(1);
  });

  it("a tick starts due jobs only, and errors never escape it", async () => {
    quiet();
    const due = vi.fn(async () => {});
    const later = vi.fn(async () => {});
    const broken = vi.fn(() => {
      throw new Error("boom");
    });
    registerJob({ name: "due", hour: 2, run: due });
    registerJob({ name: "later", hour: 23, run: later });
    registerJob({ name: "broken", hour: 2, run: broken as unknown as () => Promise<void> });
    expect(() => tick(at(12, 3, 0))).not.toThrow();
    await vi.waitFor(() => expect(readJobsState().jobs.broken?.lastError).toBe("boom"));
    await vi.waitFor(() => expect(readJobsState().jobs.due?.lastSuccessDate).toBe("2026-12-12"));
    expect(due).toHaveBeenCalledTimes(1);
    expect(later).not.toHaveBeenCalled();

    // Same day again: done already; the broken one waits an hour.
    tick(at(12, 3, 1));
    await new Promise((r) => setTimeout(r, 20));
    expect(due).toHaveBeenCalledTimes(1);
    expect(broken).toHaveBeenCalledTimes(1);
  });

  it("an unreadable jobs.json counts as never ran", () => {
    quiet();
    writeFileSync(jobsFile(), "{ not json");
    expect(readJobsState()).toEqual({ version: 1, jobs: {} });
  });

  it("refuses an hour outside 0-23", () => {
    expect(() => registerJob({ name: "x", hour: 24, run: async () => {} })).toThrow(/0-23/);
  });
});
