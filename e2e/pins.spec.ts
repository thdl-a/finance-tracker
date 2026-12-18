import { expect, test } from "./fixtures";

// Runs after core-flow (alphabetical), whose profile "E2E Person" chose PIN 2468.
const PIN = "2468";

test("a locked profile asks for its PIN, shows nothing of it, and goes back to the page asked for", async ({ page, context }) => {
  await context.clearCookies(); // a browser that never entered the PIN
  await page.goto("/bills");
  await expect(page).toHaveURL(/\/unlock\?next=%2Fbills$/);
  await expect(page.getByRole("heading", { name: "E2E Person" })).toBeVisible();
  await expect(page.getByRole("button", { name: /^Undo/ })).toHaveCount(0);

  await page.getByRole("textbox", { name: "PIN", exact: true }).fill("1111");
  await page.getByRole("button", { name: "Open", exact: true }).click();
  await expect(page.getByText("That PIN isn't right.")).toBeVisible();

  await page.getByRole("textbox", { name: "PIN", exact: true }).fill(PIN);
  await page.getByRole("button", { name: "Open", exact: true }).click();
  await expect(page).toHaveURL(/\/bills$/);
  await expect(page.getByRole("heading", { level: 1, name: "Bills" })).toBeVisible();

  // Lock: the PIN is needed again.
  await page.getByRole("button", { name: "Lock E2E Person" }).click();
  await expect(page).toHaveURL(/\/unlock/);
  await page.goto("/");
  await expect(page).toHaveURL(/\/unlock/);
});

test("it locks itself after 5 minutes without use", async ({ page }) => {
  await page.clock.install();
  await page.goto("/bills");
  await expect(page.getByRole("heading", { level: 1, name: "Bills" })).toBeVisible();
  // The idle timer starts once the page is running in the browser, which can be after the heading shows.
  await expect(async () => {
    await page.clock.fastForward("05:10");
    await expect(page).toHaveURL(/\/unlock\?next=%2Fbills$/, { timeout: 2_000 });
  }).toPass({ timeout: 30_000 });
  await expect(page.getByRole("textbox", { name: "PIN", exact: true })).toBeVisible();
});

test("another profile has its own PIN; switching away locks; a locked profile can't be changed", async ({ page }) => {
  await page.goto("/profiles");
  await page.getByPlaceholder("Name, e.g. Alex").fill("Second Person");
  await page.getByLabel("Birth year").first().fill("1985");
  await page.getByRole("button", { name: "Create" }).click();
  await expect(page.getByRole("heading", { name: "Second Person" })).toBeVisible();
  await page.getByRole("textbox", { name: "New PIN", exact: true }).fill("1357");
  await page.getByRole("textbox", { name: "The same PIN again" }).fill("1350");
  await page.getByRole("button", { name: "Save PIN and open" }).click();
  await expect(page.getByText("The two PINs don't match.")).toBeVisible();
  await page.getByRole("textbox", { name: "New PIN", exact: true }).fill("1357");
  await page.getByRole("textbox", { name: "The same PIN again" }).fill("1357");
  await page.getByRole("button", { name: "Save PIN and open" }).click();
  await expect(page).toHaveURL(/\/setup/);

  // E2E Person is locked now: on Profiles it shows only its name, with no way to change it.
  await page.goto("/profiles");
  const first = page.getByRole("listitem").filter({ hasText: "E2E Person" });
  await expect(first.getByText("locked")).toBeVisible();
  await expect(first.getByText("Edit, make a copy, or delete")).toHaveCount(0);

  // Switching back asks for E2E Person's PIN.
  await first.getByRole("button", { name: "Open", exact: true }).click();
  await expect(page).toHaveURL(/\/unlock/);
  await expect(page.getByRole("heading", { name: "E2E Person" })).toBeVisible();
  await page.getByRole("textbox", { name: "PIN", exact: true }).fill(PIN);
  await page.getByRole("button", { name: "Open", exact: true }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Dashboard" })).toBeVisible();

  // Second Person is the locked one now.
  await page.goto("/profiles");
  const second = page.getByRole("listitem").filter({ hasText: "Second Person" });
  await expect(second.getByText("locked")).toBeVisible();
});
