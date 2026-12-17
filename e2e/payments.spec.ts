import { expect, test } from "@playwright/test";

// Runs after core-flow (alphabetical): the profile has pay and "TD Checking".
test("Mark paid: a bill paid from checking shows as paid, checking goes down, and Undo puts it back", async ({ page }) => {
  const soon = new Date();
  soon.setDate(soon.getDate() + 3);
  const month = soon.toLocaleString("en-US", { month: "short" });

  await page.goto("/bills");
  const add = page.locator("#add-bill");
  await add.getByLabel("Name", { exact: true }).fill("Lawn care");
  await add.getByLabel("Amount").fill("42.50");
  await add.getByLabel("Next charge date month").selectOption({ label: month });
  await add.getByLabel("Next charge date day").selectOption(String(soon.getDate()));
  await add.getByLabel("Next charge date year").selectOption(String(soon.getFullYear()));
  await add.getByLabel("Paid with").selectOption({ label: "TD Checking" });
  await add.getByRole("button", { name: "Add bill" }).click();

  const row = page.getByRole("listitem").filter({ hasText: "Lawn care" });
  await row.getByRole("button", { name: "Mark Lawn care paid" }).click();
  const dialog = page.getByRole("dialog", { name: "Mark Lawn care paid" });
  await expect(dialog.getByLabel("Amount")).toHaveValue("42.50");
  await expect(dialog.getByLabel("Paid from")).toHaveValue(/\d+/);
  await dialog.getByRole("button", { name: "Save payment" }).click();

  await expect(page.getByRole("status").getByText(/Marked Lawn care paid: \$42\.50\. TD Checking now has/)).toBeVisible();
  await expect(row).toContainText("paid ✓ for");
  await expect(row.getByRole("button", { name: "Mark Lawn care paid" })).toHaveCount(0);

  // The Dashboard lists it as paid instead of due.
  await page.goto("/");
  await expect(page.getByRole("listitem").filter({ hasText: "Lawn care" }).filter({ hasText: "Paid ✓" }).first()).toBeVisible();

  // Undo (sidebar) reverses the latest change: the payment.
  await page.goto("/bills");
  await row.getByRole("link", { name: "Edit Lawn care" }).waitFor();
  await page.getByRole("button", { name: /Undo/ }).first().click();
  await expect(row.getByRole("button", { name: "Mark Lawn care paid" })).toBeVisible();
});

test("Dashboard: Change details pays part of what's due; Mark paid then pays the rest in one tap", async ({ page }) => {
  // The previous test left "Lawn care" ($42.50, due in 3 days) unpaid.
  await page.goto("/");
  const row = page.getByRole("listitem").filter({ hasText: "Lawn care" }).first();
  await row.getByRole("button", { name: "Change details: mark Lawn care paid with a different amount, date or account" }).click();
  const dialog = page.getByRole("dialog", { name: "Mark Lawn care paid" });
  await expect(dialog.getByLabel("Amount")).toHaveValue("42.50");
  await dialog.getByLabel("Amount").fill("20");
  await dialog.getByRole("button", { name: "Save payment" }).click();
  await expect(page.getByRole("status").getByText(/Marked Lawn care paid: \$20\.00\./)).toBeVisible();
  await expect(row).toContainText("$20.00 paid");

  // One tap pays what's left.
  await row.getByRole("button", { name: "Mark Lawn care paid: $22.50, today" }).click();
  await expect(page.getByRole("status").getByText(/Marked Lawn care paid: \$22\.50\./)).toBeVisible();
});
