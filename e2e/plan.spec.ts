import { expect, test } from "@playwright/test";

// Runs after core-flow/phase2 (alphabetical): the profile has pay, a checking account, a card and bills.
test("your plan shows each paycheck in order, a month view, and saves its settings", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { level: 1, name: "Your plan" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Per paycheck" })).toHaveAttribute("aria-current", "page");
  await expect(page.getByRole("heading", { name: /^Paycheck on / }).first()).toBeVisible();
  await expect(page.getByText("First, cover these").first()).toBeVisible();
  await expect(page.getByRole("heading", { name: "How the plan decides" })).toBeVisible();

  await page.getByRole("link", { name: "Per month" }).click();
  await expect(page).toHaveURL(/view=month/);
  await expect(page.getByRole("heading", { name: /^Rest of / })).toBeVisible();

  await page.getByLabel("Expected investment growth per year").fill("5");
  await page.getByLabel("Months of expenses to keep in checking").fill("2");
  await page.getByRole("button", { name: "Save plan settings" }).click();
  await expect(page.getByText(/Plan settings saved/)).toBeVisible();
  await expect(page.getByText(/Debts charging more than 5%/)).toBeVisible();
  await expect(page.getByText(/Checking cushion: 2 months of expenses/)).toBeVisible();
});

test("a bad plan setting keeps what you typed and explains the fix", async ({ page }) => {
  await page.goto("/");
  await page.getByLabel("Expected investment growth per year").fill("50");
  await page.getByRole("button", { name: "Save plan settings" }).click();
  await expect(page.getByRole("main").getByRole("alert")).toContainText("Expected growth per year must be between 0% and 30%");
  await expect(page.getByLabel("Expected investment growth per year")).toHaveValue("50");
});
