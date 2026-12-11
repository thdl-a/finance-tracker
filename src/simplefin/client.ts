/**
 * SimpleFIN Bridge protocol client (https://www.simplefin.org/protocol.html). Plain Node, no Next.js
 * imports, so it is easy to test and safe to load anywhere.
 *
 * The flow:
 *   1. The user makes a setup token at bridge.simplefin.org. It is base64 of a one-time claim URL.
 *   2. claimAccessUrl() POSTs to the claim URL. The answer is the Access URL,
 *      `https://user:pass@host/path`, which is the long-lived secret (see credentials.ts).
 *   3. fetchAccounts() GETs `{access URL}/accounts` with HTTP Basic auth.
 *
 * Secrets: the Access URL holds a username and password, and the setup token is a single-use key to
 * them. Neither is ever put into an error message: every SimplefinError message goes through redact().
 *
 * Only https URLs on bridge.simplefin.org and beta-bridge.simplefin.org are used. Tests and the e2e
 * suite talk to fake-server.ts on 127.0.0.1 instead: set SIMPLEFIN_ALLOW_HOST=127.0.0.1:<port> to
 * allow that one loopback host (http or https). The override is ignored when NODE_ENV is
 * "production" and for any host that is not loopback, so a stray environment variable can never
 * send the Access URL's password anywhere else.
 */
import { z } from "zod";

export const SIMPLEFIN_HOSTS = ["bridge.simplefin.org", "beta-bridge.simplefin.org"] as const;
/** SimpleFIN Bridge serves at most 90 days (start-date to end-date) per /accounts request. */
export const MAX_RANGE_DAYS = 90;
export const MAX_RANGE_SECONDS = MAX_RANGE_DAYS * 24 * 60 * 60;
export const DEFAULT_TIMEOUT_MS = 30_000;
/** Environment variable that allows one loopback host for tests (see the header comment). */
export const ALLOW_HOST_ENV = "SIMPLEFIN_ALLOW_HOST";

export type SimplefinErrorCode =
  | "invalid_token" // the setup token can't be decoded or points somewhere else
  | "token_used" // claim answered 403: already claimed, or never existed
  | "claim_failed" // claim answered something else that isn't an Access URL
  | "invalid_access_url"
  | "invalid_range" // bad start/end dates; thrown before any request is made
  | "payment_required" // /accounts answered 402
  | "access_revoked" // /accounts answered 403
  | "http_error" // any other non-2xx answer
  | "timeout"
  | "network"
  | "bad_response"; // 2xx, but not JSON we can read

export class SimplefinError extends Error {
  constructor(
    readonly code: SimplefinErrorCode,
    message: string,
    /** HTTP status, when the error came from an HTTP answer. */
    readonly status?: number,
  ) {
    super(redact(message));
    this.name = "SimplefinError";
  }
}

/**
 * Hide credentials in text meant for messages or logs: `scheme://user:pass@` becomes `scheme://***@`
 * and `Basic <anything>` becomes `Basic ***`.
 */
export function redact(text: string): string {
  return text
    .replace(/\b([a-z][a-z0-9+.-]*:\/\/)[^\s/?#]*@/gi, "$1***@")
    .replace(/\bBasic\s+[A-Za-z0-9+/=._~-]+/g, "Basic ***");
}

// ---------------------------------------------------------------- allowed hosts

const LOOPBACK_HOSTNAMES = new Set(["127.0.0.1", "localhost", "[::1]"]);

/** The one loopback `host:port` tests may use, or null. Never honoured in production. */
function testHost(): string | null {
  if (process.env.NODE_ENV === "production") return null;
  const value = process.env[ALLOW_HOST_ENV]?.trim().toLowerCase();
  if (!value) return null;
  let url: URL;
  try {
    url = new URL(`http://${value}`);
  } catch {
    return null;
  }
  if (!LOOPBACK_HOSTNAMES.has(url.hostname) || url.host !== value) return null;
  return url.host;
}

/** Why this URL may not be used, or null if it's fine. `what` names it in the message. */
function hostProblem(url: URL, what: string): string | null {
  const test = testHost();
  if (test && url.host === test && (url.protocol === "http:" || url.protocol === "https:")) return null;
  if (url.protocol !== "https:") return `${what} doesn't use a secure (https) address, so it was not used.`;
  if (!(SIMPLEFIN_HOSTS as readonly string[]).includes(url.host)) {
    return `${what} points to ${url.host}, not SimpleFIN Bridge (bridge.simplefin.org), so it was not used.`;
  }
  return null;
}

// ---------------------------------------------------------------- setup token → claim URL

const NOT_A_TOKEN = "That doesn't look like a SimpleFIN setup token. Copy the whole token from SimpleFIN Bridge and paste it again.";

/**
 * The claim URL inside a setup token. Whitespace anywhere (line breaks from copying) is ignored;
 * standard and URL-safe base64 are accepted, with or without padding.
 */
export function decodeSetupToken(token: string): string {
  const compact = token.replace(/\s+/g, "");
  if (!compact) throw new SimplefinError("invalid_token", "Paste the setup token from SimpleFIN Bridge.");
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(compact)) {
    throw new SimplefinError(
      "invalid_token",
      "That is a web address, not a setup token. Paste the setup token itself (a long run of letters and numbers).",
    );
  }
  let b64 = compact.replace(/-/g, "+").replace(/_/g, "/");
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(b64)) throw new SimplefinError("invalid_token", NOT_A_TOKEN);
  b64 = b64.replace(/=+$/, "");
  if (b64.length % 4 === 1) throw new SimplefinError("invalid_token", NOT_A_TOKEN);
  b64 += "=".repeat((4 - (b64.length % 4)) % 4);

  const decoded = Buffer.from(b64, "base64").toString("utf8");
  // A claim URL is plain printable ASCII with no spaces.
  if (!/^[\x21-\x7e]+$/.test(decoded)) throw new SimplefinError("invalid_token", NOT_A_TOKEN);
  let url: URL;
  try {
    url = new URL(decoded);
  } catch {
    throw new SimplefinError("invalid_token", NOT_A_TOKEN);
  }
  if (url.username || url.password) throw new SimplefinError("invalid_token", NOT_A_TOKEN);
  const problem = hostProblem(url, "That setup token");
  if (problem) throw new SimplefinError("invalid_token", problem);
  return url.href;
}

// ---------------------------------------------------------------- Access URL

/**
 * A parsed Access URL: the base URL without credentials, and the matching Authorization header.
 * The header lives in a private field, so it never shows up in console.log or JSON.stringify output.
 */
export class SimplefinAccess {
  readonly #authorization: string;
  constructor(
    /** e.g. `https://beta-bridge.simplefin.org/simplefin`: no credentials, no trailing slash. */
    readonly baseUrl: string,
    authorization: string,
  ) {
    this.#authorization = authorization;
  }
  /** `Basic base64(user:pass)`. Secret. */
  get authorization(): string {
    return this.#authorization;
  }
}

/**
 * Split an Access URL into a credential-free base URL and a Basic Authorization header. Node's
 * fetch refuses URLs with embedded credentials, so they must be sent as a header instead.
 */
export function parseAccessUrl(accessUrl: string): SimplefinAccess {
  const bad = (why: string) => new SimplefinError("invalid_access_url", `The saved SimpleFIN access address is not usable: ${why}.`);
  let url: URL;
  try {
    url = new URL(accessUrl.trim());
  } catch {
    throw bad("it isn't a web address");
  }
  const problem = hostProblem(url, "The SimpleFIN access address");
  if (problem) throw new SimplefinError("invalid_access_url", problem);
  if (!url.username || !url.password) throw bad("it has no username and password");
  if (url.search || url.hash) throw bad("it has unexpected extra parts");
  let user: string;
  let pass: string;
  try {
    user = decodeURIComponent(url.username);
    pass = decodeURIComponent(url.password);
  } catch {
    throw bad("its username or password is garbled");
  }
  const baseUrl = `${url.protocol}//${url.host}${url.pathname}`.replace(/\/+$/, "");
  return new SimplefinAccess(baseUrl, `Basic ${Buffer.from(`${user}:${pass}`, "utf8").toString("base64")}`);
}

// ---------------------------------------------------------------- HTTP

export interface RequestOptions {
  /** Injectable for tests. Defaults to the global fetch. */
  fetch?: typeof fetch;
  /** Give up after this long (connect + full body). Default 30 s. */
  timeoutMs?: number;
  /** Optional caller cancellation. */
  signal?: AbortSignal;
}

/** fetch + read the body as text, with a timeout and messages that never contain secrets. Redirects are not followed. */
async function request(url: string, init: RequestInit, opts: RequestOptions): Promise<{ status: number; text: string }> {
  const fetchImpl = opts.fetch ?? fetch;
  const timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const timeout = AbortSignal.timeout(timeoutMs);
  const signal = opts.signal ? AbortSignal.any([opts.signal, timeout]) : timeout;
  const host = new URL(url).host;
  try {
    // redirect: "manual": a redirected POST would silently turn into a GET of some web page (the
    // retired demo token does exactly that), and credentials must never follow a redirect.
    const res = await fetchImpl(url, { ...init, redirect: "manual", signal });
    const text = await res.text();
    return { status: res.status, text };
  } catch (err) {
    if (timeout.aborted) {
      throw new SimplefinError("timeout", `SimpleFIN Bridge (${host}) didn't answer within ${Math.round(timeoutMs / 1000)} seconds. Try again later.`);
    }
    if (opts.signal?.aborted) throw err;
    const cause = (err as { cause?: { code?: unknown } })?.cause;
    const code = typeof cause?.code === "string" ? ` (${cause.code})` : "";
    throw new SimplefinError("network", `Couldn't reach SimpleFIN Bridge at ${host}${code}. Check the internet connection and try again.`);
  }
}

/** A short, single-line, redacted excerpt of a response body for error messages. */
function excerpt(text: string): string {
  const line = text.replace(/\s+/g, " ").trim().slice(0, 200);
  return line ? `: ${line}` : "";
}

/**
 * Claim a setup token. Returns the Access URL (keep it secret: see credentials.ts). A token works
 * exactly once; a 403 means it was already claimed, maybe by someone else.
 */
export async function claimAccessUrl(token: string, opts: RequestOptions = {}): Promise<string> {
  const claimUrl = decodeSetupToken(token);
  let answer: { status: number; text: string };
  try {
    answer = await request(claimUrl, { method: "POST" }, opts);
  } catch (err) {
    // The server may have claimed the token even though the answer never arrived.
    if (err instanceof SimplefinError && err.code === "timeout") {
      throw new SimplefinError("timeout", `${err.message} If trying again says the token was already used, make a new one.`);
    }
    throw err;
  }
  const { status, text } = answer;
  if (status === 403) {
    throw new SimplefinError(
      "token_used",
      "SimpleFIN Bridge says this setup token was already used (or doesn't exist). If you didn't use it yourself, someone else may have: disable it at bridge.simplefin.org and make a new one.",
      status,
    );
  }
  if (status < 200 || status > 299) {
    throw new SimplefinError("claim_failed", `SimpleFIN Bridge couldn't claim this setup token (HTTP ${status}). Make a new token and try again.`, status);
  }
  const accessUrl = text.trim();
  try {
    parseAccessUrl(accessUrl);
  } catch (err) {
    const why = err instanceof SimplefinError ? ` ${err.message}` : "";
    throw new SimplefinError("claim_failed", `SimpleFIN Bridge's answer to the claim isn't a usable access address.${why}`, status);
  }
  return accessUrl;
}

// ---------------------------------------------------------------- /accounts response

export interface SimplefinOrg {
  name?: string;
  domain?: string;
  url?: string;
  id?: string;
  sfinUrl?: string;
}

export interface SimplefinTransaction {
  /** Unique only within its account. */
  id: string;
  /** Unix seconds. 0 for pending transactions. */
  posted: number;
  /** Decimal string; POSITIVE = money into the account. */
  amount: string;
  description: string;
  pending: boolean;
  /** Unix seconds, when the transaction happened (optional in the protocol). */
  transactedAt?: number;
  /** Not in the protocol, but SimpleFIN Bridge sends them: a cleaned payee and the bank's raw memo. */
  payee?: string;
  memo?: string;
}

export interface SimplefinAccount {
  /** Unique within the Access URL. */
  id: string;
  name: string;
  /** ISO 4217 code as sent (protocol: or a URL for a custom currency). */
  currency: string;
  /** Decimal string as of balanceDate. Sign follows the protocol: positive = money in the account. */
  balance: string;
  availableBalance?: string;
  /** Unix seconds. */
  balanceDate: number;
  /** Protocol v2 connection id. */
  connId?: string;
  /** From `org` (protocol v1) or the matching `connections` entry (v2). */
  org: SimplefinOrg;
  /** Empty for balances-only requests. */
  transactions: SimplefinTransaction[];
}

export interface SimplefinErrorItem {
  /** e.g. "con.auth", "act.failed" (protocol v2 `errlist` only). */
  code?: string;
  message: string;
  connId?: string;
  accountId?: string;
}

export interface AccountSet {
  accounts: SimplefinAccount[];
  /**
   * Every message to show the user, de-duplicated: `errors` (protocol v1, warnings in v2), `errlist`
   * messages, and anything this client had to skip because it couldn't be read.
   */
  errors: string[];
  /** Structured `errlist` entries (protocol v2), for tying an error to a connection or account. */
  errlist: SimplefinErrorItem[];
}

const toNumberish = (v: unknown) => (typeof v === "string" && v.trim() !== "" ? Number(v.trim()) : v);
const unixTime = z.preprocess(toNumberish, z.number().finite().nonnegative()).transform(Math.floor);
const decimal = z.union([z.string(), z.number().finite()]).transform((v) => (typeof v === "number" ? String(v) : v.trim()));
const idString = z.union([z.string().min(1), z.number().transform(String)]);
const optText = z.preprocess((v) => (typeof v === "number" ? String(v) : (v ?? undefined)), z.string().optional());
const boolish = z.preprocess((v) => {
  if (v === "true" || v === "1" || v === 1) return true;
  if (v === "false" || v === "0" || v === 0 || v === null) return false;
  return v;
}, z.boolean());

const TransactionSchema = z.looseObject({
  id: idString,
  posted: unixTime.optional(),
  amount: decimal,
  description: optText,
  pending: boolish.optional(),
  // Informational fields: a garbled value is dropped rather than losing the whole transaction.
  transacted_at: z.preprocess((v) => (v === null || v === "" ? undefined : v), unixTime.optional()).catch(undefined),
  payee: optText.catch(undefined),
  memo: optText.catch(undefined),
});

const OrgSchema = z.looseObject({ name: optText, domain: optText, url: optText, id: optText, "sfin-url": optText });

const AccountSchema = z.looseObject({
  id: idString,
  name: optText,
  currency: optText,
  balance: decimal,
  "available-balance": decimal.nullish().catch(undefined),
  "balance-date": unixTime,
  org: OrgSchema.nullish().catch(null),
  conn_id: optText,
  transactions: z.array(z.unknown()).nullish(),
});

const ConnectionSchema = z.looseObject({ conn_id: optText, name: optText, org_id: optText, org_name: optText, org_url: optText, sfin_url: optText });

const ErrorItemSchema = z.union([
  z.string().transform((message) => ({ message })),
  z.looseObject({ code: optText, msg: optText, message: optText, conn_id: optText, account_id: optText }).transform((e) => ({
    ...(e.code ? { code: e.code } : {}),
    message: e.msg ?? e.message ?? e.code ?? "Unknown error",
    ...(e.conn_id ? { connId: e.conn_id } : {}),
    ...(e.account_id ? { accountId: e.account_id } : {}),
  })),
]);

const AccountSetSchema = z.looseObject({
  errors: z.array(z.unknown()).nullish(),
  errlist: z.array(z.unknown()).nullish(),
  connections: z.array(z.unknown()).nullish(),
  accounts: z.array(z.unknown()),
});

/**
 * Validate an /accounts response. Lenient: unknown fields are ignored, numbers may arrive as
 * strings and vice versa, and both protocol versions are read (v1 `errors` + `org`, v2 `errlist` +
 * `connections`). One unreadable account or transaction is skipped and reported in `errors`
 * instead of failing the whole sync. Throws only if the response has no `accounts` list.
 */
export function parseAccountSet(json: unknown): AccountSet {
  const top = AccountSetSchema.safeParse(json);
  if (!top.success) throw new SimplefinError("bad_response", "SimpleFIN Bridge sent data this app can't read (no accounts list).");
  const errors: string[] = [];
  const errlist: SimplefinErrorItem[] = [];

  for (const raw of top.data.errors ?? []) {
    const e = ErrorItemSchema.safeParse(raw);
    if (e.success) errors.push(e.data.message);
  }
  for (const raw of top.data.errlist ?? []) {
    const e = ErrorItemSchema.safeParse(raw);
    if (!e.success) continue;
    errlist.push(e.data);
    errors.push(e.data.message);
  }

  const connections = new Map<string, z.infer<typeof ConnectionSchema>>();
  for (const raw of top.data.connections ?? []) {
    const c = ConnectionSchema.safeParse(raw);
    if (c.success && c.data.conn_id) connections.set(c.data.conn_id, c.data);
  }

  const accounts: SimplefinAccount[] = [];
  top.data.accounts.forEach((raw, i) => {
    const a = AccountSchema.safeParse(raw);
    if (!a.success) {
      errors.push(`Skipped account #${i + 1} in SimpleFIN's answer: it couldn't be read.`);
      return;
    }
    const acc = a.data;
    const label = acc.name || acc.id;
    const conn = acc.conn_id ? connections.get(acc.conn_id) : undefined;
    const org: SimplefinOrg = acc.org
      ? clean({ name: acc.org.name, domain: acc.org.domain, url: acc.org.url, id: acc.org.id, sfinUrl: acc.org["sfin-url"] })
      : conn
        ? clean({ name: conn.org_name ?? conn.name, url: conn.org_url, id: conn.org_id, sfinUrl: conn.sfin_url })
        : {};

    const transactions: SimplefinTransaction[] = [];
    let unreadable = 0;
    for (const rawTxn of acc.transactions ?? []) {
      const t = TransactionSchema.safeParse(rawTxn);
      if (!t.success) {
        unreadable++;
        continue;
      }
      const txn = t.data;
      transactions.push({
        id: txn.id,
        posted: txn.posted ?? 0,
        amount: txn.amount,
        description: (txn.description ?? "").trim(),
        pending: txn.pending ?? false,
        ...(txn.transacted_at ? { transactedAt: txn.transacted_at } : {}),
        ...(txn.payee ? { payee: txn.payee } : {}),
        ...(txn.memo ? { memo: txn.memo } : {}),
      });
    }
    if (unreadable) {
      errors.push(`Skipped ${unreadable} transaction${unreadable === 1 ? "" : "s"} in "${label}" that couldn't be read.`);
    }

    accounts.push({
      id: acc.id,
      name: acc.name ?? acc.id,
      currency: (acc.currency ?? "").trim(),
      balance: acc.balance,
      ...(acc["available-balance"] != null ? { availableBalance: acc["available-balance"] } : {}),
      balanceDate: acc["balance-date"],
      ...(acc.conn_id ? { connId: acc.conn_id } : {}),
      org,
      transactions,
    });
  });

  return { accounts, errors: [...new Set(errors.map((e) => redact(e.trim())).filter(Boolean))], errlist };
}

function clean<T extends object>(o: T): T {
  return Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined && v !== "")) as T;
}

// ---------------------------------------------------------------- GET /accounts

export interface FetchAccountsOptions extends RequestOptions {
  /** Inclusive. A Date, or Unix SECONDS. */
  startDate?: Date | number;
  /** Exclusive. A Date, or Unix SECONDS. Send it whenever startDate is sent (the 90-day check uses now otherwise). */
  endDate?: Date | number;
  /** Include pending transactions (pending=1). Off by default, as in the protocol. */
  pending?: boolean;
  /** No transactions, balances only (balances-only=1). */
  balancesOnly?: boolean;
  /** Only these account ids (repeated `account` parameter). Note: SimpleFIN Bridge counts these requests on a separate quota. */
  accountIds?: string[];
}

function toUnixSeconds(value: Date | number, label: string): number {
  if (value instanceof Date) {
    const ms = value.getTime();
    if (!Number.isFinite(ms)) throw new SimplefinError("invalid_range", `The ${label} is not a valid date.`);
    return Math.floor(ms / 1000);
  }
  if (!Number.isInteger(value) || value < 0) throw new SimplefinError("invalid_range", `The ${label} must be whole Unix seconds.`);
  // 1e11 seconds is the year 5138: a bigger number is almost certainly milliseconds.
  if (value > 1e11) throw new SimplefinError("invalid_range", `The ${label} looks like milliseconds; pass Unix seconds or a Date.`);
  return value;
}

/** The `?…` query for /accounts. Throws "invalid_range" (before any request) for a bad or >90-day range. */
export function accountsQuery(opts: FetchAccountsOptions, nowMs = Date.now()): string {
  const params = new URLSearchParams();
  const start = opts.startDate !== undefined ? toUnixSeconds(opts.startDate, "start date") : undefined;
  const end = opts.endDate !== undefined ? toUnixSeconds(opts.endDate, "end date") : undefined;
  if (start !== undefined && end !== undefined && start >= end) {
    throw new SimplefinError("invalid_range", "The start date must be before the end date.");
  }
  if (start !== undefined) {
    const span = (end ?? Math.floor(nowMs / 1000)) - start;
    if (span > MAX_RANGE_SECONDS) {
      throw new SimplefinError("invalid_range", `SimpleFIN Bridge sends at most ${MAX_RANGE_DAYS} days per request. Ask for a shorter range.`);
    }
  }
  if (start !== undefined) params.set("start-date", String(start));
  if (end !== undefined) params.set("end-date", String(end));
  if (opts.pending) params.set("pending", "1");
  if (opts.balancesOnly) params.set("balances-only", "1");
  for (const id of opts.accountIds ?? []) params.append("account", id);
  const q = params.toString();
  return q ? `?${q}` : "";
}

/**
 * GET /accounts. Returns every account with its transactions in the range, plus the messages
 * SimpleFIN Bridge wants shown to the user (`errors`): show them, they explain stale or missing data.
 */
export async function fetchAccounts(access: SimplefinAccess | string, opts: FetchAccountsOptions = {}): Promise<AccountSet> {
  const creds = typeof access === "string" ? parseAccessUrl(access) : access;
  const url = `${creds.baseUrl}/accounts${accountsQuery(opts)}`;
  const { status, text } = await request(url, { method: "GET", headers: { Authorization: creds.authorization, Accept: "application/json" } }, opts);
  if (status === 402) {
    throw new SimplefinError(
      "payment_required",
      "SimpleFIN Bridge says payment is required: the subscription may have lapsed. Renew it at bridge.simplefin.org, then sync again.",
      status,
    );
  }
  if (status === 403) {
    throw new SimplefinError(
      "access_revoked",
      "SimpleFIN Bridge refused this app's access: it was revoked or is no longer valid. Disconnect and connect again with a new setup token.",
      status,
    );
  }
  if (status < 200 || status > 299) {
    throw new SimplefinError("http_error", `SimpleFIN Bridge returned an error (HTTP ${status})${excerpt(text)}`, status);
  }
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    throw new SimplefinError("bad_response", "SimpleFIN Bridge sent a response that isn't valid JSON.", status);
  }
  return parseAccountSet(json);
}
