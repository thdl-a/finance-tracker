import { defineConfig } from "@playwright/test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

// Each run uses a fresh, throwaway data folder — never the real ./data.
// The config is evaluated again in every worker: create the folder once, in the main process, and
// pass it on through the environment (workers inherit it). Tests that put files in it (e.g. a
// passcode) read it from E2E_DATA_DIR too.
const dataDir = (process.env.E2E_DATA_DIR ??= mkdtempSync(path.join(tmpdir(), "finance-e2e-")));
const port = 3210;
export const FAKE_SIMPLEFIN_PORT = 3219;

export default defineConfig({
  testDir: "e2e",
  timeout: 60_000,
  workers: 1,
  use: { baseURL: `http://127.0.0.1:${port}`, trace: "retain-on-failure" },
  webServer: {
    command: `npx next dev --hostname 127.0.0.1 --port ${port}`,
    url: `http://127.0.0.1:${port}/profiles`,
    timeout: 120_000,
    reuseExistingServer: false,
    // The bank-sync spec runs a fake SimpleFIN server on this loopback port (never the real one).
    env: { DATA_DIR: dataDir, FX_PROVIDER: "frankfurter", SIMPLEFIN_ALLOW_HOST: `127.0.0.1:${FAKE_SIMPLEFIN_PORT}` },
  },
});
