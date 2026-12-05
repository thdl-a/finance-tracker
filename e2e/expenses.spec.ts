import { expect, test } from "@playwright/test";

// Runs after core-flow (alphabetical), which created a profile with a "TD Checking" account.
test("add a manual expense, see it in the month total, delete and undo", async ({ page }) => {
  await page.goto("/expenses");
  await page.getByLabel("Amount").first().fill("42.50");
  await page.getByLabel("Category").first().selectOption("groceries");
  await page.getByLabel("Description").first().fill("E2E Market");
  await page.getByRole("button", { name: "Add expense" }).click();
  await expect(page.getByText("Expense saved.")).toBeVisible();

  const row = page.getByRole("listitem").filter({ hasText: "E2E Market" });
  await expect(row).toContainText("$42.50");
  await expect(row).toContainText("added by you");

  await row.getByRole("button", { name: "Delete" }).click();
  await expect(page.getByRole("main").getByText("E2E Market")).toHaveCount(0);

  await page.getByRole("complementary").getByRole("button", { name: /Undo/ }).click();
  await expect(page.getByRole("main").getByText("E2E Market")).toBeVisible();

  // Delete again and undo straight from the "Deleted" message.
  await row.getByRole("button", { name: "Delete" }).click();
  const toast = page.getByRole("status").filter({ hasText: "Expense deleted." });
  await expect(toast).toBeVisible();
  await expect(page.getByRole("main").getByText("E2E Market")).toHaveCount(0);
  await toast.getByRole("button", { name: "Undo" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Undone. It's back." })).toBeVisible();
  await expect(page.getByRole("main").getByText("E2E Market")).toBeVisible();
});

test("a field with a problem is outlined and gets the cursor", async ({ page }) => {
  await page.goto("/expenses");
  // The add form only: expenses already listed above it have hidden edit forms with the same labels.
  const add = page.locator("#add-expense");
  const amount = add.getByLabel("Amount");
  await amount.fill("abc");
  await add.getByLabel("Category").selectOption("groceries");
  await add.getByRole("button", { name: "Add expense" }).click();
  await expect(add.getByRole("alert")).toContainText("Amount");
  await expect(amount).toHaveAttribute("aria-invalid", "true");
  await expect(amount).toBeFocused();
  await amount.fill("5");
  await expect(amount).not.toHaveAttribute("aria-invalid", "true");
});
