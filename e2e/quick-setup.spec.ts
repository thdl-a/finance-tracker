import { expect, test } from "./fixtures";

// Runs after pins.spec (alphabetical). Makes its own profile, then opens E2E Person again so the
// specs after it find the profile they expect.
test("quick setup: only what the plan needs, bills on one screen, then the plan", async ({ page }) => {
  await page.goto("/profiles");
  await page.getByPlaceholder("Name, e.g. Alex").fill("Quick Person");
  await page.getByLabel("Birth year").first().fill("1992");
  await page.getByRole("button", { name: "Create" }).click();
  await page.getByRole("textbox", { name: "New PIN", exact: true }).fill("8642");
  await page.getByRole("textbox", { name: "The same PIN again" }).fill("8642");
  await page.getByRole("button", { name: "Save PIN and open" }).click();

  await expect(page.getByRole("heading", { name: "Let's set up your plan" })).toBeVisible();
  await page.getByRole("button", { name: "Start quick setup →" }).click();
  await expect(page).toHaveURL(/step=accounts/);
  await expect(page.getByText("Step 1 of 6", { exact: true })).toBeVisible();
  // Retirement and goals wait under "Any time".
  const steps = page.getByRole("navigation", { name: "Setup steps" });
  await expect(steps.getByText("Any time").last()).toBeAttached();

  // An account: one screen, then straight to "saved".
  await page.getByRole("textbox", { name: "Name", exact: true }).fill("Quick Checking");
  await page.getByRole("textbox", { name: "Current balance (or value)" }).fill("2500");
  await page.getByRole("button", { name: "Add account & continue" }).click();
  await expect(page.getByText("Quick Checking is saved.")).toBeVisible();
  await page.getByRole("link", { name: "Continue to Income →" }).click();

  // Loans: nothing to add, so skip; Continue after it goes to bills, not retirement.
  await page.goto("/setup?step=loans");
  await page.getByRole("button", { name: "Skip, doesn't apply" }).click();
  await expect(page).toHaveURL(/step=recurring/);

  // Bills, all on one screen.
  await expect(page.getByRole("heading", { name: "Your regular bills" })).toBeVisible();
  await page.getByLabel("Electric amount").fill("95");
  await page.getByLabel("Electric day of the month it's charged").fill("12");
  await page.getByLabel("Other bill 1 name").fill("Netflix");
  await page.getByLabel("Other bill 1 amount").fill("15.49");
  // A bad amount says which bill it is, and keeps what was typed.
  await page.getByLabel("Phone amount").fill("-20");
  await page.getByRole("button", { name: "Save bills and see your plan →" }).click();
  await expect(page.getByText(/^Phone: /)).toBeVisible();
  await expect(page.getByLabel("Other bill 1 name")).toHaveValue("Netflix");
  await page.getByLabel("Phone amount").fill("");
  // A bill without its amount yet is still added; the amount waits under Still to add.
  await page.getByLabel("Other bill 2 name").fill("Storage unit");
  await page.getByRole("button", { name: "Save bills and see your plan →" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Dashboard" })).toBeVisible();

  // Both bills are in, and Review lists retirement and goals for later.
  await page.goto("/bills");
  await expect(page.getByRole("main").getByText("Electric").first()).toBeVisible();
  await expect(page.getByRole("main").getByText("Netflix").first()).toBeVisible();
  await expect(page.getByRole("main").getByText("Storage unit").first()).toBeVisible();
  await page.goto("/setup?step=review");
  await expect(page.getByRole("heading", { name: "For later" })).toBeVisible();
  await expect(page.getByText("Retirement accounts: a 401(k) or IRA, and any employer match")).toBeVisible();

  // Back to E2E Person for the specs after this one.
  await page.goto("/profiles");
  await page.getByRole("listitem").filter({ hasText: "E2E Person" }).getByRole("button", { name: "Open", exact: true }).click();
  await page.getByRole("textbox", { name: "PIN", exact: true }).fill("2468");
  await page.getByRole("button", { name: "Open", exact: true }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Dashboard" })).toBeVisible();
});
