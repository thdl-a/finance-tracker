import { expect, test } from "@playwright/test";

// Runs after core-flow and phase2 (alphabetical): a profile with a card already exists.

test("card setup: statement balance, pay strategy and a deferred-interest promo with date dropdowns", async ({ page }) => {
  await page.goto("/setup?step=cards");
  await page.getByLabel("Nickname").fill("Store card");
  await page.getByLabel("Last 4 digits").fill("9876");
  await page.getByLabel("Current balance").fill("1200");
  await page.getByLabel("Last statement balance").fill("1000");
  await page.getByLabel("Credit limit").fill("3000");
  await page.getByLabel("Purchase APR").fill("29.99");
  await page.getByLabel("Statement closes on day").fill("20");
  await page.getByLabel("Payment due day").fill("15");
  await page.getByLabel("I usually pay").selectOption("minimum");
  await page.getByText("Optional: active promotion").click();
  await page.locator('select[name="promoKind"]').selectOption("deferred_interest");
  const year = String(new Date().getFullYear() + 1);
  await page.getByLabel("Ends on month").selectOption("6");
  await page.getByLabel("Ends on day").selectOption("30");
  await page.getByLabel("Ends on year").selectOption(year);
  await page.getByLabel("Amount on this promo").fill("800");
  await page.getByRole("button", { name: "Add card" }).click();
  await expect(page.getByText("Card saved.")).toBeVisible();
  const row = page.locator("li", { hasText: "Store card ••9876" });
  await expect(row).toContainText("statement $1,000.00");
  await expect(row).toContainText("pays the minimum");
  await expect(row).toContainText(`deferred interest until ${year}-06-30`);
});

test("a card's payment settings can be changed on the Cards page", async ({ page }) => {
  await page.goto("/cards");
  const card = page.locator("li", { hasText: "Store card" });
  await card.getByText(/Payment settings:/).click();
  await card.getByLabel("I usually pay").selectOption("statement_full");
  await card.getByRole("button", { name: "Save" }).click();
  await expect(card.getByText("Card settings saved.", { exact: false })).toBeVisible();
  await expect(card.getByText(/Payment settings: pays statement in full/)).toBeVisible();
});

test("spending on a card without a date uses the card's due date", async ({ page }) => {
  await page.goto("/setup?step=recurring");
  await page.getByLabel("Name", { exact: true }).fill("Gas");
  await page.getByLabel("Kind").selectOption("bill");
  await page.locator('section:has(h2:text("Add subscription or bill")) input[name="amount"]').fill("150");
  const store = await page.locator('select[name="paidWithAccountId"] option', { hasText: "Store card" }).getAttribute("value");
  await page.locator('select[name="paidWithAccountId"]').selectOption(store!);
  await page.getByRole("button", { name: "Add", exact: true }).click();
  await expect(page.getByText("Recurring cost saved.")).toBeVisible();
  await expect(page.locator("li", { hasText: "Gas" }).first()).toContainText("(card due date)");
});
