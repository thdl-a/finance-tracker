import { defineConfig } from "@playwright/test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

// Each run uses a fresh, throwaway data folder — never the real ./data.
const dataDir = mkdtempSync(path.join(tmpdir(), "finance-e2e-"));
const port = 3210;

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
    env: { DATA_DIR: dataDir, FX_PROVIDER: "frankfurter" },
  },
});
