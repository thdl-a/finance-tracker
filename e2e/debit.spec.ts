import { expect, test } from "@playwright/test";
import { debitCsv } from "../src/importers/__fixtures__/debit-csv";

// Runs after core-flow (alphabetical): the profile has "TD Checking".
/** "YYYY-MM", `k` months before this one. */
const monthsBack = (k: number) => {
  const d = new Date();
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() - k);
  return d.toISOString().slice(0, 7);
};

test("debit spending: import a checking file, then plan by category, mark a one-off, move a store and set your own amount", async ({ page }) => {
  await page.goto("/expenses?tab=debit");
  await expect(page.getByText("Import 3–6 months of TD Checking to see this.")).toBeVisible();
  await page.getByRole("link", { name: "Import TD Checking" }).click();
  await expect(page).toHaveURL(/\/import\?account=\d+/);
  await expect(page.getByLabel("Which account is this file from?").locator("option:checked")).toHaveText(/TD Checking/);
  const csv = debitCsv([4, 3, 2, 1].map(monthsBack));
  await page.locator('input[type="file"]').setInputFiles({ name: "td-checking.csv", mimeType: "text/csv", buffer: Buffer.from(csv) });
  await page.getByRole("button", { name: /^Import \d+ rows$/ }).click();
  await expect(page.getByRole("heading", { name: "Import complete" })).toBeVisible();

  await page.goto("/expenses?tab=debit");
  await expect(page.getByText(/· 4 full months/)).toBeVisible();
  const plan = page.locator("section", { has: page.getByRole("heading", { name: "Plan by category" }) });
  const item = (category: string) => plan.locator(`li[data-category="${category}"]`);
  // Categories come from the store names; gas goes up every month.
  await expect(item("groceries")).toContainText("Groceries");
  await expect(item("gas")).toContainText("Going up each month");

  // The TV is a possible one-off; marking it moves it to Irregular.
  const oneOffs = page.locator("section", { has: page.getByRole("heading", { name: "Possible one-offs" }) });
  await expect(oneOffs).toContainText("BEST BUY");
  await oneOffs.getByRole("button", { name: "One-off: BEST BUY" }).click();
  await expect(oneOffs).toHaveCount(0);
  await expect(item("irregular")).toContainText("BEST BUY · $640.00");

  // Starbucks guessed as dining; move it to groceries.
  const dining = item("dining");
  await dining.getByText(/Stores \(/).click();
  await dining.getByLabel("STARBUCKS category").selectOption("groceries");
  await dining.getByRole("button", { name: "Move STARBUCKS" }).click();
  await item("groceries").getByText(/Stores \(/).click();
  await expect(item("groceries")).toContainText("STARBUCKS");

  // Your own amount for groceries, used by the plan; Undo puts the suggestion back.
  await item("groceries").getByLabel("Groceries: plan for").fill("500");
  await item("groceries").getByRole("button", { name: "Save Groceries" }).click();
  await expect(page.getByText("Groceries saved. Your plan uses it now.")).toBeVisible();
  await expect(item("groceries")).toContainText("Your amount · suggested");

  await page.goto("/plan-settings");
  await expect(page.getByText(/from TD Checking/i).first()).toBeVisible();

  await page.getByRole("button", { name: /Undo Groceries: plan for your own amount/ }).click();
  // Wait for the undo to save before loading the page again.
  await expect(page.getByRole("button", { name: /Undo Groceries: plan for your own amount/ })).toHaveCount(0);
  await page.goto("/expenses?tab=debit");
  await expect(item("groceries")).not.toContainText("Your amount");
});
