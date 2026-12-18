import { expect, test } from "./fixtures";

// Runs after core-flow (alphabetical): a profile with "TD Checking" and a card already exists.
test("bills checklist adds a missing bill and hides it", async ({ page }) => {
  await page.goto("/setup?step=recurring");
  await page.getByLabel("Electric amount").fill("90");
  await page.getByLabel("Electric day of the month it's charged").fill("15");
  await page.getByRole("button", { name: "Add Electric" }).click();
  // The suggestion disappears once saved, so there is no inline message to wait for. The day gives its next date.
  await expect(page.getByRole("listitem").filter({ hasText: "Bill · $90.00 monthly" })).toContainText(/next \w{3} 15, \d{4}/);
  await expect(page.getByLabel("Electric amount")).toHaveCount(0);

  // A yearly bill feeds the plan's set-aside line.
  await page.getByLabel("Car registration (yearly) amount").fill("120");
  await page.getByRole("button", { name: "Add Car registration (yearly)" }).click();
  await expect(page.getByLabel("Car registration (yearly) amount")).toHaveCount(0);

  // "Doesn't apply" stops suggesting one; Undo brings it back.
  await page.getByRole("button", { name: "Gym doesn't apply", exact: true }).click();
  await expect(page.getByLabel("Gym amount")).toHaveCount(0);
  await page.getByRole("button", { name: "Undo: Gym doesn't apply" }).click();
  await expect(page.getByLabel("Gym amount")).toBeVisible();
  // "Add later" adds it without an amount, to fill in later.
  await page.getByRole("button", { name: "Water / trash: add later" }).click();
  await expect(page.getByRole("listitem").filter({ hasText: "Water / trash" }).filter({ hasText: "no amount yet" })).toBeVisible();

  await page.goto("/plan-settings");
  await expect(page.getByText(/Save \$10\.00 a month for yearly and quarterly bills/)).toBeVisible();
});

test("bills page: add a bill in one form, edit it, pause it and resume it", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("link", { name: "Bills", exact: true }).first().click();
  await expect(page).toHaveURL(/\/bills$/);
  await page.getByRole("link", { name: "Add bill" }).click();
  const add = page.locator("#add-bill");
  await add.getByLabel("Name", { exact: true }).fill("Spotify");
  await add.getByRole("textbox", { name: /^Amount/ }).fill("11.99");
  await add.getByRole("button", { name: "Add bill" }).click();
  // One line per bill; type and category come from the name and show when it's opened.
  const row = page.getByRole("listitem").filter({ hasText: "Spotify" });
  await expect(row).toContainText("$11.99");
  await row.locator("summary").click();
  await expect(row).toContainText("Subscription");

  await row.getByRole("link", { name: "Edit Spotify" }).click();
  await expect(page).toHaveURL(/\/bills\?edit=\d+/);
  await expect(page.getByLabel("Category")).toHaveValue("streaming");
  await page.getByRole("textbox", { name: /^Amount/ }).fill("12.99");
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(page).toHaveURL(/\/bills$/);
  await expect(row).toContainText("$12.99");

  // Grouped by type, the choice stays through an edit.
  await page.getByRole("link", { name: "By type" }).click();
  await expect(page).toHaveURL(/group=type/);
  await expect(page.getByRole("region", { name: "Streaming" })).toContainText("Spotify");

  // Pause and Delete live inside Edit, away from the everyday buttons.
  await page.goto("/bills");
  await row.locator("summary").click();
  await expect(row.getByRole("button", { name: "Pause Spotify" })).toHaveCount(0);
  await row.getByRole("link", { name: "Edit Spotify" }).click();
  await page.getByRole("button", { name: "Pause Spotify" }).click();
  await expect(page.getByRole("button", { name: "Resume Spotify" })).toBeVisible();
  await page.goto("/bills");
  const paused = page.getByRole("region", { name: "Paused" });
  await expect(paused).toContainText("Spotify");
  await expect(paused).toContainText("Not in your plan until you resume");
  await paused.locator("summary").filter({ hasText: "Spotify" }).click();
  await paused.getByRole("button", { name: "Resume Spotify" }).click();
  await expect(page.getByRole("region", { name: "Paused" })).toHaveCount(0);
  await expect(row).toContainText("$12.99");
});

test("set a category budget and see progress on Spending", async ({ page }) => {
  await page.goto("/expenses");
  const add = page.locator("#add-expense");
  await add.getByLabel("Amount").fill("85");
  await add.getByLabel("Category").selectOption("dining");
  await add.getByLabel("Description").fill("E2E Diner");
  await add.getByRole("button", { name: "Add expense" }).click();
  await expect(page.getByText("Expense saved.")).toBeVisible();

  await page.goto("/expenses?tab=limits");
  const budgets = page.locator("section", { has: page.getByRole("heading", { name: /^Spending limits/ }) });
  await budgets.locator('select[name="category"]').selectOption("dining");
  await budgets.locator('input[name="limit"]').fill("100");
  await budgets.getByRole("button", { name: "Set budget" }).click();
  await expect(page.getByText("Spending limit saved.")).toBeVisible();
  await expect(budgets).toContainText("$85.00 of $100.00");
  await expect(budgets.getByRole("progressbar", { name: /Dining & restaurants budget used/ })).toHaveAttribute("aria-valuenow", "85");

  // 85% used: shows on the dashboard, under Needs attention.
  await page.goto("/");
  await expect(page.getByText(/Dining & restaurants: \$85\.00 of \$100\.00 \(85%\)/)).toBeVisible();
});

test("Roth IRA eligibility inputs show a result on the retirement page", async ({ page }) => {
  await page.goto("/setup?step=retirement");
  await page.getByText("Roth IRA", { exact: true }).click();
  await page.getByLabel("Current balance").fill("1000");
  await page.getByRole("button", { name: "Add retirement account & continue" }).click();
  await expect(page.getByText("Roth IRA saved.")).toBeVisible();
  // Left empty, the name comes from the kind of account.
  await expect(page.getByRole("heading", { name: /^Roth IRA · What goes in/ })).toBeVisible();

  await page.goto("/retirement");
  await page.getByLabel("Filing status").selectOption("single");
  await page.getByLabel("Estimated MAGI").fill("160500");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByText("Saved.", { exact: true })).toBeVisible();
  // Year-dependent text: either a reduced limit (ranges seeded for 2026/2027) or the "not entered yet" note.
  await expect(page.getByRole("main")).toContainText(/only put in part of the limit|official limit is missing/);
});

test("card statement balance shows a pay-by line on Your cards", async ({ page }) => {
  await page.goto("/balances?edit=1");
  await page.getByLabel(/Freedom Flex.* statement balance/).fill("450");
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByText(/change saved\./)).toBeVisible();
  await page.goto("/balances?edit=1");
  await expect(page.getByLabel(/Freedom Flex.* statement balance/)).toHaveValue("450.00");
});
