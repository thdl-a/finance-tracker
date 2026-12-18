/**
 * Every test opens a new browser, and a profile with a PIN locks without its unlock cookie. This
 * gives each test the cookie for the last-used profile (the one the app opens), signed with its PIN
 * record from the test data folder, as if its PIN had just been entered. core-flow.spec.ts and
 * pins.spec.ts go through the PIN screens themselves.
 */
import { test as base, expect } from "@playwright/test";
import { readFileSync, existsSync } from "node:fs";
import path from "node:path";
import { issueUnlock, PinSchema, UNLOCK_COOKIE } from "../src/auth/pin";

export function unlockCookieFor(baseURL: string, profileName?: string) {
  const file = path.join(process.env.E2E_DATA_DIR!, "profiles.json");
  if (!existsSync(file)) return null;
  const reg = JSON.parse(readFileSync(file, "utf8")) as { profiles: { id: string; name: string; pin?: unknown }[]; lastUsedProfileId: string | null };
  const p = profileName ? reg.profiles.find((x) => x.name === profileName) : (reg.profiles.find((x) => x.id === reg.lastUsedProfileId) ?? reg.profiles[0]);
  if (!p?.pin) return null;
  return { name: UNLOCK_COOKIE, value: issueUnlock(p.id, PinSchema.parse(p.pin)), url: baseURL };
}

export const test = base.extend<{ unlocked: void }>({
  unlocked: [
    async ({ context, baseURL }, use) => {
      const cookie = unlockCookieFor(baseURL!);
      if (cookie) await context.addCookies([cookie]);
      await use();
    },
    { auto: true },
  ],
});

export { expect };
