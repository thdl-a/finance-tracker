import { expect, test } from "./fixtures";

test("create profile → setup → plan and where you stand → update balance → undo", async ({ page }) => {
  // First run sends you to create a profile.
  await page.goto("/");
  await expect(page).toHaveURL(/\/profiles\?welcome=1/);
  await page.getByPlaceholder("Name, e.g. Alex").fill("E2E Person");
  await page.getByLabel("Birth year").fill("1990");
  await page.getByRole("button", { name: "Create" }).click();
  // A new profile chooses its PIN first (typed twice), then goes straight to setup.
  await expect(page.getByText("Choose a 4-digit PIN for this profile.")).toBeVisible();
  await page.getByRole("textbox", { name: "New PIN", exact: true }).fill("2468");
  await page.getByRole("textbox", { name: "The same PIN again" }).fill("2468");
  await page.getByRole("button", { name: "Save PIN and open" }).click();
  await expect(page).toHaveURL(/\/setup/);
  await expect(page.getByRole("heading", { name: "Setup", exact: true })).toBeVisible();
  // First visit: a welcome, then the steps.
  await expect(page.getByRole("heading", { name: "Let's set up your plan" })).toBeVisible();
  // Two ways to set up: this profile goes through every step (quick setup has its own spec).
  await expect(page.getByText("About 10 minutes")).toBeVisible();
  await page.getByRole("button", { name: "Start full setup" }).click();
  await expect(page).toHaveURL(/step=accounts/);

  // Income: the wizard's first screen adds it, the next screens fill in the rest.
  await page.goto("/setup?step=income");
  await page.getByLabel("Employer / source").fill("Acme");
  await page.getByLabel("Take-home pay per paycheck").fill("2,000");
  await page.getByRole("button", { name: "Add income & continue" }).click();
  await expect(page.getByText("Acme saved.")).toBeVisible();
  await expect(page).toHaveURL(/step=income&item=\d+&screen=2/);

  // Checking account
  await page.goto("/setup?step=accounts");
  await page.getByLabel("Name", { exact: true }).fill("TD Checking");
  await page.getByLabel("Current balance (or value)").fill("3000");
  await page.getByRole("button", { name: "Add account & continue" }).click();
  await expect(page.getByText("TD Checking saved.")).toBeVisible();

  // Card from the catalog: name, last 4 and balance first, then the rate and limit.
  await page.goto("/setup?step=cards");
  const flex = await page.locator("option", { hasText: "Chase Freedom Flex" }).getAttribute("value");
  await page.locator('select[name="cardProductId"]').selectOption(flex!);
  await page.getByLabel("Last 4 digits").fill("1234");
  await page.getByLabel("Current balance").fill("500");
  await page.getByRole("button", { name: "Add card & continue" }).click();
  await expect(page).toHaveURL(/step=cards&item=\d+&screen=2/);
  await page.getByLabel("Credit limit").fill("5000");
  await page.getByLabel("Interest rate (APR)").fill("24.99");
  await page.getByRole("button", { name: "Save & continue" }).click();
  await expect(page).toHaveURL(/step=cards&item=\d+&screen=3/);
  await expect(page.getByRole("main").getByText("Chase Freedom Flex ••1234").first()).toBeVisible();

  // Your plan is the home page now.
  await page.goto("/");
  await expect(page.getByRole("heading", { level: 1, name: "Dashboard" })).toBeVisible();

  // Where you stand (on the dashboard): 3,000 − 500
  const stand = page.locator("section").filter({ has: page.getByRole("heading", { name: "Where you stand" }) });
  await expect(stand.getByText("$2,500.00").first()).toBeVisible();
  await expect(stand.getByText("10%")).toBeVisible(); // utilization

  // Pay off the card
  await page.goto("/balances?edit=1");
  await page.locator('input[name^="bal_"]').nth(1).fill("0");
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByText("1 balance saved.")).toBeVisible();
  await page.goto("/");
  await expect(stand.getByText("$3,000.00").first()).toBeVisible();

  // Undo from the sidebar (a change this recent gets a one-click button)
  await page.getByRole("button", { name: /Undo/ }).click();
  await expect(stand.getByText("$2,500.00").first()).toBeVisible();

  // History shows it, with Redo available
  await page.goto("/history");
  await expect(page.getByRole("main").getByText("Undo: Updated 1 balance")).toBeVisible();
  await expect(page.getByRole("main").getByRole("button", { name: "Redo" })).toBeVisible();
  // …and the sidebar offers Redo too.
  await expect(page.getByRole("complementary").getByRole("button", { name: /Redo/ })).toBeVisible();

  // Cards & rewards: this quarter's Freedom Flex categories come from the bundled calendar when it
  // covers today; otherwise enter them by hand. Then mark the quarter activated.
  await page.goto("/cards");
  await expect(page.getByRole("heading", { name: "Rotating categories" })).toBeVisible();
  const current = page.locator('td[data-current="true"]').first();
  if (await current.getByText("Enter manually").count()) {
    await current.getByText("Enter manually").click();
    await current.getByLabel("Groceries").check();
    await current.getByRole("button", { name: "Save", exact: true }).click();
  }
  // The alert links to the card company's activation page and marks it done from there.
  await page.goto("/");
  const alert = page.getByRole("status").filter({ hasText: /Freedom Flex ••1234: .*bonus/ });
  await expect(alert.getByRole("link", { name: /Activate on the card's site/ })).toHaveAttribute("href", "https://www.chasebonus.com");
  // Once this quarter's deadline has passed, the alert is about next quarter, which is under "Other quarters".
  const isNext = /it starts in \d+ days/.test((await alert.textContent()) ?? "");
  const now = new Date();
  const nextStart = new Date(Date.UTC(now.getFullYear(), (Math.floor(now.getMonth() / 3) + 1) * 3, 1)).toISOString().slice(0, 10);
  const cell = isNext ? page.locator(`td[data-quarter="${nextStart}"]`).first() : current;
  await alert.getByRole("button", { name: /I activated/ }).click();
  await expect(page.getByText(/Marked .*Freedom Flex ••1234's bonus activated\./)).toBeVisible();
  await expect(page.getByRole("status").filter({ hasText: /Freedom Flex ••1234: .*bonus/ })).toHaveCount(0);
  await page.goto("/cards");
  if (isNext) await page.locator("summary", { hasText: "Other quarters" }).click();
  await expect(cell.getByText(/✓ ••1234 activated/)).toBeVisible();
  // The card itself shows this quarter only.
  if (!isNext) await expect(page.getByRole("article", { name: /Freedom Flex ••1234/ })).toContainText("✓ Activated");
  // Taking it back asks first, and can be undone.
  page.once("dialog", (d) => d.accept());
  await cell.getByRole("button", { name: /Mark ••1234's .* not activated/ }).click();
  await expect(cell.getByRole("button", { name: /I activated ••1234/ })).toBeVisible();
  await page.locator('[aria-live="polite"]').getByRole("button", { name: "Undo" }).click();
  await expect(cell.getByText(/✓ ••1234 activated/)).toBeVisible();
  if (await current.getByText("Groceries", { exact: true }).count()) {
    const groceriesRow = page.locator("tr", { hasText: "Groceries" }).first();
    await expect(groceriesRow).toContainText("Freedom Flex");
    await expect(groceriesRow).toContainText("5%");
  }

  // Split balance: put part of the card on a 0% balance transfer; the payoff plan shows that part.
  await page.getByText("Add a promotion or split balance").click();
  await page.getByLabel("Ends on month").selectOption("6");
  await page.getByLabel("Ends on day").selectOption("30");
  await page.getByLabel("Ends on year").selectOption("2030");
  await page.getByLabel("Amount owed on this promo").fill("200");
  await page.getByRole("button", { name: "Add", exact: true }).click();
  await expect(page.getByText(/of the .* card balance is on this special rate/)).toBeVisible();
  await page.goto("/debt");
  await expect(page.getByRole("main").getByText(/– balance transfer/).first()).toBeVisible();
  // Automatic pays the regular part in full when only part of the card is at 0%, so only the 0% part is debt.
  await expect(page.getByRole("main").getByText(/– purchases/)).toHaveCount(0);
});
