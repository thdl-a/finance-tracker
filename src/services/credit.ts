/** Credit scores and card rewards balances. Writes go through change history. */
import { desc, eq } from "drizzle-orm";
import { z } from "zod";
import type { DB } from "@/db/client";
import { recordChanges } from "@/db/history";
import { accounts, CREDIT_BUREAUS, creditCards, creditScores, SCORE_MODELS } from "@/db/schema";
import { formatDate, today as todayFn } from "@/core/dates";
import { scoreTrend } from "@/core/credit";

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

export const CreditScoreInput = z.object({
  checkedOn: isoDate,
  score: z.number().int().min(300).max(900),
  bureau: z.enum(CREDIT_BUREAUS).nullish(),
  model: z.enum(SCORE_MODELS).nullish(),
  source: z.string().trim().max(80).nullish(),
});

export async function addCreditScore(db: DB, input: z.input<typeof CreditScoreInput>) {
  const v = CreditScoreInput.parse(input);
  if (v.checkedOn > todayFn()) throw new Error("Date checked can't be in the future.");
  return recordChanges(db, `Credit score ${v.score} on ${formatDate(v.checkedOn)}`, (rec) =>
    rec.insert(creditScores, { checkedOn: v.checkedOn, score: v.score, bureau: v.bureau ?? null, model: v.model ?? null, source: v.source ?? null }),
  );
}

export async function deleteCreditScore(db: DB, id: number) {
  return recordChanges(db, "Removed a credit score", (rec) => rec.delete(creditScores, id));
}

/** All scores, newest first, with the latest one's range and change. */
export async function loadCreditScores(db: DB) {
  const rows = await db.select().from(creditScores).orderBy(desc(creditScores.checkedOn), desc(creditScores.id));
  return { rows, trend: scoreTrend(rows) };
}

/** Points or miles not yet redeemed (cents for cash back), as of a date. Blank clears it. */
export async function setRewardsBalance(db: DB, cardId: number, balance: number | null, asOf: string = todayFn()) {
  if (balance != null && (!Number.isInteger(balance) || balance < 0)) throw new Error("Rewards balance: enter a whole number of 0 or more.");
  const [card] = await db.select().from(creditCards).where(eq(creditCards.id, cardId));
  if (!card) throw new Error("That card isn't there anymore. Refresh the page and try again.");
  const [acct] = await db.select().from(accounts).where(eq(accounts.id, card.accountId));
  return recordChanges(db, `Updated rewards balance: ${acct?.name ?? "card"} ••${card.last4}`, (rec) =>
    rec.update(creditCards, cardId, { rewardsBalance: balance, rewardsAsOf: balance == null ? null : asOf }),
  );
}
