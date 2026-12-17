import { expect, test } from "@playwright/test";

// Smoke: every screen renders without a server error. Runs after core-flow created a profile.
for (const [path, heading] of [
  ["/import", /Import/],
  ["/", /Dashboard/],
  ["/?view=month", /Dashboard/],
  ["/plan-settings", /How your plan works/],
  ["/overview", /Dashboard/], // merged into the Dashboard: redirects there
  ["/expenses", /Spending/],
  ["/expenses?tab=limits", /Spending/],
  ["/setup?step=housing", /Setup/],
  ["/setup?step=review", /Setup/],
  ["/cards", /Cards/],
  ["/debt", /Debt/],
  ["/retirement", /Retirement/],
  ["/cards/lookup", /card/i],
  ["/currency", /Currency/],
  ["/history", /History/],
  ["/balances", /Accounts/],
  ["/balances?edit=1", /Update balances/],
  ["/profiles", /Profiles/],
] as const) {
  test(`renders ${path}`, async ({ page }) => {
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    const res = await page.goto(path);
    expect(res?.status()).toBeLessThan(400);
    await expect(page.getByRole("heading", { level: 1 }).filter({ hasText: heading })).toBeVisible();
    expect(errors).toEqual([]);
  });
}
