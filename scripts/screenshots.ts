/**
 * Regenerate the README screenshots:  npm run screenshots
 *
 * 1. Creates a throwaway DATA_DIR (never your real ./data).
 * 2. Seeds the fictional demo profile (src/db/seed-demo.ts).
 * 3. Starts `next dev` against it, drives headless Chromium (Playwright) through each page and writes
 *    1440x900 PNGs to docs/screenshots/.
 *
 * Requires the Playwright browser once:  npx playwright install chromium
 * The currency page needs network for live rates; offline it shows whatever renders (cached/empty state).
 */
import { spawn, type ChildProcess } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { chromium } from "@playwright/test";

const PORT = 3290;
const BASE = `http://127.0.0.1:${PORT}`;
const OUT = path.resolve("docs/screenshots");

const SHOTS: { file: string; url: string; scrollTo?: string; phone?: boolean }[] = [
  { file: "dashboard", url: "/" },
  { file: "setup-wizard", url: "/setup?step=cards&screen=1" },
  { file: "setup-review", url: "/setup?step=review" },
  { file: "bills", url: "/bills" },
  { file: "debit-spending", url: "/expenses?tab=debit" },
  { file: "cards", url: "/cards" },
  { file: "cards-rotating", url: "/cards", scrollTo: "Rotating categories" },
  { file: "debt", url: "/debt" },
  { file: "retirement", url: "/retirement" },
  { file: "plan-settings", url: "/plan-settings" },
  { file: "history", url: "/history" },
  { file: "import", url: "/import" },
  { file: "currency", url: "/currency" },
  { file: "dashboard-phone", url: "/", phone: true },
];

async function waitForServer(): Promise<void> {
  for (let i = 0; i < 120; i++) {
    try {
      const res = await fetch(`${BASE}/profiles`);
      if (res.status < 500) return;
    } catch {
      /* not up yet */
    }
    await new Promise((r) => setTimeout(r, 1000));
  }
  throw new Error("Dev server did not start in time");
}

async function main() {
  const dataDir = mkdtempSync(path.join(tmpdir(), "finance-shots-"));
  process.env.DATA_DIR = dataDir;
  process.env.FX_PROVIDER = process.env.FX_PROVIDER ?? "frankfurter";
  mkdirSync(OUT, { recursive: true });

  const { seedDemo } = await import("@/db/seed-demo");
  const { profileId } = await seedDemo();

  const server: ChildProcess = spawn("npx", ["next", "dev", "--hostname", "127.0.0.1", "--port", String(PORT)], {
    env: { ...process.env, DATA_DIR: dataDir },
    stdio: "ignore",
    shell: process.platform === "win32",
  });
  try {
    await waitForServer();
    const browser = await chromium.launch();
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, colorScheme: "light" });
    await context.addCookies([{ name: "profile_id", value: profileId, url: BASE }]);
    const page = await context.newPage();
    const phone = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, colorScheme: "light" });
    await phone.addCookies([{ name: "profile_id", value: profileId, url: BASE }]);
    const phonePage = await phone.newPage();
    for (const s of SHOTS) {
      const page_ = s.phone ? phonePage : page;
      await page_.goto(BASE + s.url, { waitUntil: "networkidle", timeout: 90_000 });
      await page_.addStyleTag({ content: "nextjs-portal { display: none !important; }" });
      if (s.phone) {
        await page_.waitForTimeout(1500);
        const file = path.join(OUT, `${s.file}.png`);
        await page_.screenshot({ path: file });
        console.log(`captured ${path.relative(process.cwd(), file)}`);
        continue;
      }
      await page.goto(BASE + s.url, { waitUntil: "networkidle", timeout: 90_000 });
      // Hide the Next.js dev-mode indicator so it doesn't end up in the images.
      await page.addStyleTag({ content: "nextjs-portal { display: none !important; }" });
      if (s.scrollTo) await page.getByText(s.scrollTo, { exact: true }).first().evaluate((el) => el.scrollIntoView({ block: "start" }));
      if (s.file === "import") {
        const select = page.locator("select").first();
        const label = await select.locator("option", { hasText: "Custom Cash" }).first().textContent();
        if (label) await select.selectOption({ label });
      }
      await page.waitForTimeout(1500); // charts animate in
      const file = path.join(OUT, `${s.file}.png`);
      await page.screenshot({ path: file });
      console.log(`captured ${path.relative(process.cwd(), file)}`);
    }
    await browser.close();
  } finally {
    server.kill();
    rmSync(dataDir, { recursive: true, force: true });
  }
}

main().then(
  () => process.exit(0),
  (err) => {
    console.error(err);
    process.exit(1);
  },
);
