/** Process-wide FX service for server code: env-configured providers + shared file cache. */
import path from "node:path";
import { dataDir } from "@/db/env";
import { createFileRateStore } from "./file-store";
import { providersFromEnv } from "./index";
import { createFxService, type FxService } from "./service";

const g = globalThis as unknown as { __fxService?: FxService };

export function getFxService(): FxService {
  return (g.__fxService ??= createFxService({
    providers: providersFromEnv(process.env),
    store: createFileRateStore(path.join(dataDir(), "fx-cache.json")),
    // Keyed providers refresh hourly; Frankfurter only changes daily but a cheap hourly check is fine.
    maxAgeMs: 60 * 60 * 1000,
  }));
}
