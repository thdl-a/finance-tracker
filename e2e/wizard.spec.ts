import { expect, test } from "@playwright/test";

// Runs last (alphabetical): the profile already has income, a checking account, cards and bills.
test("setup: edit an account's minimum balance, skip a step, review, then see the plan", async ({ page }) => {
  await page.goto("/setup?step=accounts");
  await expect(page.getByText(/Step 1 of 9/)).toBeVisible();
  await expect(page.getByRole("heading", { name: "Savings goals" })).toHaveCount(0);
  await page.getByRole("link", { name: "Edit TD Checking" }).click();
  await expect(page).toHaveURL(/edit=/);
  await page.getByLabel("Minimum balance to avoid fees").fill("250");
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByText("Account saved.")).toBeVisible();
  // Saving closes the edit form.
  await expect(page).not.toHaveURL(/edit=/);
  await expect(page.getByRole("button", { name: "Save changes" })).toHaveCount(0);

  await page.goto("/setup?step=loans");
  await page.getByRole("button", { name: "Skip, doesn't apply" }).click();
  await expect(page).toHaveURL(/step=retirement/);

  // Savings goals: their own step, after Bills.
  await page.goto("/setup?step=recurring");
  await expect(page.getByText(/Step 7 of 9/)).toBeVisible();
  await page.goto("/setup?step=goals");
  await expect(page.getByText(/Step 8 of 9 · Savings goals/)).toBeVisible();
  await page.getByRole("textbox", { name: /^Goal/ }).fill("Vacation");
  await page.getByRole("textbox", { name: /^Target/ }).fill("3000");
  await page.getByRole("button", { name: "Add goal" }).click();
  await expect(page.getByText("Goal saved.", { exact: false })).toBeVisible();

  await page.goto("/setup?step=review");
  const goals = page.locator("section", { has: page.getByRole("heading", { name: "Savings goals" }) });
  await expect(goals).toContainText("Vacation · $3,000.00");
  await goals.getByRole("link", { name: "Edit Vacation" }).click();
  await expect(page).toHaveURL(/step=goals&edit=\d+/);
  await page.goto("/setup?step=review");
  const loans = page.locator("section", { has: page.getByRole("heading", { name: "Loans" }) });
  await expect(loans).toContainText("Doesn't apply");
  await page.getByRole("link", { name: "See my dashboard →" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Dashboard" })).toBeVisible();
  await page.goto("/plan-settings");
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

test("income: a recent start date makes the first paycheck smaller; one payday can have its own amount", async ({ page }) => {
  const pick = async (label: string, d: Date) => {
    await page.getByLabel(`${label} month`).selectOption(String(d.getMonth() + 1));
    await page.getByLabel(`${label} day`).selectOption(String(d.getDate()));
    await page.getByLabel(`${label} year`).selectOption(String(d.getFullYear()));
  };
  const payday = new Date();
  payday.setDate(payday.getDate() + 7);
  const start = new Date(payday);
  start.setDate(start.getDate() - 4);

  await page.goto("/setup?step=income");
  await page.getByRole("link", { name: "Edit Acme" }).click();
  await expect(page).toHaveURL(/edit=/);
  await expect(page.getByRole("button", { name: "Save changes" })).toBeVisible();
  await pick("Next payday", payday);
  await pick("Job start date (only if you started recently)", start);
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByText("Income saved.")).toBeVisible();
  await expect(page).not.toHaveURL(/edit=/);

  await page.goto("/setup?step=income");
  const upcoming = page.locator("section", { has: page.getByRole("heading", { name: "Upcoming paychecks" }) });
  await expect(upcoming).toContainText(/first paycheck: \d+ of 10 workdays/);

  await upcoming.getByText("Different amount on one payday?").click();
  await upcoming.getByLabel("Payday").selectOption({ index: 1 });
  await upcoming.getByLabel("Take-home that day").fill("1500");
  await upcoming.getByLabel("Note (optional)").fill("unpaid day off");
  await upcoming.getByRole("button", { name: "Save paycheck amount" }).click();
  await expect(page.getByText("Paycheck amount saved.", { exact: false })).toBeVisible();
  await expect(upcoming).toContainText("unpaid day off");

  await page.goto("/");
  await expect(page.getByText(/first paycheck: \d+ of 10 workdays/).first()).toBeVisible();
});
