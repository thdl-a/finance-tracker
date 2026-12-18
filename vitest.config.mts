import { defineConfig } from "vitest/config";
import path from "node:path";

export default defineConfig({
  resolve: { alias: { "@": path.resolve(import.meta.dirname, "src") } },
  test: { include: ["src/**/*.test.ts", "scripts/**/*.test.ts"], exclude: ["e2e/**", "node_modules/**"], environment: "node", testTimeout: 20_000 }, // the Windows CI runner can take over 5 s
});
