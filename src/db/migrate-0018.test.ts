/**
 * Migration 0018 rebuilds credit_cards, loans, recurring_expenses and savings_goals (columns become
 * nullable). SQLite ignores `PRAGMA foreign_keys` inside the migration's transaction, so this checks
 * that rows pointing at the rebuilt tables survive: card promotions (ON DELETE CASCADE) and the
 * housing → mortgage link (ON DELETE SET NULL).
 */
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { migrateDb, openDbFile, releaseFileHandles, type OpenDb } from "./client";

const dirs: string[] = [];
const opened: OpenDb[] = [];
afterAll(async () => {
  for (const o of opened) o.client.close();
  // On Windows the file stays locked until its handle is garbage-collected (as closeConnection does).
  await releaseFileHandles();
  for (const d of dirs) rmSync(d, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
});

/** A copy of the migrations folder holding only the migrations before `tag`. */
function migrationsBefore(tag: string): string {
  const dir = mkdtempSync(path.join(tmpdir(), "finance-mig-"));
  dirs.push(dir);
  cpSync(path.resolve("drizzle"), dir, { recursive: true });
  const journalPath = path.join(dir, "meta", "_journal.json");
  const journal = JSON.parse(readFileSync(journalPath, "utf8")) as { entries: { tag: string }[] };
  const idx = journal.entries.findIndex((e) => e.tag === tag);
  expect(idx).toBeGreaterThan(0);
  journal.entries = journal.entries.slice(0, idx);
  writeFileSync(journalPath, JSON.stringify(journal));
  return dir;
}

describe("migration 0018 (setup Add later)", () => {
  it("keeps card promotions and the mortgage link when tables are rebuilt", async () => {
    const dataDir = mkdtempSync(path.join(tmpdir(), "finance-mig-db-"));
    dirs.push(dataDir);
    const open = openDbFile(path.join(dataDir, "test.db"));
    opened.push(open);
    await open.client.execute("PRAGMA foreign_keys = ON");

    const prev = process.env.MIGRATIONS_DIR;
    try {
      process.env.MIGRATIONS_DIR = migrationsBefore("0018_setup_add_later");
      await migrateDb(open);
      const x = (sql: string) => open.client.execute(sql);
      await x("INSERT INTO accounts (id, name, type) VALUES (1, 'Card', 'credit_card'), (2, 'Mortgage', 'loan')");
      await x("INSERT INTO credit_cards (id, account_id, last4, credit_limit_cents, apr) VALUES (1, 1, '1234', 500000, 0.25)");
      await x("INSERT INTO card_promotions (credit_card_id, kind, ends_on, promo_apr) VALUES (1, 'intro_apr', '2027-06-01', 0)");
      await x("INSERT INTO loans (id, account_id, loan_type, rate, monthly_payment_cents) VALUES (1, 2, 'mortgage', 0.06, 150000)");
      await x("INSERT INTO housing (mode, mortgage_loan_id) VALUES ('own', 1)");
      await x("INSERT INTO recurring_expenses (name, amount_cents) VALUES ('Phone', 5000)");
      await x("INSERT INTO savings_goals (name, target_cents) VALUES ('Trip', 200000)");

      process.env.MIGRATIONS_DIR = path.resolve("drizzle");
      await migrateDb(open);

      expect((await x("SELECT COUNT(*) AS n FROM card_promotions")).rows[0].n).toBe(1);
      expect((await x("SELECT mortgage_loan_id FROM housing")).rows[0].mortgage_loan_id).toBe(1);
      expect((await x("SELECT apr, credit_limit_cents FROM credit_cards")).rows[0]).toMatchObject({ apr: 0.25, credit_limit_cents: 500000 });
      expect((await x("SELECT amount_cents FROM recurring_expenses")).rows[0].amount_cents).toBe(5000);
      expect((await x("SELECT target_cents FROM savings_goals")).rows[0].target_cents).toBe(200000);
      // The columns accept "not added yet" now.
      await x("INSERT INTO credit_cards (account_id, last4) VALUES (2, '9999')");
      expect((await x("PRAGMA foreign_keys")).rows[0].foreign_keys).toBe(1);
    } finally {
      if (prev === undefined) delete process.env.MIGRATIONS_DIR;
      else process.env.MIGRATIONS_DIR = prev;
    }
  });
});
