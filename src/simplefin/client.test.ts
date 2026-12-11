import { inspect } from "node:util";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  accountsQuery,
  ALLOW_HOST_ENV,
  claimAccessUrl,
  decodeSetupToken,
  fetchAccounts,
  MAX_RANGE_SECONDS,
  parseAccessUrl,
  parseAccountSet,
  redact,
  SimplefinError,
} from "./client";
import { startFakeSimplefin, type FakeSimplefin } from "./fake-server";
import { FIXTURE_IDS, FIXTURE_RANGE, fixtureAccounts } from "./fixtures";

const DEMO_TOKEN = "aHR0cHM6Ly9icmlkZ2Uuc2ltcGxlZmluLm9yZy9zaW1wbGVmaW4vY2xhaW0vZGVtbw==";
const b64 = (s: string) => Buffer.from(s).toString("base64");
const SECRET = "s3cretPassw0rd";

/** Run fn, expect a SimplefinError, and check its message never leaks the secret. */
async function failure(fn: () => unknown, secret = SECRET): Promise<SimplefinError> {
  try {
    await fn();
  } catch (err) {
    expect(err).toBeInstanceOf(SimplefinError);
    const e = err as SimplefinError;
    expect(e.message).not.toContain(secret);
    expect(String(e.stack)).not.toContain(secret);
    return e;
  }
  throw new Error("expected a SimplefinError");
}

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("decodeSetupToken", () => {
  it("decodes the protocol's demo token", () => {
    expect(decodeSetupToken(DEMO_TOKEN)).toBe("https://bridge.simplefin.org/simplefin/claim/demo");
  });
  it("ignores whitespace and line breaks from copying", () => {
    const messy = `  ${DEMO_TOKEN.slice(0, 20)}\n ${DEMO_TOKEN.slice(20, 40)}\t${DEMO_TOKEN.slice(40)}\r\n`;
    expect(decodeSetupToken(messy)).toBe("https://bridge.simplefin.org/simplefin/claim/demo");
  });
  it("accepts URL-safe base64 and missing padding", () => {
    const url = "https://beta-bridge.simplefin.org/simplefin/claim/DEMO-v2-ABC?x=1>";
    const std = b64(url);
    const urlSafe = std.replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
    expect(decodeSetupToken(urlSafe)).toBe(decodeSetupToken(std));
    expect(decodeSetupToken(DEMO_TOKEN.replace(/=+$/, ""))).toBe("https://bridge.simplefin.org/simplefin/claim/demo");
  });
  it("rejects things that aren't base64 or don't decode to a URL", async () => {
    for (const bad of ["not a token!!", "abc$def", "a", "====", b64("just some words"), Buffer.from([0xff, 0xfe, 0x00, 0x01]).toString("base64")]) {
      const e = await failure(() => decodeSetupToken(bad));
      expect(e.code).toBe("invalid_token");
      expect(e.message).toMatch(/doesn't look like a SimpleFIN setup token/);
    }
  });
  it("asks for the token when given nothing, and explains a pasted web address", async () => {
    expect((await failure(() => decodeSetupToken("  \n"))).message).toMatch(/Paste the setup token/);
    expect((await failure(() => decodeSetupToken("https://bridge.simplefin.org/simplefin/claim/demo"))).message).toMatch(/web address, not a setup token/);
  });
  it("refuses plain http", async () => {
    const e = await failure(() => decodeSetupToken(b64("http://bridge.simplefin.org/simplefin/claim/x")));
    expect(e.code).toBe("invalid_token");
    expect(e.message).toMatch(/secure \(https\)/);
  });
  it("refuses any host but the two SimpleFIN Bridge hosts, exactly", async () => {
    expect(decodeSetupToken(b64("https://beta-bridge.simplefin.org/simplefin/claim/x"))).toContain("beta-bridge");
    for (const host of ["evil.example", "bridge.simplefin.org.evil.example", "simplefin.org", "xbridge.simplefin.org", "bridge.simplefin.org:8443"]) {
      const e = await failure(() => decodeSetupToken(b64(`https://${host}/simplefin/claim/x`)));
      expect(e.message).toMatch(/not SimpleFIN Bridge/);
    }
  });
  it("refuses a claim URL carrying credentials", async () => {
    const e = await failure(() => decodeSetupToken(b64(`https://user:${SECRET}@bridge.simplefin.org/simplefin/claim/x`)));
    expect(e.code).toBe("invalid_token");
  });

  describe("test-only host override", () => {
    const local = b64("http://127.0.0.1:4555/simplefin/claim/t");
    it("allows exactly the named loopback host, over http too", async () => {
      vi.stubEnv(ALLOW_HOST_ENV, "127.0.0.1:4555");
      expect(decodeSetupToken(local)).toBe("http://127.0.0.1:4555/simplefin/claim/t");
      expect((await failure(() => decodeSetupToken(b64("http://127.0.0.1:4556/simplefin/claim/t")))).code).toBe("invalid_token");
    });
    it("is ignored without the variable, in production, and for non-loopback hosts", async () => {
      await failure(() => decodeSetupToken(local));
      vi.stubEnv(ALLOW_HOST_ENV, "127.0.0.1:4555");
      vi.stubEnv("NODE_ENV", "production");
      await failure(() => decodeSetupToken(local));
      vi.stubEnv("NODE_ENV", "test");
      vi.stubEnv(ALLOW_HOST_ENV, "evil.example:443");
      await failure(() => decodeSetupToken(b64("https://evil.example/simplefin/claim/t")));
    });
  });
});

describe("parseAccessUrl and redact", () => {
  it("splits credentials into a Basic header and a clean base URL", () => {
    const a = parseAccessUrl(`https://user123:${SECRET}@beta-bridge.simplefin.org/simplefin/`);
    expect(a.baseUrl).toBe("https://beta-bridge.simplefin.org/simplefin");
    expect(a.authorization).toBe(`Basic ${b64(`user123:${SECRET}`)}`);
  });
  it("decodes percent-encoded credentials", () => {
    const a = parseAccessUrl("https://us%40er:p%3Ass%2Fw@bridge.simplefin.org/simplefin");
    expect(a.authorization).toBe(`Basic ${b64("us@er:p:ss/w")}`);
  });
  it("never shows the authorization when logged or serialized", () => {
    const a = parseAccessUrl(`https://user123:${SECRET}@beta-bridge.simplefin.org/simplefin`);
    const header = a.authorization.slice("Basic ".length);
    for (const shown of [JSON.stringify(a), inspect(a), String(Object.values(a))]) {
      expect(shown).not.toContain(SECRET);
      expect(shown).not.toContain(header);
    }
  });
  it("rejects unusable access URLs without echoing them", async () => {
    const cases = [
      `not a url ${SECRET}`,
      "https://beta-bridge.simplefin.org/simplefin",
      `https://user:@beta-bridge.simplefin.org/simplefin`,
      `http://user:${SECRET}@beta-bridge.simplefin.org/simplefin`,
      `https://user:${SECRET}@evil.example/simplefin`,
      `https://user:${SECRET}@beta-bridge.simplefin.org/simplefin?x=1`,
    ];
    for (const c of cases) expect((await failure(() => parseAccessUrl(c))).code).toBe("invalid_access_url");
  });
  it("redacts URL credentials and Basic headers", () => {
    expect(redact(`GET https://user:${SECRET}@host.example/x failed`)).toBe("GET https://***@host.example/x failed");
    expect(redact(`http://u:p@127.0.0.1:9/a and ftp://x@y`)).toBe("http://***@127.0.0.1:9/a and ftp://***@y");
    expect(redact(`Authorization: Basic ${b64(`u:${SECRET}`)}`)).toBe("Authorization: Basic ***");
    expect(redact("nothing secret here https://host.example/a@b")).toBe("nothing secret here https://host.example/a@b");
    expect(redact(`https://u:p@${SECRET}@host.example/x`)).toBe("https://***@host.example/x"); // an unencoded @ in the password
  });
  it("SimplefinError redacts whatever message it is given", () => {
    expect(new SimplefinError("network", `oops https://a:${SECRET}@h`).message).not.toContain(SECRET);
  });
});

describe("claimAccessUrl against the fake server", () => {
  let fake: FakeSimplefin;
  beforeEach(async () => {
    fake = await startFakeSimplefin({ accounts: fixtureAccounts(), claimToken: "claim-abc", password: SECRET });
    vi.stubEnv(ALLOW_HOST_ENV, fake.allowHost);
  });
  afterEach(() => fake.close());

  it("claims once, then reports the token as used", async () => {
    expect(await claimAccessUrl(fake.setupToken)).toBe(fake.accessUrl);
    const e = await failure(() => claimAccessUrl(fake.setupToken));
    expect(e.code).toBe("token_used");
    expect(e.status).toBe(403);
    expect(e.message).toMatch(/already used/);
    expect(e.message).toMatch(/someone else/);
    expect(fake.requests.map((r) => [r.method, r.status])).toEqual([
      ["POST", 200],
      ["POST", 403],
    ]);
  });
  it("a timed-out claim warns that the token may be used up", async () => {
    fake.state.delayMs = 1000;
    const e = await failure(() => claimAccessUrl(fake.setupToken, { timeoutMs: 100 }));
    expect(e.code).toBe("timeout");
    expect(e.message).toMatch(/already used, make a new one/);
  });
  it("an unknown token is a 403 too", async () => {
    const token = b64(`http://${fake.allowHost}/simplefin/claim/nope`);
    expect((await failure(() => claimAccessUrl(token))).code).toBe("token_used");
  });
  it("a claimed Access URL works for /accounts", async () => {
    const access = await claimAccessUrl(fake.setupToken);
    const set = await fetchAccounts(access, { startDate: FIXTURE_RANGE.start, endDate: FIXTURE_RANGE.end });
    expect(set.accounts.map((a) => a.id)).toEqual(Object.values(FIXTURE_IDS));
  });
});

describe("claimAccessUrl edge cases (stub fetch)", () => {
  const respond = (status: number, body: string) => vi.fn<typeof fetch>(async () => new Response(body, { status }));

  it("POSTs with no body and does not follow redirects", async () => {
    const f = respond(200, `https://u:${SECRET}@beta-bridge.simplefin.org/simplefin\n`);
    expect(await claimAccessUrl(DEMO_TOKEN, { fetch: f })).toBe(`https://u:${SECRET}@beta-bridge.simplefin.org/simplefin`);
    const [url, init] = f.mock.calls[0];
    expect(url).toBe("https://bridge.simplefin.org/simplefin/claim/demo");
    expect(init?.method).toBe("POST");
    expect(init?.body).toBeUndefined();
    expect(init?.redirect).toBe("manual");
  });
  it("a redirect (what the retired demo token does now) is a failure, not an access URL", async () => {
    const e = await failure(() => claimAccessUrl(DEMO_TOKEN, { fetch: respond(302, "<html>302 Found</html>") }));
    expect(e.code).toBe("claim_failed");
    expect(e.status).toBe(302);
  });
  it("rejects an answer that isn't a usable access URL, without echoing it", async () => {
    for (const body of ["<html>welcome</html>", `https://u:${SECRET}@evil.example/simplefin`, "https://beta-bridge.simplefin.org/simplefin"]) {
      expect((await failure(() => claimAccessUrl(DEMO_TOKEN, { fetch: respond(200, body) }))).code).toBe("claim_failed");
    }
  });
  it("other HTTP errors", async () => {
    const e = await failure(() => claimAccessUrl(DEMO_TOKEN, { fetch: respond(500, "oops") }));
    expect(e.code).toBe("claim_failed");
    expect(e.status).toBe(500);
  });
});

describe("accountsQuery", () => {
  const day = 86_400;
  it("builds the query from Dates or Unix seconds", () => {
    expect(accountsQuery({ startDate: new Date("2026-11-01T00:00:00Z"), endDate: 1_796_083_200 })).toBe(
      "?start-date=1793491200&end-date=1796083200",
    );
    expect(accountsQuery({ pending: true, balancesOnly: true, accountIds: ["A 1", "B"] })).toBe("?pending=1&balances-only=1&account=A+1&account=B");
    expect(accountsQuery({ pending: false, balancesOnly: false })).toBe("");
  });
  it("allows exactly 90 days and refuses more", async () => {
    expect(accountsQuery({ startDate: 1_000_000_000, endDate: 1_000_000_000 + MAX_RANGE_SECONDS })).toContain("start-date");
    const e = await failure(() => accountsQuery({ startDate: 1_000_000_000, endDate: 1_000_000_000 + MAX_RANGE_SECONDS + 1 }));
    expect(e.code).toBe("invalid_range");
    expect(e.message).toMatch(/90 days/);
  });
  it("checks a start date without an end date against now", async () => {
    const now = Date.parse("2026-12-10T00:00:00Z");
    const nowS = now / 1000;
    expect(accountsQuery({ startDate: nowS - 90 * day }, now)).toBe(`?start-date=${nowS - 90 * day}`);
    expect((await failure(() => accountsQuery({ startDate: nowS - 91 * day }, now))).code).toBe("invalid_range");
  });
  it("refuses reversed ranges, milliseconds and invalid dates", async () => {
    expect((await failure(() => accountsQuery({ startDate: 2000, endDate: 1000 }))).message).toMatch(/before the end/);
    expect((await failure(() => accountsQuery({ startDate: 1000, endDate: 1000 }))).code).toBe("invalid_range");
    expect((await failure(() => accountsQuery({ startDate: Date.now() }))).message).toMatch(/milliseconds/);
    expect((await failure(() => accountsQuery({ startDate: new Date("nope") }))).code).toBe("invalid_range");
    expect((await failure(() => accountsQuery({ endDate: 1.5 }))).code).toBe("invalid_range");
    expect((await failure(() => accountsQuery({ endDate: -1 }))).code).toBe("invalid_range");
  });
});

describe("fetchAccounts against the fake server", () => {
  let fake: FakeSimplefin;
  const range = { startDate: FIXTURE_RANGE.start, endDate: FIXTURE_RANGE.end };
  beforeEach(async () => {
    fake = await startFakeSimplefin({ accounts: fixtureAccounts(), claimToken: "claim-abc", password: SECRET });
    vi.stubEnv(ALLOW_HOST_ENV, fake.allowHost);
  });
  afterEach(() => fake.close());

  it("sends Basic auth and the query, never credentials in the URL", async () => {
    const seen: string[] = [];
    const spy: typeof fetch = async (input, init) => {
      seen.push(String(input));
      expect(new Headers(init?.headers).get("authorization")).toBe(parseAccessUrl(fake.accessUrl).authorization);
      return fetch(input, init);
    };
    await fetchAccounts(fake.accessUrl, { ...range, pending: true, fetch: spy });
    expect(seen).toHaveLength(1);
    expect(seen[0]).not.toContain(SECRET);
    expect(seen[0]).not.toContain("@");
    const req = fake.requests[0];
    expect(req).toMatchObject({ method: "GET", path: "/simplefin/accounts", authorized: true, status: 200 });
    expect(req.query).toEqual({ "start-date": [String(range.startDate)], "end-date": [String(range.endDate)], pending: ["1"] });
  });
  it("returns accounts and transactions; pending only when asked", async () => {
    const set = await fetchAccounts(fake.accessUrl, range);
    const card = set.accounts.find((a) => a.id === FIXTURE_IDS.card)!;
    expect(card).toMatchObject({ name: "Rewards Card", currency: "USD", balance: "-512.34", availableBalance: "4487.66" });
    expect(card.org.name).toBe("Example Community Bank");
    expect(card.transactions.map((t) => t.id)).toEqual(["T1001", "T2002", "T2003"]);
    const withPending = await fetchAccounts(parseAccessUrl(fake.accessUrl), { ...range, pending: true });
    const pending = withPending.accounts.find((a) => a.id === FIXTURE_IDS.card)!.transactions.find((t) => t.id === "T2004");
    expect(pending).toMatchObject({ pending: true, posted: 0, amount: "-9.99" });
    expect(set.errors).toEqual([]);
  });
  it("balances-only returns no transactions", async () => {
    const set = await fetchAccounts(fake.accessUrl, { balancesOnly: true });
    expect(set.accounts.every((a) => a.transactions.length === 0)).toBe(true);
    expect(fake.requests[0].query).toEqual({ "balances-only": ["1"] });
  });
  it("throws for a range over 90 days before making any request", async () => {
    const e = await failure(() => fetchAccounts(fake.accessUrl, { startDate: 1_700_000_000, endDate: 1_700_000_000 + MAX_RANGE_SECONDS + 1 }));
    expect(e.code).toBe("invalid_range");
    expect(fake.requests).toHaveLength(0);
  });
  it("merges errors and errlist messages", async () => {
    fake.state.errors = ["Connection to Example Community Bank may need attention."];
    fake.state.errlist = [{ code: "con.auth", msg: "Authentication required", conn_id: "CON-1" }, { code: "act.failed", msg: "Account failed", account_id: FIXTURE_IDS.card }];
    const set = await fetchAccounts(fake.accessUrl, range);
    expect(set.errors).toEqual(["Connection to Example Community Bank may need attention.", "Authentication required", "Account failed"]);
    expect(set.errlist).toEqual([
      { code: "con.auth", message: "Authentication required", connId: "CON-1" },
      { code: "act.failed", message: "Account failed", accountId: FIXTURE_IDS.card },
    ]);
  });
  it("402 means the subscription lapsed", async () => {
    fake.state.accountsStatus = 402;
    const e = await failure(() => fetchAccounts(fake.accessUrl, range));
    expect(e).toMatchObject({ code: "payment_required", status: 402 });
    expect(e.message).toMatch(/subscription/);
  });
  it("403 (wrong or revoked credentials) means access was revoked", async () => {
    const wrong = fake.accessUrl.replace(SECRET, "wrong-password");
    const e = await failure(() => fetchAccounts(wrong, range));
    expect(e).toMatchObject({ code: "access_revoked", status: 403 });
    expect(e.message).not.toContain("wrong-password");
    expect(fake.requests[0].authorized).toBe(false);
  });
  it("other HTTP errors carry the status", async () => {
    fake.state.accountsStatus = 500;
    expect(await failure(() => fetchAccounts(fake.accessUrl, range))).toMatchObject({ code: "http_error", status: 500 });
  });
  it("times out", async () => {
    fake.state.delayMs = 1000;
    const e = await failure(() => fetchAccounts(fake.accessUrl, { ...range, timeoutMs: 100 }));
    expect(e.code).toBe("timeout");
  });
  it("reports an unreachable server as a network error", async () => {
    const url = fake.accessUrl;
    await fake.close();
    const e = await failure(() => fetchAccounts(url, range));
    expect(e.code).toBe("network");
    expect(e.message).toContain(fake.allowHost);
    fake = await startFakeSimplefin({ accounts: [], claimToken: "x" }); // for afterEach
  });
});

describe("fetchAccounts response handling (stub fetch)", () => {
  const access = `https://u:${SECRET}@beta-bridge.simplefin.org/simplefin`;
  const respond = (status: number, body: string) => vi.fn<typeof fetch>(async () => new Response(body, { status }));

  it("rejects non-JSON and JSON without accounts", async () => {
    expect((await failure(() => fetchAccounts(access, { fetch: respond(200, "<html>") }))).code).toBe("bad_response");
    expect((await failure(() => fetchAccounts(access, { fetch: respond(200, '{"errors":[]}') }))).code).toBe("bad_response");
  });
  it("hides credentials even if the network error mentions them", async () => {
    const f = vi.fn<typeof fetch>(async () => {
      throw new TypeError(`fetch failed for ${access}`, { cause: { code: "ECONNREFUSED" } });
    });
    const e = await failure(() => fetchAccounts(access, { fetch: f }));
    expect(e.message).toMatch(/ECONNREFUSED/);
    expect(String(f.mock.calls[0][0])).toBe("https://beta-bridge.simplefin.org/simplefin/accounts");
  });
  it("an excerpt of an error body is redacted", async () => {
    const e = await failure(() => fetchAccounts(access, { fetch: respond(400, `bad request for ${access}`) }));
    expect(e.message).toContain("https://***@beta-bridge.simplefin.org");
  });
});

describe("parseAccountSet leniency", () => {
  it("accepts numbers as strings and the reverse, and ignores unknown fields", () => {
    const set = parseAccountSet({
      errors: [],
      surprise: { x: 1 },
      accounts: [
        {
          id: 42,
          name: "Checking",
          currency: "USD",
          balance: 100.5,
          "available-balance": null,
          "balance-date": "1793491200",
          holdings: [{ id: "h" }],
          transactions: [{ id: 7, posted: "1793491200", amount: -12.25, description: "X", mcc: null, transacted_at: "garbage", pending: "false" }],
        },
      ],
    });
    expect(set.accounts[0]).toMatchObject({ id: "42", balance: "100.5", balanceDate: 1793491200 });
    expect(set.accounts[0].availableBalance).toBeUndefined();
    expect(set.accounts[0].transactions[0]).toEqual({ id: "7", posted: 1793491200, amount: "-12.25", description: "X", pending: false });
  });
  it("reads protocol v2: errlist, connections and conn_id", () => {
    const set = parseAccountSet({
      errlist: [{ code: "gen.auth", msg: "Please sign in" }],
      connections: [{ conn_id: "C1", name: "My Bank - Sam", org_id: "O1", org_name: "My Bank", org_url: "https://bank.example", sfin_url: "https://s.example" }],
      accounts: [{ id: "A", name: "Savings", conn_id: "C1", currency: "USD", balance: "1.00", "balance-date": 1 }],
    });
    expect(set.accounts[0]).toMatchObject({ connId: "C1", org: { name: "My Bank", id: "O1", url: "https://bank.example", sfinUrl: "https://s.example" }, transactions: [] });
    expect(set.errors).toEqual(["Please sign in"]);
  });
  it("skips an unreadable account or transaction and says so", () => {
    const set = parseAccountSet({
      errors: ["Bank is slow"],
      accounts: [
        { id: "A", name: "Good", currency: "USD", balance: "1.00", "balance-date": 1, transactions: [{ id: "1", posted: 1, amount: "1.00", description: "ok" }, { id: "2", posted: 1, description: "no amount" }] },
        { id: "B", name: "Bad", currency: "USD", balance: "1.00" },
      ],
    });
    expect(set.accounts.map((a) => a.id)).toEqual(["A"]);
    expect(set.accounts[0].transactions).toHaveLength(1);
    expect(set.errors).toEqual(["Bank is slow", 'Skipped 1 transaction in "Good" that couldn\'t be read.', "Skipped account #2 in SimpleFIN's answer: it couldn't be read."]);
  });
});
