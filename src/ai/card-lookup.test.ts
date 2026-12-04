import Anthropic from "@anthropic-ai/sdk";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CardLookupError, inferIssuerDomains, isIssuerUrl, lookupCard, MISSING_KEY_MESSAGE, type LookupClient } from "./card-lookup";

const NOW = () => new Date(2026, 11, 4, 12); // 2026-12-04 local
const ISSUER_URL = "https://www.chase.com/personal/credit-cards/freedom/flex";

const goodCard = {
  slug: "chase-freedom-flex",
  issuer: "Chase",
  name: "Chase Freedom Flex",
  network: "mastercard",
  annualFeeCents: 0,
  rewardCurrency: "points",
  centsPerPoint: 1,
  baseRate: 0.01,
  rules: [
    { kind: "fixed", category: "dining", rate: 0.03, notes: "Restaurants incl. takeout" },
    { kind: "fixed", category: "drugstore", rate: 0.03 },
    { kind: "fixed", category: "merchant:chase_travel", rate: 0.05, notes: "Travel booked through Chase" },
  ],
  rotating: { rate: 0.05, capCents: 150000, capPeriod: "quarter", requiresActivation: true },
  openToNewApplicants: true,
  sourceUrl: ISSUER_URL,
  confidence: "verified",
};

type Res = Awaited<ReturnType<LookupClient["messages"]["create"]>>;

function reply(card: unknown, opts: { sources?: string[]; stop?: string; raw?: string } = {}): Res {
  const sources = opts.sources ?? [ISSUER_URL];
  return {
    id: "msg_test",
    type: "message",
    role: "assistant",
    model: "claude-opus-5-5",
    stop_reason: opts.stop ?? "end_turn",
    stop_sequence: null,
    content: [
      { type: "server_tool_use", id: "srv_1", name: "web_search", input: { query: "x" } },
      { type: "web_search_tool_result", tool_use_id: "srv_1", content: sources.map((url) => ({ type: "web_search_result", url, title: `Page ${url}` })) },
      { type: "text", text: opts.raw ?? JSON.stringify(card) },
    ],
    usage: { input_tokens: 1000, output_tokens: 500, server_tool_use: { web_search_requests: 1 } },
  } as unknown as Res;
}

function fakeClient(...responses: (Res | Error)[]) {
  const create = vi.fn<LookupClient["messages"]["create"]>(async () => {
    const next = responses.shift();
    if (!next) throw new Error("unexpected extra API call");
    if (next instanceof Error) throw next;
    return next;
  });
  return { client: { messages: { create } } as LookupClient, create };
}

afterEach(() => vi.unstubAllEnvs());

describe("lookupCard", () => {
  it("returns a validated draft; verified + issuer source cited stamps today", async () => {
    const { client, create } = fakeClient(reply(goodCard));
    const r = await lookupCard({ query: "Chase Freedom Flex", client, now: NOW });

    expect(r.draft.name).toBe("Chase Freedom Flex");
    expect(r.draft.confidence).toBe("verified");
    expect(r.draft.verifiedAt).toBe("2026-12-04");
    expect(r.draft.rules).toHaveLength(3);
    expect(r.sources).toEqual([{ url: ISSUER_URL, title: `Page ${ISSUER_URL}` }]);
    expect(r.usage).toEqual({ inputTokens: 1000, outputTokens: 500, webSearches: 1 });
    // rotating template is kept, but no quarter categories are fabricated into rules
    expect(r.draft.rotating?.requiresActivation).toBe(true);
    expect(r.warnings.some((w) => /Rotating/.test(w))).toBe(true);

    // request shape: issuer-restricted web search, structured output, no forced tool_choice
    const params = create.mock.calls[0][0] as unknown as Record<string, unknown>;
    expect(params.model).toBe("claude-opus-5-5");
    const tools = params.tools as { type: string; allowed_domains?: string[] }[];
    expect(tools.map((t) => t.type)).toEqual(["web_search_20260209", "web_fetch_20260209"]);
    expect(tools[0].allowed_domains).toContain("chase.com");
    expect((params.output_config as { format: { type: string } }).format.type).toBe("json_schema");
    expect(params.tool_choice).toBeUndefined();
  });

  it("ignores a verifiedAt supplied by the model and nulls it when not verified", async () => {
    const { client } = fakeClient(reply({ ...goodCard, confidence: "likely", verifiedAt: "2020-01-01" }));
    const r = await lookupCard({ query: "Chase Freedom Flex", client, now: NOW });
    expect(r.draft.confidence).toBe("likely");
    expect(r.draft.verifiedAt).toBeNull();
  });

  it("downgrades 'verified' when the source URL was never retrieved", async () => {
    const { client } = fakeClient(reply(goodCard, { sources: ["https://www.chase.com/some-other-page"] }));
    const r = await lookupCard({ query: "Chase Freedom Flex", client, now: NOW });
    expect(r.draft.confidence).toBe("uncertain");
    expect(r.draft.verifiedAt).toBeNull();
    expect(r.warnings.join(" ")).toMatch(/not among the pages retrieved/);
  });

  it("downgrades 'verified' to likely when the retrieved source is not an issuer domain", async () => {
    const blog = "https://www.somecardblog.com/chase-freedom-flex-review";
    const { client } = fakeClient(reply({ ...goodCard, sourceUrl: blog }, { sources: [blog] }));
    const r = await lookupCard({ query: "Chase Freedom Flex", client, now: NOW });
    expect(r.draft.confidence).toBe("likely");
    expect(r.draft.verifiedAt).toBeNull();
  });

  it("warns when no pages were retrieved at all", async () => {
    const { client } = fakeClient(reply(goodCard, { sources: [] }));
    const r = await lookupCard({ query: "Chase Freedom Flex", client, now: NOW });
    expect(r.draft.confidence).toBe("uncertain");
    expect(r.warnings.join(" ")).toMatch(/No web pages were retrieved/);
  });

  it("repairs an invalid answer with one tool-free retry", async () => {
    const bad = { ...goodCard, network: "diners", rules: [{ kind: "fixed", category: "Not A Category!", rate: 0.03 }] };
    const { client, create } = fakeClient(reply(bad), reply(goodCard, { sources: [] }));
    const r = await lookupCard({ query: "Chase Freedom Flex", client, now: NOW });

    expect(create).toHaveBeenCalledTimes(2);
    expect(r.draft.network).toBe("mastercard");
    const repair = create.mock.calls[1][0] as unknown as { tools?: unknown; messages: { role: string; content: string }[] };
    expect(repair.tools).toBeUndefined();
    const last = repair.messages[repair.messages.length - 1];
    expect(last.role).toBe("user");
    expect(last.content).toMatch(/network/);
    expect(last.content).toMatch(/unknown category key/);
    // sources found during the research pass are kept after the repair
    expect(r.sources).toHaveLength(1);
  });

  it("repairs output that is not JSON", async () => {
    const { client, create } = fakeClient(reply(null, { raw: "Sorry, here is the card: ..." }), reply(goodCard));
    const r = await lookupCard({ query: "Chase Freedom Flex", client, now: NOW });
    expect(create).toHaveBeenCalledTimes(2);
    expect(r.draft.slug).toBe("chase-freedom-flex");
  });

  it("returns a clear error when the answer is invalid twice", async () => {
    const bad = { ...goodCard, baseRate: 5 };
    const { client, create } = fakeClient(reply(bad), reply(bad));
    const err = await lookupCard({ query: "Chase Freedom Flex", client, now: NOW }).catch((e) => e);
    expect(err).toBeInstanceOf(CardLookupError);
    expect(err.code).toBe("invalid_response");
    expect(err.issues.join(" ")).toMatch(/baseRate/);
    expect(create).toHaveBeenCalledTimes(2);
  });

  it("resumes a paused turn", async () => {
    const paused = reply(null, { stop: "pause_turn", raw: "" });
    const { client, create } = fakeClient(paused, reply(goodCard));
    const r = await lookupCard({ query: "Chase Freedom Flex", client, now: NOW });
    expect(create).toHaveBeenCalledTimes(2);
    expect(r.draft.name).toBe("Chase Freedom Flex");
    const second = create.mock.calls[1][0] as unknown as { messages: { role: string }[] };
    expect(second.messages.map((m) => m.role)).toEqual(["user", "assistant"]);
  });

  it("throws a typed error when no API key is configured", async () => {
    vi.stubEnv("ANTHROPIC_API_KEY", "");
    const err = await lookupCard({ query: "Chase Freedom Flex" }).catch((e) => e);
    expect(err).toBeInstanceOf(CardLookupError);
    expect(err.code).toBe("missing_api_key");
    expect(err.message).toBe(MISSING_KEY_MESSAGE);
    expect(err.message).toContain("ANTHROPIC_API_KEY");
  });

  it("rejects an empty or oversized query before calling the API", async () => {
    const { client, create } = fakeClient();
    await expect(lookupCard({ query: "  ", client })).rejects.toMatchObject({ code: "invalid_query" });
    await expect(lookupCard({ query: "x".repeat(200), client })).rejects.toMatchObject({ code: "invalid_query" });
    expect(create).not.toHaveBeenCalled();
  });

  it("maps SDK errors to typed errors without leaking the key", async () => {
    const rate = Anthropic.APIError.generate(429, { type: "error", error: { type: "rate_limit_error", message: "slow down" } }, "429 slow down", new Headers());
    const { client } = fakeClient(rate);
    const err = await lookupCard({ query: "Chase Freedom Flex", client, apiKey: "sk-ant-secret-123" }).catch((e) => e);
    expect(err.code).toBe("rate_limited");
    expect(String(err.message)).not.toContain("sk-ant-secret-123");

    const refused = fakeClient(reply(null, { stop: "refusal", raw: "" }));
    await expect(lookupCard({ query: "Chase Freedom Flex", client: refused.client })).rejects.toMatchObject({ code: "refused" });
  });
});

describe("issuer helpers", () => {
  it("infers issuer domains from card or issuer names", () => {
    expect(inferIssuerDomains("Chase Freedom Flex")).toContain("chase.com");
    expect(inferIssuerDomains("Blue Cash Everyday")).toContain("americanexpress.com");
    expect(inferIssuerDomains("Some Local Credit Union Visa")).toEqual([]);
  });

  it("recognizes issuer URLs", () => {
    expect(isIssuerUrl("https://creditcards.chase.com/x", "Chase")).toBe(true);
    expect(isIssuerUrl("https://www.nerdwallet.com/chase", "Chase")).toBe(false);
    expect(isIssuerUrl("https://www.firsttechfed.com/cards", "First Tech Federal Credit Union")).toBe(true);
  });
});
