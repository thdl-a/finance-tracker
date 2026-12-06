import { expect, test } from "@playwright/test";

// Runs after core-flow and phase2 (alphabetical): a profile with a card already exists.

test("card setup: statement balance, pay strategy and a deferred-interest promo with date dropdowns", async ({ page }) => {
  await page.goto("/setup?step=cards");
  // Cards exist already, so "Add a card" starts closed.
  await expect(page.getByLabel("Nickname")).toBeHidden();
  await page.getByText("＋ Add a card").click();
  await page.getByLabel("Nickname").fill("Store card");
  await page.getByLabel("Last 4 digits").fill("9876");
  await page.getByLabel("Current balance").fill("1200");
  await page.getByLabel("Credit limit").fill("3000");
  await page.getByLabel("Interest rate (APR)").fill("29.99");
  await page.getByLabel("Payment due day").fill("15");
  await page.getByText("Your statement and how you pay").click();
  await page.getByLabel(/^Statement balance/).fill("1000");
  await page.getByLabel(/^Day your statement closes/).fill("20");
  await expect(page.getByLabel("I usually pay")).toHaveValue("auto");
  await page.getByLabel("I usually pay").selectOption("minimum");
  await page.getByRole("textbox", { name: /^Extra payment/ }).fill("50");
  await page.getByText("Special rate: is part of this balance on a 0% or special offer?").click();
  await page.locator('select[name="promoKind"]').selectOption("deferred_interest");
  const year = String(new Date().getFullYear() + 1);
  await page.getByLabel("Ends on month").selectOption("6");
  await page.getByLabel("Ends on day").selectOption("30");
  await page.getByLabel("Ends on year").selectOption(year);
  await page.getByLabel(/^Amount at the special rate/).fill("800");
  await page.getByRole("button", { name: "Add card" }).click();
  await expect(page.getByText("Card saved.")).toBeVisible();
  const panel = page.getByRole("article", { name: "Store card ••9876" });
  await expect(panel).toContainText("$1,200.00 owed");
  await expect(panel).toContainText("40% used");
  await expect(panel).toContainText("Pays the minimum");
  await expect(panel).toContainText("includes $50.00 extra");
  await expect(panel).toContainText(/Suggested: pay \$[\d,.]+ a month on this card to clear \$800\.00 before the store financing ends/);
  await expect(panel).toContainText(`until Jun 30, ${year} on $800.00`);

  // Delete is inside Edit, not on the panel.
  await expect(panel.getByRole("button", { name: "Delete" })).toHaveCount(0);
  await panel.getByRole("link", { name: "Edit Store card ••9876" }).click();
  await expect(page.getByRole("button", { name: "Delete" })).toBeVisible();
});

test("a card missing its due day says so, and the label opens the field to fix it", async ({ page }) => {
  await page.goto("/setup?step=cards");
  await page.getByText("＋ Add a card").click();
  await page.getByLabel("Nickname").fill("No date card");
  await page.getByLabel("Last 4 digits").fill("4444");
  await page.getByLabel("Current balance").fill("100");
  await page.getByLabel("Credit limit").fill("1000");
  await page.getByLabel("Interest rate (APR)").fill("20");
  await page.getByRole("button", { name: "Add card" }).click();
  const panel = page.getByRole("article", { name: "No date card ••4444" });
  await panel.getByRole("link", { name: "No due day — add it" }).click();
  await expect(page.getByLabel("Payment due day")).toBeFocused();
  await page.getByLabel("Payment due day").fill("12");
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByText("Card saved.", { exact: false })).toBeVisible();
  // Saving closes the edit form and shows the panel again.
  await expect(page).not.toHaveURL(/edit=/);
  const fixed = page.getByRole("article", { name: "No date card ••4444" });
  await expect(fixed).toContainText("Next payment");
  await expect(fixed.getByText("No due day — add it")).toHaveCount(0);
});

test("a card's payment settings can be changed on the Cards page", async ({ page }) => {
  await page.goto("/cards");
  const card = page.getByRole("article", { name: /Store card/ });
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
  await page.getByText("＋ Add a card").click();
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
