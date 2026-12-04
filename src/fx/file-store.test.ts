import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { createFileRateStore } from "./file-store";

const dir = mkdtempSync(path.join(tmpdir(), "fx-store-"));
afterAll(() => rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }));

describe("file rate store", () => {
  it("persists latest and history across instances", async () => {
    const file = path.join(dir, "fx.json");
    const a = createFileRateStore(file);
    await a.save({ base: "USD", rates: { USD: 1, CAD: 1.4, GBP: 0.8, EUR: 0.9 }, asOf: "2026-12-03T00:00:00Z", provider: "test", fetchedAt: "2026-12-04T10:00:00Z" });
    await a.saveHistory!("CAD", [{ date: "2026-12-01", rate: 1.39 }]);
    const b = createFileRateStore(file);
    expect((await b.latest())?.rates.CAD).toBe(1.4);
    expect(await b.history("CAD", "2026-11-30", "2026-12-31")).toEqual([
      { date: "2026-12-01", rate: 1.39 },
      { date: "2026-12-03", rate: 1.4 },
    ]);
  });
  it("treats a corrupt cache as empty", async () => {
    const file = path.join(dir, "bad.json");
    writeFileSync(file, "{not json");
    expect(await createFileRateStore(file).latest()).toBeNull();
  });
});
