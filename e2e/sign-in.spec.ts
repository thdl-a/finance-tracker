import { expect, test } from "@playwright/test";
import { authFilePath, createAuthFile, removeAuthFile, writeAuthFile } from "../src/auth/core";

const PASSCODE = "e2e passcode 123";

// The rest of the suite runs with no passcode set (development). This file sets one, then removes it.
test.describe("passcode sign-in", () => {
  const file = authFilePath(process.env.E2E_DATA_DIR!);
  test.beforeAll(() => writeAuthFile(file, createAuthFile(PASSCODE, null)));
  test.afterAll(() => removeAuthFile(file));

  test("asks for the passcode, refuses a wrong one, signs in, keeps the page asked for, signs out", async ({ page }) => {
    // The sign-in page shows in place: the address stays the page asked for.
    await page.goto("/bills");
    await expect(page.getByLabel("Passcode")).toBeVisible();
    await expect(page).toHaveURL(/\/bills$/);
    await expect(page.getByRole("link", { name: "Dashboard" })).toHaveCount(0); // no navigation while signed out

    await page.getByLabel("Passcode").fill("not the passcode");
    await page.getByRole("button", { name: "Sign in" }).click();
    await expect(page.getByText("That passcode isn't right.")).toBeVisible();

    await page.getByLabel("Passcode").fill(PASSCODE);
    await page.getByRole("button", { name: "Sign in" }).click();
    await expect(page).toHaveURL(/\/bills$/);

    const session = (await page.context().cookies()).find((c) => c.name === "fin_session");
    expect(session?.httpOnly).toBe(true);
    expect(session?.expires).toBeGreaterThan(Date.now() / 1000 + 80 * 24 * 3600); // "Remember this device"

    await expect(page.getByRole("heading", { name: "Bills & subscriptions" })).toBeVisible();

    await page.getByRole("button", { name: "Sign out" }).first().click();
    await expect(page).toHaveURL(/\/sign-in$/);
    await page.goto("/");
    await expect(page.getByLabel("Passcode")).toBeVisible();
  });
});
