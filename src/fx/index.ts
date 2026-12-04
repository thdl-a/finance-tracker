import { createFrankfurterProvider } from "./providers/frankfurter";
import { createOpenExchangeRatesProvider } from "./providers/openexchangerates";
import type { RateProvider } from "./types";

export * from "./types";
export * from "./service";
export { createFrankfurterProvider, createOpenExchangeRatesProvider };

export interface ProvidersFromEnvOptions {
  fetchImpl?: typeof fetch;
  now?: () => Date;
  warn?: (message: string) => void;
}

/** Keyed provider first (if configured), Frankfurter always last as the fallback. */
export function providersFromEnv(
  env: Record<string, string | undefined>,
  opts: ProvidersFromEnvOptions = {},
): RateProvider[] {
  const warn = opts.warn ?? ((m: string) => console.warn(m));
  const common = { fetchImpl: opts.fetchImpl, now: opts.now };
  const frankfurter = createFrankfurterProvider(common);
  const name = (env.FX_PROVIDER ?? "").trim().toLowerCase();
  const key = (env.FX_API_KEY ?? "").trim();

  if (name === "" || name === "frankfurter") return [frankfurter];
  if (name === "openexchangerates") {
    if (!key) {
      warn("FX_PROVIDER=openexchangerates requires FX_API_KEY; using Frankfurter only.");
      return [frankfurter];
    }
    return [createOpenExchangeRatesProvider({ apiKey: key, ...common }), frankfurter];
  }
  warn(`Unknown FX_PROVIDER "${name}"; using Frankfurter only.`);
  return [frankfurter];
}
