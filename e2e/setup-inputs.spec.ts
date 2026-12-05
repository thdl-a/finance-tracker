import { expect, test } from "@playwright/test";

// Runs after core-flow and phase2 (alphabetical): a profile with a card already exists.

test("card setup: statement balance, pay strategy and a deferred-interest promo with date dropdowns", async ({ page }) => {
  await page.goto("/setup?step=cards");
  await page.getByLabel("Nickname").fill("Store card");
  await page.getByLabel("Last 4 digits").fill("9876");
  await page.getByLabel("Current balance").fill("1200");
  await page.getByLabel("Credit limit").fill("3000");
  await page.getByLabel("Interest rate (APR)").fill("29.99");
  await page.getByLabel("Payment due day").fill("15");
  await page.getByText("More options").click();
  await page.getByLabel(/^Statement balance/).fill("1000");
  await page.getByLabel(/^Day your statement closes/).fill("20");
  await page.getByLabel("I usually pay").selectOption("minimum");
  await page.getByLabel("How the minimum payment is worked out").selectOption("floor_plus_1pct");
  await page.getByText("Is part of this balance on a 0% or special offer?").click();
  await page.locator('select[name="promoKind"]').selectOption("deferred_interest");
  const year = String(new Date().getFullYear() + 1);
  await page.getByLabel("Ends on month").selectOption("6");
  await page.getByLabel("Ends on day").selectOption("30");
  await page.getByLabel("Ends on year").selectOption(year);
  await page.getByLabel(/^Amount at the special rate/).fill("800");
  await page.getByRole("button", { name: "Add card" }).click();
  await expect(page.getByText("Card saved.")).toBeVisible();
  const row = page.locator("li", { hasText: "Store card ••9876" });
  await expect(row).toContainText("statement balance $1,000.00");
  await expect(row).toContainText("pays the minimum");
  await expect(row).toContainText("minimum is $25 + 1%");
  await expect(row).toContainText(`until Jun 30, ${year}`);
});

test("a card's payment settings can be changed on the Cards page", async ({ page }) => {
  await page.goto("/cards");
  const card = page.locator("li", { hasText: "Store card" });
  await card.getByText(/Edit payment settings/).click();
  await card.getByLabel("I usually pay").selectOption("statement_full");
  await card.getByRole("button", { name: "Save" }).click();
  await expect(card.getByText("Card settings saved.", { exact: false })).toBeVisible();
  await expect(card.getByText(/you pay the full statement balance/)).toBeVisible();
});

test("spending on a card without a date uses the card's due date", async ({ page }) => {
  await page.goto("/setup?step=recurring");
  await page.getByLabel("Name", { exact: true }).fill("Gas");
  await page.locator('section:has(h2:text("Add a bill or subscription")) select[name="kind"]').selectOption("bill");
  await page.locator('section:has(h2:text("Add a bill or subscription")) input[name="amount"]').fill("150");
  const store = await page.locator('select[name="paidWithAccountId"] option', { hasText: "Store card" }).getAttribute("value");
  await page.locator('select[name="paidWithAccountId"]').selectOption(store!);
  await page.getByRole("button", { name: "Add", exact: true }).click();
  await expect(page.getByText("Bill or subscription saved.")).toBeVisible();
  await expect(page.locator("li").filter({ hasText: "Gas" }).filter({ hasText: "$150.00" })).toContainText("(card due date)");
});

test("a form with a mistake keeps what you typed and says how to fix it", async ({ page }) => {
  await page.goto("/setup?step=cards");
  await page.getByLabel("Nickname").fill("Typo card");
  await page.getByLabel("Last 4 digits").fill("5555");
  await page.getByLabel("Current balance").fill("abc");
  await page.getByLabel("Credit limit").fill("1000");
  await page.getByLabel("Interest rate (APR)").fill("20");
  await page.getByRole("button", { name: "Add card" }).click();
  await expect(page.getByRole("main").getByRole("alert")).toHaveText("Current balance: enter a dollar amount, like 1250.00.");
  await expect(page.getByLabel("Nickname")).toHaveValue("Typo card");
  await expect(page.getByLabel("Credit limit")).toHaveValue("1000");
});
