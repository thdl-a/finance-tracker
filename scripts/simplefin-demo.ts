/**
 * Try the SimpleFIN client against SimpleFIN Bridge's public demo data. Manual only, never run in CI:
 *   npx tsx scripts/simplefin-demo.ts [setup-token]
 *
 * Without an argument it uses the protocol page's reusable demo token (which may be retired: it
 * redirected to the Bridge home page in December 2026). Get a single-use demo token from
 * https://beta-bridge.simplefin.org/info/developers and pass it instead.
 *
 * Claims the token, fetches the last 30 days (pending included), and prints each account, three
 * sample transactions with their SimpleFIN signs, and the values the app would store. The Access
 * URL is never printed. Don't pass a token for real bank data here: this prints transactions.
 */
import { formatMoney } from "@/core/money";
import { claimAccessUrl, fetchAccounts, parseAccessUrl, SimplefinError } from "@/simplefin/client";
import { balanceCentsFor, parseAmountCents, transactionsFor } from "@/simplefin/mapping";

const REUSABLE_DEMO_TOKEN = "aHR0cHM6Ly9icmlkZ2Uuc2ltcGxlZmluLm9yZy9zaW1wbGVmaW4vY2xhaW0vZGVtbw==";

const iso = (s: number | undefined) => (s ? new Date(s * 1000).toISOString().replace(".000Z", "Z") : "-");

async function main() {
  const token = process.argv[2] ?? REUSABLE_DEMO_TOKEN;
  let accessUrl: string;
  try {
    accessUrl = await claimAccessUrl(token);
  } catch (err) {
    console.error(`Claim failed: ${err instanceof Error ? err.message : String(err)}`);
    if (!process.argv[2]) console.error("Get a single-use demo token at https://beta-bridge.simplefin.org/info/developers and pass it as an argument.");
    process.exit(1);
  }
  const access = parseAccessUrl(accessUrl);
  console.log(`Claimed. Access URL points to ${access.baseUrl} (credentials hidden).\n`);

  const end = Math.floor(Date.now() / 1000);
  const set = await fetchAccounts(access, { startDate: end - 30 * 86_400, endDate: end, pending: true });

  console.log("ACCOUNTS (as SimpleFIN sends them)");
  console.table(
    set.accounts.map((a) => ({
      id: a.id,
      name: a.name,
      org: a.org.name ?? "",
      currency: a.currency,
      balance: a.balance,
      "available-balance": a.availableBalance ?? "",
      "balance-date": iso(a.balanceDate),
      txns: a.transactions.length,
      pending: a.transactions.filter((t) => t.pending || t.posted === 0).length,
      "with transacted_at": a.transactions.filter((t) => t.transactedAt).length,
    })),
  );
  console.log("errors:", set.errors.length ? set.errors : "(none)");
  if (set.errlist.length) console.log("errlist:", set.errlist);

  for (const a of set.accounts) {
    const looksLikeCard = /card|credit/i.test(a.name);
    console.log(`\n=== ${a.name} (${a.id}) — mapped as ${looksLikeCard ? "credit_card, liability" : "checking, asset"}`);
    console.log("Sample transactions (SimpleFIN: positive = money INTO the account):");
    console.table(
      a.transactions.slice(0, 3).map((t) => ({
        id: t.id,
        posted: iso(t.posted),
        transacted_at: iso(t.transactedAt),
        amount: t.amount,
        sign: parseAmountCents(t.amount) < 0 ? "negative" : parseAmountCents(t.amount) > 0 ? "positive" : "zero",
        description: t.description,
        payee: t.payee ?? "",
        memo: t.memo ?? "",
        pending: t.pending,
      })),
    );
    try {
      const bal = balanceCentsFor(a, { isLiability: looksLikeCard, flipSign: false });
      console.log(`App balance: ${bal.balanceCents} cents (${formatMoney(bal.balanceCents)}) as of ${bal.asOf ?? "-"}, currency ${bal.currency}`);
    } catch (err) {
      console.log(`App balance: error: ${err instanceof Error ? err.message : String(err)}`);
    }
    const mapped = transactionsFor(a, { remoteAccountId: a.id, accountType: looksLikeCard ? "credit_card" : "checking", flipSign: false, transactionsFrom: null });
    if (mapped.accountError) console.log(`Not synced: ${mapped.accountError}`);
    console.log(
      `App transactions (positive = money OUT): ${mapped.transactions.length} kept, ${mapped.skippedPending} pending skipped, ${mapped.errors.length} errors, ${mapped.skippedDuplicates} duplicate ids`,
    );
    console.table(
      mapped.transactions.slice(0, 3).map((t) => ({ date: t.date, amountCents: t.amountCents, merchant: t.merchant, isTransfer: t.isTransfer, externalId: t.externalId })),
    );
  }
}

main().catch((err) => {
  console.error(err instanceof SimplefinError ? `${err.code}: ${err.message}` : err);
  process.exit(1);
});
