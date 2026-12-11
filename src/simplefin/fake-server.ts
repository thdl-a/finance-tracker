/**
 * A fake SimpleFIN Bridge for tests and the e2e suite. Never used by the app itself.
 *
 *   const fake = await startFakeSimplefin({ accounts: fixtureAccounts(), claimToken: "demo-1" });
 *   process.env.SIMPLEFIN_ALLOW_HOST = fake.allowHost;   // the client only talks to simplefin.org otherwise
 *   const accessUrl = await claimAccessUrl(fake.setupToken);
 *   ...
 *   await fake.close();
 *
 * Listens on 127.0.0.1 over plain http. Behaves like the real server where the protocol says how:
 *   POST <base>/claim/<claimToken>  200 + Access URL the first time, then 403 (as the real one does)
 *   GET  <base>/accounts            Basic auth (403 if wrong); start-date inclusive, end-date
 *                                   exclusive (filtered on `posted`); pending=1 to include pending;
 *                                   balances-only=1; repeated `account`.
 * Where the protocol is silent, it guesses: a range over 90 days or a malformed parameter is a 400.
 * `state` can be changed between requests (e.g. state.accountsStatus = 402 to simulate a lapsed
 * subscription, state.delayMs to test timeouts).
 */
import { randomBytes } from "node:crypto";
import http from "node:http";
import type { AddressInfo } from "node:net";

/** Account as SimpleFIN sends it (protocol v1 shape, as SimpleFIN Bridge answers by default). */
export interface WireTransaction {
  id: string;
  posted: number;
  amount: string;
  description: string;
  pending?: boolean;
  transacted_at?: number;
  payee?: string;
  memo?: string;
  [extra: string]: unknown;
}

export interface WireAccount {
  id: string;
  name: string;
  currency: string;
  balance: string;
  "available-balance"?: string;
  "balance-date": number;
  org?: { domain?: string; name?: string; "sfin-url"?: string; [extra: string]: unknown };
  transactions?: WireTransaction[];
  [extra: string]: unknown;
}

export interface FakeSimplefinOptions {
  /** 0 (default) picks a free port. */
  port?: number;
  accounts: WireAccount[];
  /** Messages for the response's `errors` array. */
  errors?: string[];
  /** Entries for a v2-style `errlist` array (included only when given). */
  errlist?: { code: string; msg: string; conn_id?: string; account_id?: string }[];
  /** The secret part of the claim URL. */
  claimToken: string;
  /** Path the Access URL points to. Default "/simplefin". */
  basePath?: string;
  username?: string;
  password?: string;
}

export interface RecordedRequest {
  method: string;
  /** Path without the query. */
  path: string;
  /** Query parameters; repeated ones keep every value. */
  query: Record<string, string[]>;
  /** Whether the Basic credentials matched. */
  authorized: boolean;
  status: number;
}

export interface FakeSimplefinState {
  accounts: WireAccount[];
  errors: string[];
  errlist?: FakeSimplefinOptions["errlist"];
  claimed: boolean;
  /** Force this status on GET /accounts (e.g. 402, 403, 500). */
  accountsStatus: number | null;
  /** Wait this long before answering anything. */
  delayMs: number;
}

export interface FakeSimplefin {
  /** base64 of the claim URL, like a real setup token. */
  setupToken: string;
  claimUrl: string;
  /** `http://user:pass@127.0.0.1:<port>/simplefin`: what claiming returns. */
  accessUrl: string;
  /** Value for SIMPLEFIN_ALLOW_HOST: `127.0.0.1:<port>`. */
  allowHost: string;
  port: number;
  requests: RecordedRequest[];
  state: FakeSimplefinState;
  close(): Promise<void>;
}

const MAX_RANGE_SECONDS = 90 * 24 * 60 * 60;

export async function startFakeSimplefin(opts: FakeSimplefinOptions): Promise<FakeSimplefin> {
  const basePath = (opts.basePath ?? "/simplefin").replace(/\/+$/, "");
  const username = opts.username ?? `user${randomBytes(4).toString("hex")}`;
  const password = opts.password ?? randomBytes(12).toString("hex");
  const expectedAuth = `Basic ${Buffer.from(`${username}:${password}`).toString("base64")}`;
  const state: FakeSimplefinState = {
    accounts: opts.accounts,
    errors: opts.errors ?? [],
    errlist: opts.errlist,
    claimed: false,
    accountsStatus: null,
    delayMs: 0,
  };
  const requests: RecordedRequest[] = [];
  let origin = "";

  const server = http.createServer((req, res) => {
    const url = new URL(req.url ?? "/", "http://fake");
    const query: Record<string, string[]> = {};
    for (const [k, v] of url.searchParams) (query[k] ??= []).push(v);
    const authorized = req.headers.authorization === expectedAuth;
    const reply = (status: number, body: string, type = "text/plain") => {
      requests.push({ method: req.method ?? "", path: url.pathname, query, authorized, status });
      const send = () => {
        if (res.destroyed) return;
        res.writeHead(status, { "Content-Type": type });
        res.end(body);
      };
      if (state.delayMs > 0) setTimeout(send, state.delayMs);
      else send();
    };
    req.resume(); // ignore any request body

    if (url.pathname === `${basePath}/claim/${opts.claimToken}`) {
      if (req.method !== "POST") return reply(405, "Method Not Allowed");
      if (state.claimed) return reply(403, "Forbidden (was it already claimed?)");
      state.claimed = true;
      return reply(200, `http://${username}:${password}@${origin}${basePath}`);
    }
    if (url.pathname.startsWith(`${basePath}/claim/`)) return reply(403, "Forbidden (was it already claimed?)");

    if (url.pathname === `${basePath}/accounts`) {
      if (req.method !== "GET") return reply(405, "Method Not Allowed");
      if (!authorized) return reply(403, "Forbidden");
      if (state.accountsStatus !== null) return reply(state.accountsStatus, `Status ${state.accountsStatus}`);

      const int = (name: string): number | undefined | null => {
        const v = url.searchParams.get(name);
        if (v === null) return undefined;
        return /^\d+$/.test(v) ? Number(v) : null;
      };
      const start = int("start-date");
      const end = int("end-date");
      if (start === null || end === null) return reply(400, "start-date and end-date must be Unix seconds");
      for (const flag of ["pending", "balances-only"]) {
        const v = url.searchParams.get(flag);
        if (v !== null && v !== "1" && v !== "0") return reply(400, `${flag} must be 1`);
      }
      const effectiveEnd = end ?? Math.floor(Date.now() / 1000);
      if (start !== undefined && effectiveEnd - start > MAX_RANGE_SECONDS) return reply(400, "Date range exceeds 90 days");
      const pending = url.searchParams.get("pending") === "1";
      const balancesOnly = url.searchParams.get("balances-only") === "1";
      const only = url.searchParams.getAll("account");

      const accounts = state.accounts
        .filter((a) => only.length === 0 || only.includes(a.id))
        .map((a) => {
          const { transactions = [], ...rest } = a;
          if (balancesOnly) return rest;
          return {
            ...rest,
            transactions: transactions.filter((t) => {
              if (t.pending || t.posted === 0) return pending;
              return (start === undefined || t.posted >= start) && (end === undefined || t.posted < end);
            }),
          };
        });
      const body = { errors: state.errors, ...(state.errlist ? { errlist: state.errlist } : {}), accounts };
      return reply(200, JSON.stringify(body), "application/json");
    }
    return reply(404, "Not Found");
  });

  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(opts.port ?? 0, "127.0.0.1", () => resolve());
  });
  const port = (server.address() as AddressInfo).port;
  origin = `127.0.0.1:${port}`;
  const claimUrl = `http://${origin}${basePath}/claim/${opts.claimToken}`;

  return {
    setupToken: Buffer.from(claimUrl).toString("base64"),
    claimUrl,
    accessUrl: `http://${username}:${password}@${origin}${basePath}`,
    allowHost: origin,
    port,
    requests,
    state,
    close: () =>
      new Promise<void>((resolve, reject) => {
        server.closeAllConnections();
        server.close((err) => (err ? reject(err) : resolve()));
      }),
  };
}
