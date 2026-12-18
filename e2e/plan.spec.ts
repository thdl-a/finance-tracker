import { expect, test } from "@playwright/test";

// Runs after core-flow/phase2 (alphabetical): the profile has pay, a checking account, a card and bills.
test("your plan shows each paycheck in order, a month view, and saves its settings", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { level: 1, name: "Dashboard" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Per paycheck" })).toHaveAttribute("aria-current", "page");
  await expect(page.getByRole("heading", { name: /^Paycheck on / }).first()).toBeVisible();
  await expect(page.getByText("Must pay", { exact: true }).first()).toBeVisible();

  await page.getByRole("link", { name: "Per month" }).click();
  await expect(page).toHaveURL(/view=month/);
  await expect(page.getByRole("heading", { name: /^Rest of / })).toBeVisible();

  await page.getByRole("link", { name: "How it works & settings" }).click();
  await expect(page).toHaveURL(/plan-settings/);
  await expect(page.getByRole("heading", { level: 1, name: "How your plan works" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "How the plan decides" })).toBeVisible();
  await page.getByLabel("Expected investment growth per year").fill("5");
  await page.getByLabel("Months of expenses to keep in checking").fill("2");
  await page.getByRole("button", { name: "Save plan settings" }).click();
  await expect(page.getByText(/Plan settings saved/)).toBeVisible();
  await expect(page.getByText(/Debts charging more than 5%/)).toBeVisible();
  await expect(page.getByText(/Checking cushion: 2 months of expenses/)).toBeVisible();
});

test("a bad plan setting keeps what you typed and explains the fix", async ({ page }) => {
  await page.goto("/plan-settings");
  await page.getByLabel("Expected investment growth per year").fill("50");
  await page.getByRole("button", { name: "Save plan settings" }).click();
  await expect(page.getByRole("main").getByRole("alert")).toContainText("Expected growth per year must be between 0% and 30%");
  await expect(page.getByLabel("Expected investment growth per year")).toHaveValue("50");
});

test("bills and payments due open to show each item; a 0% offer shows its payoff plan and saves a set-aside", async ({ page }) => {
  await page.goto("/");
  const first = page.locator("section", { has: page.getByRole("heading", { name: /^Paycheck on / }) }).first();
  // each paycheck lists only what's due before the next one, with its date; the category totals are folded away
  await first.getByText("By category").click();
  const toggles = first.getByText(/See all \d+ (bills?|cards?|loans?|debts?)/);
  await expect(toggles.first()).toBeVisible();
  for (const t of await toggles.all()) await t.click();
  await expect(first.getByText(/due date set, so this paycheck's share|^due [A-Z][a-z]{2} \d+/).first()).toBeVisible();

  // core-flow put part of a card on a 0% balance transfer ending in 2030
  const offers = page.locator("section", { has: page.getByRole("heading", { name: "0% offers" }) });
  await expect(offers).toContainText("balance transfer");
  await expect(offers).toContainText(/pay it off by|clears it/);
  await offers.locator("summary", { hasText: "Update" }).first().click();
  const field = offers.getByLabel(/^Set aside so far for /).first();
  await field.fill("50");
  await offers.getByRole("button", { name: "Save" }).first().click();
  await expect(page.getByText(/Set-aside saved/)).toBeVisible();
  await page.reload();
  await offers.locator("summary", { hasText: "Update" }).first().click();
  await expect(offers.getByLabel(/^Set aside so far for /).first()).toHaveValue("50.00");
});
