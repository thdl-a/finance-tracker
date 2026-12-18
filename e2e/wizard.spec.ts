import { expect, test } from "@playwright/test";

// Runs last (alphabetical): the profile already has income, a checking account, cards and bills.
test("setup: edit an account's minimum balance, skip a step, review, then see the plan", async ({ page }) => {
  await page.goto("/setup?step=accounts");
  await expect(page.getByText("Step 1 of 8", { exact: true })).toBeVisible();
  await expect(page.getByRole("heading", { level: 2, name: "Bank accounts" })).toBeVisible();
  // The step list marks where you are and what's done.
  const steps = page.getByRole("navigation", { name: "Setup steps" });
  await expect(steps.getByRole("link", { name: /Accounts/ })).toHaveAttribute("aria-current", "step");
  await expect(steps.getByRole("link", { name: /Income.*\(done\)/ })).toBeVisible();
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
  await expect(steps.getByRole("link", { name: /Loans/ })).toContainText("skipped");

  // Savings goals: their own step, after Bills. The target date doesn't apply to this one.
  await page.goto("/setup?step=goals");
  await expect(page.getByText("Step 8 of 8", { exact: true })).toBeVisible();
  await page.getByRole("textbox", { name: /^Goal/ }).fill("Vacation");
  await page.getByRole("textbox", { name: /^Target/ }).fill("3000");
  await page.locator('[data-wizard-field="targetDate"]').getByRole("button", { name: "Skip", exact: true }).click();
  await page.getByRole("button", { name: "Add goal & continue" }).click();
  await expect(page.getByText("Vacation saved.")).toBeVisible();

  // Review: what's still to add first, then a short summary of each step.
  await page.goto("/setup?step=review");
  const toAdd = page.locator("section", { has: page.getByRole("heading", { name: /^Still to add/ }) });
  await expect(toAdd.getByText("Water / trash — Amount")).toBeVisible();
  // Skipped fields can be brought back.
  await toAdd.getByText(/Skipped as doesn.t apply/).click();
  await toAdd.getByRole("button", { name: "Undo skip: Target date for Vacation" }).click();
  await expect(toAdd.getByRole("button", { name: "Undo skip: Target date for Vacation" })).toHaveCount(0);
  await toAdd.getByText(/more details? you can add any time/).click();
  await expect(toAdd.getByRole("link", { name: "Add Target date for Vacation" })).toBeVisible();

  const goals = page.getByRole("listitem").filter({ has: page.getByRole("heading", { name: "Savings goals" }) });
  await expect(goals).toContainText("Vacation · $3,000.00");
  await goals.getByRole("link", { name: "Edit Vacation" }).click();
  await expect(page).toHaveURL(/step=goals&edit=\d+/);
  await page.goto("/setup?step=review");
  const loans = page.getByRole("listitem").filter({ has: page.getByRole("heading", { name: "Loans" }) });
  await expect(loans).toContainText("Doesn't apply");
  await page.getByRole("link", { name: "See my dashboard →" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Dashboard" })).toBeVisible();
  await page.goto("/plan-settings");
  await expect(page.getByText(/Checking cushion:/)).toBeVisible();
});

test("a bill without an amount: the dashboard says it's not in Must pay, and Add it fixes that", async ({ page }) => {
  await page.goto("/");
  const alert = page.getByRole("status").filter({ hasText: /Not in Must pay yet/ });
  await expect(alert).toContainText("Add the amount for Water / trash.");
  await alert.getByRole("link", { name: "Add it" }).click();
  await expect(page).toHaveURL(/step=recurring&edit=\d+&field=amount/);
  await expect(page.getByRole("textbox", { name: /^Amount/ })).toBeFocused();
  await page.getByRole("textbox", { name: /^Amount/ }).fill("45");
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByText("Bill or subscription saved.", { exact: false })).toBeVisible();
  await page.goto("/setup?step=review");
  await expect(page.getByText("Water / trash — Amount")).toHaveCount(0);
  await page.goto("/");
  await expect(page.getByText(/Add the amount for Water \/ trash/)).toHaveCount(0);
});

test("phone: the setup step list opens from the step name", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 800 });
  await page.goto("/setup?step=cards");
  const steps = page.getByRole("navigation", { name: "Setup steps" });
  await steps.getByText("4 of 8 · Cards").click();
  await steps.getByRole("link", { name: /Bills/ }).click();
  await expect(page).toHaveURL(/step=recurring/);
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

test("income: split a paycheck between accounts by percent; the plan counts what lands in savings", async ({ page }) => {
  await page.goto("/setup?step=accounts");
  await page.getByRole("link", { name: "＋ Yes, add another" }).click();
  await page.getByText("High-yield savings", { exact: true }).click();
  await page.getByLabel("Name", { exact: true }).fill("Ally HYSA");
  await page.getByLabel("Current balance (or value)").fill("0");
  await page.getByRole("button", { name: "Add account & continue" }).click();
  await expect(page.getByText("Ally HYSA saved.")).toBeVisible();

  await page.goto("/setup?step=income");
  await page.getByRole("link", { name: "Edit Acme" }).click();
  await page.getByLabel("Deposited into").selectOption({ label: "TD Checking" });
  await page.getByRole("button", { name: "Split it between accounts" }).click();
  await page.getByRole("combobox", { name: /^Second account/ }).selectOption({ label: "Ally HYSA" });
  await page.getByRole("group", { name: /for the second account/ }).getByText("Percent", { exact: true }).click();
  const pct = page.getByLabel("Percent to the second account");
  // All of it to another account leaves nothing for the main one.
  await pct.fill("100");
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByText(/percentage must be less than 100%/)).toBeVisible();
  await expect(pct).toHaveValue("100");
  await pct.fill("25");
  await expect(page.getByText(/Ally HYSA gets \$500\.00, and TD Checking gets the rest, \$1,500\.00/)).toBeVisible();
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByText("Income saved.")).toBeVisible();
  await expect(page.getByRole("listitem").filter({ hasText: "Acme" }).first()).toContainText("deposited into TD Checking (the rest), 25% to Ally HYSA");

  await page.goto("/");
  await expect(page.getByText(/of this pay is deposited straight into Ally HYSA/).first()).toBeVisible();
  // The first paycheck can be short (it depends on today's date), so look in the later ones too.
  const later = page.getByRole("region", { name: "Next paychecks" }).locator("summary", { hasText: "Paycheck on" });
  for (const s of await later.all()) await s.click();
  await expect(page.getByText("direct deposit", { exact: true }).filter({ visible: true }).first()).toBeVisible();
});
