/**
 * SimpleFIN data → app values. Pure functions: no I/O, no database.
 *
 * SIGN CONVENTIONS
 *   SimpleFIN: transaction `amount` POSITIVE = money INTO the account (protocol spec). `balance` is
 *   the account's balance with the same orientation, so an asset with money in it is positive and a
 *   credit card or loan with money owed is NEGATIVE.
 *   App: transaction amountCents POSITIVE = money OUT (ParsedTransaction); liability balances are
 *   stored POSITIVE = amount owed; asset balances positive = money you have.
 *   So by default: amountCents = -amount; asset balance = balance; liability balance = -balance.
 *   `flipSign` inverts the result for an institution that reports the other way round.
 *
 * WHAT THE DEMO SHOWED (beta-bridge.simplefin.org demo access, 2026-12-10, `scripts/simplefin-demo.ts`):
 *   - Demo accounts are a savings, a checking and an empty account; no credit card or loan, so the
 *     liability convention above comes from the protocol rule, not from observed card data.
 *   - Purchases are negative ("-78.85"), the paycheck positive ("2564.48"); one amount is "00.00"
 *     (leading zeros: parseAmountCents accepts it).
 *   - `posted` and `transacted_at` are equal, real times of day (e.g. 09:24:53Z), not midnights.
 *   - Transaction ids repeat across accounts (the same id in checking and savings), hence
 *     externalId = `<account id>:<txn id>`.
 *   - Extra fields: `payee` (clean name), `memo` (raw bank text, e.g. "LOCAL GROCER STORE #1133"),
 *     `mcc` (may be null). Some transactions are dated after end-date (the demo makes them up).
 *   - With no `version` parameter the answer is protocol v1 (`errors` + `org` per account); with
 *     `version=2` it is `errlist` + `connections` + `conn_id`. client.ts reads both.
 */
import type { AccountType } from "@/db/schema";
import { GENERIC_TRANSFER_PATTERNS } from "@/importers/mapping";
import { cleanMerchant } from "@/importers/normalize";
import { CARD_ISSUER_PAYMENT_PATTERNS, CARD_PAYMENT_PATTERNS } from "@/importers/presets";
import type { ImportRowError, Importer, ParsedTransaction } from "@/importers/types";
import type { SimplefinAccount, SimplefinTransaction } from "./client";

export const simplefinImporter: Importer = { id: "simplefin", label: "SimpleFIN Bridge", source: "simplefin" };

/** Account types whose transactions are synced. Every other type syncs its balance only. */
export const TRANSACTION_TYPES = ["checking", "savings", "hysa", "credit_card"] as const satisfies readonly AccountType[];

export function syncsTransactions(type: AccountType): boolean {
  return (TRANSACTION_TYPES as readonly AccountType[]).includes(type);
}

// ---------------------------------------------------------------- amounts

/**
 * Exact decimal string → integer cents: "12.34" → 1234, "-0.5" → -50, "1000" → 100000, "00.00" → 0.
 * No floating point. More than two decimals are rounded half away from zero ("0.005" → 1).
 * Throws on anything else: thousands separators, currency symbols, exponents, blanks.
 */
export function parseAmountCents(value: string): number {
  const s = value.trim();
  const m = /^([+-]?)(?:(\d+)(?:\.(\d*))?|\.(\d+))$/.exec(s);
  if (!m) throw new Error(`Invalid amount "${s.slice(0, 40)}"`);
  const whole = (m[2] ?? "").replace(/^0+(?=\d)/, "") || "0";
  const frac = m[3] ?? m[4] ?? "";
  const centsDigits = (frac + "00").slice(0, 2);
  const roundUp = frac.length > 2 && frac.charCodeAt(2) - 48 >= 5;
  const magnitude = Number(whole) * 100 + Number(centsDigits) + (roundUp ? 1 : 0);
  if (whole.length > 13 || !Number.isSafeInteger(magnitude)) throw new Error(`Amount too large "${s.slice(0, 40)}"`);
  return m[1] === "-" && magnitude !== 0 ? -magnitude : magnitude;
}

const negate = (cents: number) => (cents === 0 ? 0 : -cents);

// ---------------------------------------------------------------- dates

const pad = (n: number, w = 2) => String(n).padStart(w, "0");

/**
 * Unix seconds → `YYYY-MM-DD`.
 *
 * "utc" is for transaction dates. Aggregators usually carry a posting date that has no time of day
 * as midnight (or noon) UTC. Read in a US time zone, midnight UTC is the previous evening, so a
 * local reading would move every such transaction to the day before (and month-end ones into the
 * previous month). The cost: a real evening timestamp (say 9 pm Eastern = 02:00 UTC) lands on the
 * next day. Date-only values are the common case for bank data, and synced rows are matched by
 * externalId (account and transaction id), not by date, so a one-day slip never duplicates a row.
 *
 * "local" is for balance-date: a real moment ("balance as of now"), shown as the day it is where
 * this app runs.
 */
export function unixToIsoDate(seconds: number, mode: "utc" | "local"): string {
  if (!Number.isFinite(seconds) || seconds < 0) throw new Error(`Invalid Unix time ${seconds}`);
  const d = new Date(Math.floor(seconds) * 1000);
  return mode === "utc"
    ? `${pad(d.getUTCFullYear(), 4)}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`
    : `${pad(d.getFullYear(), 4)}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/**
 * The date a transaction is filed under: when it happened (`transacted_at`) when known, else when
 * it posted. The CSV presets also use the transaction date, so synced spending lands on the same
 * day (and month) as imported spending and as the purchase on the statement.
 */
export function transactionDate(txn: SimplefinTransaction): string {
  return unixToIsoDate(txn.transactedAt || txn.posted, "utc");
}

// ---------------------------------------------------------------- currency

/** Why this account can't be synced as a USD account, or null when it can. */
export function currencyProblem(account: Pick<SimplefinAccount, "name" | "currency">): string | null {
  const code = account.currency.trim();
  if (code.toUpperCase() === "USD") return null;
  const shown = code ? (code.length > 12 ? `${code.slice(0, 12)}…` : code) : "none given";
  return `"${account.name}" is not in US dollars (currency: ${shown}), so its transactions were not synced.`;
}

// ---------------------------------------------------------------- transactions

export interface AccountLink {
  /** The SimpleFIN account id (SimplefinAccount.id). */
  remoteAccountId: string;
  /** The app account's type: picks the card-payment rules and must be one of TRANSACTION_TYPES. */
  accountType: AccountType;
  /** Invert amounts for an institution that reports money out as positive. */
  flipSign: boolean;
  /** Cut-over date: keep transactions dated on or after it (YYYY-MM-DD); null keeps everything. */
  transactionsFrom: string | null;
}

export interface MappedTransactions {
  transactions: ParsedTransaction[];
  /** Transactions that couldn't be mapped (e.g. an unreadable amount). The rest still are. */
  errors: ImportRowError[];
  /** Set when the whole account was refused (not in USD); `transactions` is then empty. */
  accountError: string | null;
  skippedPending: number;
  skippedBeforeStart: number;
  /** Repeats of a transaction id already seen in this account (the first one is kept). */
  skippedDuplicates: number;
}

const compile = (patterns: string[]) => patterns.map((p) => new RegExp(p, "i"));
/** Bank side: generic transfers plus payments to card issuers ("... CREDIT CRD AUTOPAY"). */
const BANK_TRANSFER = compile([...GENERIC_TRANSFER_PATTERNS, ...CARD_ISSUER_PAYMENT_PATTERNS]);
/** Card side: generic transfers plus payments received ("AUTOMATIC PAYMENT - THANK YOU"). */
const CARD_TRANSFER = compile([...GENERIC_TRANSFER_PATTERNS, ...CARD_PAYMENT_PATTERNS]);

/**
 * One account's SimpleFIN transactions as importer rows (app sign convention). Skips pending ones
 * and those dated before `link.transactionsFrom`. A non-USD account yields no rows and an
 * `accountError` for the caller to show.
 */
export function transactionsFor(account: SimplefinAccount, link: AccountLink): MappedTransactions {
  if (account.id !== link.remoteAccountId) throw new Error("transactionsFor: the link is for a different SimpleFIN account.");
  if (!syncsTransactions(link.accountType)) throw new Error(`transactionsFor: ${link.accountType} accounts sync balances only.`);
  if (link.transactionsFrom !== null && !/^\d{4}-\d{2}-\d{2}$/.test(link.transactionsFrom)) {
    throw new Error("transactionsFor: transactionsFrom must be YYYY-MM-DD or null.");
  }
  const result: MappedTransactions = {
    transactions: [],
    errors: [],
    accountError: currencyProblem(account),
    skippedPending: 0,
    skippedBeforeStart: 0,
    skippedDuplicates: 0,
  };
  if (result.accountError) return result;

  const transferPatterns = link.accountType === "credit_card" ? CARD_TRANSFER : BANK_TRANSFER;
  const seen = new Set<string>();

  account.transactions.forEach((txn, index) => {
    const rowNumber = index + 1;
    const raw: Record<string, string> = {
      account: account.id,
      id: txn.id,
      posted: String(txn.posted),
      amount: txn.amount,
      description: txn.description,
      ...(txn.transactedAt ? { transacted_at: String(txn.transactedAt) } : {}),
      ...(txn.payee ? { payee: txn.payee } : {}),
      ...(txn.memo ? { memo: txn.memo } : {}),
    };
    if (txn.pending || txn.posted === 0) {
      result.skippedPending++;
      return;
    }
    if (seen.has(txn.id)) {
      result.skippedDuplicates++;
      return;
    }
    seen.add(txn.id);

    const date = transactionDate(txn);
    if (link.transactionsFrom !== null && date < link.transactionsFrom) {
      result.skippedBeforeStart++;
      return;
    }

    let remoteCents: number;
    try {
      remoteCents = parseAmountCents(txn.amount);
    } catch (e) {
      result.errors.push({ rowNumber, reason: e instanceof Error ? e.message : String(e), raw });
      return;
    }
    const outCents = negate(remoteCents); // SimpleFIN positive = money in; app positive = money out
    const amountCents = link.flipSign ? negate(outCents) : outCents;

    const description = txn.description || txn.payee || txn.memo || "";
    const texts = [description, txn.memo ?? ""].filter(Boolean);
    result.transactions.push({
      date,
      amountCents,
      currency: "USD",
      merchant: cleanMerchant(description) || "Unknown",
      description,
      isTransfer: texts.some((t) => transferPatterns.some((p) => p.test(t))),
      externalId: `${account.id}:${txn.id}`,
      raw,
      rowNumber,
    });
  });
  return result;
}

// ---------------------------------------------------------------- balances

export interface MappedBalance {
  /** App convention: assets positive = money you have; liabilities positive = amount owed. */
  balanceCents: number;
  /** Local date of `balance-date`, or null if SimpleFIN sent 0. */
  asOf: string | null;
  /** As SimpleFIN sent it, upper-cased. The caller compares it with the app account's currency. */
  currency: string;
}

/**
 * An account's balance in app terms. Throws for an unreadable balance. Currency is NOT checked
 * here (app accounts can be in CAD, GBP or EUR too): compare `currency` with the linked account's.
 */
export function balanceCentsFor(account: SimplefinAccount, opts: { isLiability: boolean; flipSign: boolean }): MappedBalance {
  const remote = parseAmountCents(account.balance);
  const base = opts.isLiability ? negate(remote) : remote;
  return {
    balanceCents: opts.flipSign ? negate(base) : base,
    asOf: account.balanceDate > 0 ? unixToIsoDate(account.balanceDate, "local") : null,
    currency: account.currency.trim().toUpperCase(),
  };
}

/**
 * The flipSign setting to suggest when linking. A liability that owes money should come out
 * positive: SimpleFIN normally reports it negative (no flip needed), so a POSITIVE remote balance
 * on a liability suggests this institution uses the other convention. It's only a hint (a card
 * with a credit balance is legitimately positive): let the user confirm. Assets: never flip.
 */
export function suggestedFlipSign(remoteBalanceCents: number, isLiability: boolean): boolean {
  return isLiability && remoteBalanceCents > 0;
}
