import { and, asc, eq, inArray, lt, lte, sql } from "drizzle-orm";
import type { DB } from "@/db/client";
import { getBatchChanges } from "@/db/history";
import { accounts, balanceSnapshots, cardProducts, changeLog, creditCards, incomeSources, loans, recurringExpenses } from "@/db/schema";
import { formatDate } from "@/core/dates";
import { formatMoney } from "@/core/money";
import { describeChange, type ChangeItem, type LoggedChange, type Lookup } from "./describe";

type Row = Record<string, unknown>;

/** A big import would be thousands of rows: the first ones show, and the rest are counted. */
export const MAX_ITEMS = 40;

/** Names by id from the tables now, plus rows that only exist in these changes (e.g. a deleted account). */
async function buildLookup(db: DB, changes: LoggedChange[]): Promise<Lookup> {
  const [acct, card, loan, product, income, bill] = await Promise.all([
    db.select({ id: accounts.id, name: accounts.name }).from(accounts),
    db.select({ id: creditCards.id, accountId: creditCards.accountId }).from(creditCards),
    db.select({ id: loans.id, accountId: loans.accountId }).from(loans),
    db.select({ id: cardProducts.id, name: cardProducts.name }).from(cardProducts),
    db.select({ id: incomeSources.id, name: incomeSources.name }).from(incomeSources),
    db.select({ id: recurringExpenses.id, name: recurringExpenses.name }).from(recurringExpenses),
  ]);
  const map = (table: string, key: string, rows: Row[]) =>
    new Map<unknown, unknown>([...changes.filter((c) => c.tableName === table).map((c) => (c.after ?? c.before)!), ...rows].map((r) => [r.id, r[key]]));
  const names = {
    account: map("accounts", "name", acct),
    card: map("credit_cards", "accountId", card),
    loan: map("loans", "accountId", loan),
    product: map("card_products", "name", product),
    income: map("income_sources", "name", income),
    bill: map("recurring_expenses", "name", bill),
  };
  const get = (m: Map<unknown, unknown>) => (id: unknown) => (id == null ? null : ((m.get(id) as string | undefined) ?? null));
  const account = get(names.account);

  // The balance each new one replaced: the latest one up to its date that was there before it.
  const added = changes.filter((c) => c.tableName === "balance_snapshots" && c.action === "insert" && c.after).map((c) => c.after!);
  const previous = new Map<unknown, Row>();
  if (added.length) {
    const earlier = await db
      .select()
      .from(balanceSnapshots)
      .where(
        and(
          inArray(balanceSnapshots.accountId, [...new Set(added.map((r) => Number(r.accountId)))]),
          lt(balanceSnapshots.id, Math.max(...added.map((r) => Number(r.id)))),
          lte(balanceSnapshots.asOf, added.map((r) => String(r.asOf)).sort().at(-1)!),
        ),
      )
      .orderBy(asc(balanceSnapshots.asOf), asc(balanceSnapshots.id));
    for (const r of added) {
      const prev = earlier.filter((s) => s.accountId === r.accountId && s.id < Number(r.id) && s.asOf <= String(r.asOf)).at(-1);
      if (prev) previous.set(r.id, prev);
    }
  }
  return {
    account,
    card: (id) => account(names.card.get(id)),
    loan: (id) => account(names.loan.get(id)),
    product: get(names.product),
    income: get(names.income),
    bill: get(names.bill),
    previousBalance: (r) => previous.get(r.id) ?? null,
  };
}

/** What one History entry changed, in plain words. */
export async function batchDetails(db: DB, batchId: number): Promise<{ items: ChangeItem[]; more: number }> {
  const changes = await getBatchChanges(db, batchId);
  const shown = changes.slice(0, MAX_ITEMS);
  const look = await buildLookup(db, changes);
  return { items: shown.map((c) => describeChange(c, look)), more: changes.length - shown.length };
}

/**
 * A line that tells apart entries that only say "Updated 11 balances": the date they're for and the
 * first balances. Keyed by entry.
 */
export async function balanceHints(db: DB, batchIds: number[]): Promise<Map<number, { date: string; text: string }>> {
  const out = new Map<number, { date: string; text: string }>();
  if (batchIds.length === 0) return out;
  const rows = await db
    .select({ batchId: changeLog.batchId, after: changeLog.after, n: sql<number>`count(*) over (partition by ${changeLog.batchId})`, nth: sql<number>`row_number() over (partition by ${changeLog.batchId} order by ${changeLog.id})` })
    .from(changeLog)
    .where(and(inArray(changeLog.batchId, batchIds), eq(changeLog.tableName, "balance_snapshots"), eq(changeLog.action, "insert")));
  const name = new Map((await db.select({ id: accounts.id, name: accounts.name }).from(accounts)).map((a) => [a.id, a.name]));
  for (const id of batchIds) {
    const first = rows.filter((r) => r.batchId === id && Number(r.nth) <= 2 && r.after).sort((a, b) => Number(a.nth) - Number(b.nth));
    if (!first.length) continue;
    const more = Number(first[0].n) - first.length;
    const list = first.map((r) => `${name.get(Number(r.after!.accountId)) ?? "A deleted account"} ${formatMoney(Number(r.after!.balanceCents))}`);
    out.set(id, { date: formatDate(String(first[0].after!.asOf)), text: `${list.join(", ")}${more > 0 ? ` and ${more} more` : ""}` });
  }
  return out;
}
