import { expect, test } from "@playwright/test";

test("create profile → setup → dashboard → update balance → undo", async ({ page }) => {
  // First run sends you to create a profile.
  await page.goto("/");
  await expect(page).toHaveURL(/\/profiles\?welcome=1/);
  await page.getByPlaceholder("Name, e.g. Alex").fill("E2E Person");
  await page.getByLabel("Birth year").fill("1990");
  await page.getByRole("button", { name: "Create" }).click();
  await expect(page.getByRole("heading", { name: "Hi, E2E Person" })).toBeVisible();

  // Income
  await page.goto("/setup?step=income");
  await page.getByLabel("Employer / source").fill("Acme");
  await page.getByLabel("Net paycheck (take-home)").fill("2,000");
  await page.getByRole("button", { name: "Add income" }).click();
  await expect(page.getByText("Income saved.")).toBeVisible();

  // Checking account
  await page.goto("/setup?step=accounts");
  await page.getByLabel("Name", { exact: true }).fill("TD Checking");
  await page.getByLabel("Current balance / value").fill("3000");
  await page.getByRole("button", { name: "Add account" }).click();
  await expect(page.getByText("Account saved.")).toBeVisible();

  // Card from the catalog
  await page.goto("/setup?step=cards");
  const flex = await page.locator("option", { hasText: "Chase Freedom Flex" }).getAttribute("value");
  await page.locator('select[name="cardProductId"]').selectOption(flex!);
  await page.getByLabel("Last 4 digits").fill("1234");
  await page.getByLabel("Current balance").fill("500");
  await page.getByLabel("Credit limit").fill("5000");
  await page.getByLabel("Purchase APR").fill("24.99");
  await page.getByRole("button", { name: "Add card" }).click();
  await expect(page.getByText("Chase Freedom Flex ••1234").first()).toBeVisible();

  // Dashboard: 3,000 − 500
  await page.goto("/");
  await expect(page.getByText("$2,500.00")).toBeVisible();
  await expect(page.getByText("10%")).toBeVisible(); // utilization

  // Pay off the card
  await page.goto("/balances");
  await page.locator('input[name^="bal_"]').nth(1).fill("0");
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByText("1 balance saved.")).toBeVisible();
  await page.goto("/");
  await expect(page.getByText("$3,000.00").first()).toBeVisible();

  // Undo from the sidebar
  await page.getByRole("button", { name: /Undo/ }).click();
  await expect(page.getByText("$2,500.00")).toBeVisible();

  // History shows it, with Redo available
  await page.goto("/history");
  await expect(page.getByRole("main").getByText("Undo: Updated 1 balance")).toBeVisible();
  await expect(page.getByRole("main").getByRole("button", { name: "Redo" })).toBeVisible();
  // …and the sidebar offers Redo too.
  await expect(page.getByRole("complementary").getByRole("button", { name: /Redo/ })).toBeVisible();

  // Cards & rewards: enter this quarter's Freedom Flex categories, then mark activated.
  await page.goto("/cards");
  await expect(page.getByRole("heading", { name: "Cards & rewards" })).toBeVisible();
  const firstQuarter = page.locator("form", { hasText: "Not entered yet" }).first();
  await firstQuarter.getByLabel("Groceries").check();
  await firstQuarter.getByRole("button", { name: /Save Q/ }).click();
  await expect(page.getByText("not activated — mark done").first()).toBeVisible();
  await page.getByText("not activated — mark done").first().click();
  await expect(page.getByText("✓ activated").first()).toBeVisible();
  const groceriesRow = page.locator("tr", { hasText: "Groceries" });
  await expect(groceriesRow).toContainText("Freedom Flex");
  await expect(groceriesRow).toContainText("5%");
});
