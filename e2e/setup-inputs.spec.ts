import { type Page } from "@playwright/test";
import { expect, test } from "./fixtures";

// Runs after core-flow and phase2 (alphabetical): a profile with a card already exists.

const next = (page: Page) => page.getByRole("button", { name: "Save & continue" }).click();
/** A wizard question's own Add later / Skip / Undo buttons. */
const control = (page: Page, field: string, name: string) => page.locator(`[data-wizard-field="${field}"]`).getByRole("button", { name, exact: true });
const atScreen = (page: Page, n: number) => expect(page).toHaveURL(new RegExp(`step=cards&item=\\d+&screen=${n}`));

/** Cards exist already, so the step asks first. */
async function startNewCard(page: Page) {
  await page.goto("/setup?step=cards");
  await expect(page.getByText("Do you have another card to add?")).toBeVisible();
  await page.getByRole("link", { name: "＋ Yes, add another" }).click();
  await expect(page).toHaveURL(/step=cards&screen=1/);
}

test("card setup, a few questions at a time: statement, pay strategy and a deferred-interest promo", async ({ page }) => {
  await startNewCard(page);
  await page.getByLabel("Nickname").fill("Store card");
  await page.getByLabel("Last 4 digits").fill("9876");
  await page.getByLabel("Current balance").fill("1200");
  await page.getByRole("button", { name: "Add card & continue" }).click();
  await atScreen(page, 2);
  await expect(page.getByRole("heading", { name: "Store card ••9876 · Paying it" })).toBeVisible();
  await page.getByLabel("Payment due day").fill("15");
  await page.getByLabel("Interest rate (APR)").fill("29.99");
  await page.getByLabel("Credit limit").fill("3000");
  await next(page);
  await atScreen(page, 3);
  await page.getByLabel(/^Statement balance/).fill("1000");
  await page.getByLabel(/^Day your statement closes/).fill("20");
  await next(page);
  await atScreen(page, 4);
  await expect(page.getByLabel("I usually pay")).toHaveValue("auto");
  await page.getByLabel("I usually pay").selectOption("minimum");
  await page.getByRole("textbox", { name: /^Extra payment/ }).fill("50");
  await next(page);
  await atScreen(page, 5);
  // Back keeps what was saved.
  await page.getByRole("link", { name: "← Back" }).click();
  await atScreen(page, 4);
  await expect(page.getByLabel("I usually pay")).toHaveValue("minimum");
  await next(page);
  await atScreen(page, 5);
  await page.getByText("Yes, add it").click();
  await page.getByRole("combobox", { name: "Type", exact: true }).selectOption("deferred_interest");
  const year = String(new Date().getFullYear() + 1);
  await page.getByLabel("Ends on month").selectOption("6");
  await page.getByLabel("Ends on day").selectOption("30");
  await page.getByLabel("Ends on year").selectOption(year);
  await page.getByLabel("Amount owed on this promo").fill("800");
  await page.getByRole("button", { name: "Add special rate & continue" }).click();
  await atScreen(page, 6);
  await next(page);
  await expect(page.getByRole("status").filter({ hasText: "Store card ••9876 is saved." })).toBeVisible();

  const panel = page.getByRole("article", { name: "Store card ••9876" });
  await expect(panel).toContainText("$1,200.00 owed");
  await expect(panel).toContainText("40% used");
  await expect(panel).toContainText("Pays the minimum");
  await expect(panel).toContainText("includes $50.00 extra");
  await expect(panel).toContainText(/Suggested: pay \$[\d,.]+ a month on this card to clear \$800\.00 by Jun 30, \d{4}/);
  await expect(panel).toContainText(`until Jun 30, ${year} on $800.00`);

  // Delete is inside Edit, not on the panel.
  await expect(panel.getByRole("button", { name: "Delete" })).toHaveCount(0);
  await panel.getByRole("link", { name: "Edit Store card ••9876" }).click();
  await expect(page.getByRole("button", { name: "Delete" })).toBeVisible();
});

test("Add later leaves a field for later and links to it; Skip hides it until undone", async ({ page }) => {
  await startNewCard(page);
  await page.getByLabel("Nickname").fill("Later card");
  await page.getByLabel("Last 4 digits").fill("3333");
  await page.getByLabel("Current balance").fill("300");
  await page.getByRole("button", { name: "Add card & continue" }).click();
  await atScreen(page, 2);
  await page.getByLabel("Payment due day").fill("5");
  await control(page, "apr", "Add later").click();
  await expect(page.getByText("Adding later")).toBeVisible();
  await expect(page.getByLabel("Interest rate (APR)")).toBeDisabled();
  // APR is needed for the plan, so it can't be skipped; the limit can.
  await expect(control(page, "apr", "Skip")).toHaveCount(0);
  await control(page, "limit", "Skip").click();
  await next(page);
  await atScreen(page, 3);
  // The rest of the card can wait too.
  for (const n of [3, 4]) {
    await atScreen(page, n);
    await page.getByRole("button", { name: "Add these later" }).click();
  }
  await atScreen(page, 5);
  await page.getByRole("link", { name: "No special rate, continue →" }).click();
  await atScreen(page, 6);
  await page.getByRole("button", { name: "Add these later" }).click();

  const done = page.locator("section", { hasText: "Later card ••3333 is saved." });
  await expect(done.getByRole("link", { name: "Interest rate (APR)", exact: true })).toBeVisible();
  // Skipped: not a reminder.
  await expect(done.getByRole("link", { name: "Credit limit", exact: true })).toHaveCount(0);

  // The reminder opens the card's full form at that field.
  await done.getByRole("link", { name: "Interest rate (APR)", exact: true }).click();
  await expect(page).toHaveURL(/edit=\d+&field=apr/);
  await expect(page.getByLabel("Interest rate (APR)")).toBeFocused();
  await page.getByLabel("Interest rate (APR)").fill("21.5");
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByText("Card saved.", { exact: false })).toBeVisible();
  await expect(page.getByRole("article", { name: "Later card ••3333" }).getByText("No interest rate yet")).toHaveCount(0);

  // Back on its screen, the skipped limit shows as skipped; Undo brings the input back.
  const cardId = (await page.getByRole("link", { name: "Edit Later card ••3333" }).getAttribute("href"))!.match(/edit=(\d+)/)![1];
  await page.goto(`/setup?step=cards&screen=2&item=${cardId}`);
  await expect(page.getByText("Skipped: doesn't apply")).toBeVisible();
  await expect(page.getByLabel("Credit limit")).toBeDisabled();
  await control(page, "limit", "Undo").click();
  await expect(page.getByLabel("Credit limit")).toBeEnabled();
  await page.getByLabel("Credit limit").fill("2000");
  await next(page);
  await atScreen(page, 3);
  await expect(page.getByRole("article", { name: "Later card ••3333" })).toContainText("15% used");
});

test("a card missing its due day says so, and the label opens the field to fix it", async ({ page }) => {
  await startNewCard(page);
  await page.getByLabel("Nickname").fill("No date card");
  await page.getByLabel("Last 4 digits").fill("4444");
  await page.getByLabel("Current balance").fill("100");
  await page.getByRole("button", { name: "Add card & continue" }).click();
  await atScreen(page, 2);
  await page.getByLabel("Credit limit").fill("1000");
  await page.getByLabel("Interest rate (APR)").fill("20");
  await next(page);
  await atScreen(page, 3);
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
  await page.getByRole("link", { name: "＋ Yes, add another" }).click();
  // A bill is one screen: name, amount, how often, date, paid with.
  await page.getByLabel("Name", { exact: true }).fill("Gas");
  await page.getByRole("textbox", { name: /^Amount/ }).fill("150");
  const store = await page.locator('select[name="paidWithAccountId"] option', { hasText: "Store card" }).getAttribute("value");
  await page.locator('select[name="paidWithAccountId"]').selectOption(store!);
  await page.getByRole("button", { name: "Add bill & continue" }).click();
  await expect(page.getByText("Gas is saved.")).toBeVisible();
  await expect(page.locator("li").filter({ hasText: "Gas" }).filter({ hasText: "$150.00" })).toContainText("(card due date)");
});

test("a form with a mistake keeps what you typed and says how to fix it", async ({ page }) => {
  await startNewCard(page);
  await page.getByLabel("Nickname").fill("Typo card");
  await page.getByLabel("Last 4 digits").fill("5555");
  await page.getByLabel("Current balance").fill("abc");
  await page.getByRole("button", { name: "Add card & continue" }).click();
  await expect(page.getByRole("main").getByRole("alert")).toHaveText("Current balance: enter a dollar amount, like 1250.00.");
  await expect(page.getByLabel("Nickname")).toHaveValue("Typo card");
  await expect(page.getByLabel("Last 4 digits")).toHaveValue("5555");
  await expect(page).toHaveURL(/step=cards&screen=1$/);
});
