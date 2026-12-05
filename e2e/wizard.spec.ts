import { expect, test } from "@playwright/test";

// Runs last (alphabetical): the profile already has income, a checking account, cards and bills.
test("setup: edit an account's minimum balance, skip a step, review, then see the plan", async ({ page }) => {
  await page.goto("/setup?step=accounts");
  await expect(page.getByText(/Step 1 of 8/)).toBeVisible();
  await page.getByRole("link", { name: "Edit TD Checking" }).click();
  await expect(page).toHaveURL(/edit=/);
  await page.getByLabel("Minimum balance to avoid fees").fill("250");
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByText("Account saved.")).toBeVisible();

  await page.goto("/setup?step=loans");
  await page.getByRole("button", { name: "Skip, doesn't apply" }).click();
  await expect(page).toHaveURL(/step=retirement/);

  await page.goto("/setup?step=review");
  const loans = page.locator("section", { has: page.getByRole("heading", { name: "Loans" }) });
  await expect(loans).toContainText("Doesn't apply");
  await page.getByRole("link", { name: "See my plan →" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Your plan" })).toBeVisible();
  await expect(page.getByText(/Checking cushion:/)).toBeVisible();
});

test("phone: the menu button opens and closes the navigation", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 800 });
  await page.goto("/");
  const menu = page.getByRole("button", { name: "Menu" });
  await expect(menu).toHaveAttribute("aria-expanded", "false");
  await menu.click();
  await expect(menu).toHaveAttribute("aria-expanded", "true");
  await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Spending", exact: true }).click();
  await expect(page).toHaveURL(/\/expenses/);
  await expect(page.getByRole("button", { name: "Menu" })).toHaveAttribute("aria-expanded", "false");
});
