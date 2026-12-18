import { expect, test } from "@playwright/test";
import { startFakeSimplefin, type FakeSimplefin, type WireAccount } from "../src/simplefin/fake-server";

// Runs after core-flow (alphabetical): the profile has "TD Checking". Everything here is fictional and
// goes to a fake SimpleFIN server on loopback. The test undoes its sync and disconnects at the end.
const FAKE_PORT = 3219; // matches FAKE_SIMPLEFIN_PORT in playwright.config.ts
const daysAgo = (n: number) => Math.floor(Date.now() / 1000) - n * 86400;

function accounts(): WireAccount[] {
  return [
    {
      id: "ACT-e2e-checking",
      name: "Everyday Checking",
      currency: "USD",
      balance: "2450.17",
      "balance-date": daysAgo(0),
      org: { name: "Example Community Bank", domain: "bank.example" },
      transactions: [
        { id: "E1", posted: daysAgo(3), amount: "-64.20", description: "GREENLEAF MARKET #0421" },
        { id: "E2", posted: daysAgo(2), amount: "-12.00", description: "CORNER BISTRO" },
      ],
    },
    {
      id: "ACT-e2e-card",
      name: "Example Rewards Card",
      currency: "USD",
      balance: "-512.34",
      "balance-date": daysAgo(0),
      org: { name: "Example Community Bank", domain: "bank.example" },
      transactions: [],
    },
  ];
}

let fake: FakeSimplefin;
test.beforeAll(async () => {
  fake = await startFakeSimplefin({ port: FAKE_PORT, accounts: accounts(), claimToken: "e2e-claim" });
});
test.afterAll(async () => {
  await fake?.close();
});

test("bank sync: connect, match an account, preview, save and sync, undo it from History, disconnect", async ({ page }) => {
  await page.goto("/bank-sync");
  await page.getByLabel("Setup token").fill(fake.setupToken);
  await page.getByRole("button", { name: "Connect" }).click();
  // Once connected, the page moves on to matching accounts.
  const checking = page.getByRole("group", { name: "Everyday Checking" });
  await expect(checking).toContainText("Example Community Bank, SimpleFIN shows $2,450.17");
  await checking.getByLabel("Feeds").selectOption({ label: "TD Checking" });
  await checking.getByLabel("Transactions from").fill(new Date(daysAgo(10) * 1000).toISOString().slice(0, 10));
  await page.getByRole("group", { name: "Example Rewards Card" }).getByLabel("Feeds").selectOption({ label: "Don't sync" });

  await page.getByRole("button", { name: "Preview" }).click();
  const preview = page.getByRole("region", { name: "Preview" });
  await expect(preview).toContainText("Balance $2,450.17");
  await expect(preview).toContainText("2 transactions");
  await expect(preview).toContainText("$64.20"); // spending shows positive

  await page.getByRole("button", { name: "Save and sync" }).click();
  // Saved: the page now shows the link and the first sync's result.
  await expect(page.getByText(/Last synced .*: 2 transactions and 1 balance\./)).toBeVisible();
  await expect(page.getByRole("listitem").filter({ hasText: "TD Checking from Everyday Checking" })).toBeVisible();

  // One History entry, which can be undone there.
  await page.goto("/history");
  // While the sync is in effect, the sidebar sends you here instead of undoing the link under it in one click.
  await expect(page.getByRole("link", { name: "Undo an older change in History" })).toBeVisible();
  await expect(page.getByRole("complementary").getByRole("button", { name: /Undo Linked 1 account to SimpleFIN/ })).toHaveCount(0);
  const entry = page.getByRole("listitem").filter({ hasText: "Synced 2 transactions and 1 balance from SimpleFIN" });
  await entry.getByRole("button", { name: "Undo" }).click();
  await expect(page.getByText("Undo: Synced 2 transactions and 1 balance from SimpleFIN")).toBeVisible();
  // The sidebar Undo skips bank-sync entries: it offers your own last change.
  await expect(page.getByRole("complementary").getByRole("button", { name: /Undo Linked 1 account to SimpleFIN/ })).toBeVisible();

  // Sync now within the hour is refused, with a reason.
  await page.goto("/bank-sync");
  await page.getByRole("button", { name: "Sync now" }).click();
  await expect(page.getByRole("alert").filter({ hasText: "Synced less than an hour ago" })).toBeVisible();

  page.once("dialog", (d) => d.accept());
  await page.getByRole("button", { name: "Disconnect" }).click();
  // Back to the start: connecting again needs a new setup token.
  await expect(page.getByLabel("Setup token")).toBeVisible();
});
