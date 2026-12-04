import { describe, expect, it } from "vitest";
import type { LookupClient } from "./card-lookup";
import { lookupRotatingQuarter } from "./rotating-lookup";

/** Fake API: returns a search result block (the "seen" source) and a final JSON answer. */
function fakeClient(answer: object, seenUrl: string): LookupClient {
  return {
    messages: {
      create: async () =>
        ({
          stop_reason: "end_turn",
          usage: { input_tokens: 1, output_tokens: 1 },
          content: [
            {
              type: "web_search_tool_result",
              tool_use_id: "t1",
              content: [{ type: "web_search_result", url: seenUrl, title: "Calendar", encrypted_content: "", page_age: null }],
            },
            { type: "text", text: JSON.stringify(answer) },
          ],
        }) as never,
    },
  } as unknown as LookupClient;
}

describe("lookupRotatingQuarter", () => {
  it("maps categories and rates issuer sources as verified", async () => {
    const url = "https://www.discover.com/credit-cards/cash-back/cashback-calendar.html";
    const d = await lookupRotatingQuarter({
      productName: "Discover it Cash Back",
      year: 2027,
      quarter: 2,
      client: fakeClient({ announced: true, categories: ["gas", "merchant:department_stores"], categoryLabels: ["Gas", "Dept stores"], activationRetroactive: false, sourceUrl: url }, url),
    });
    expect(d).toMatchObject({ categories: ["gas", "merchant:department_stores"], confidence: "verified", activationRetroactive: false });
  });

  it("downgrades trackers and uncited URLs; clears unannounced categories", async () => {
    const tracker = "https://awardwallet.com/news/cash-back/discover-cashback-calendar/";
    const likely = await lookupRotatingQuarter({
      productName: "Discover it",
      year: 2027,
      quarter: 2,
      client: fakeClient({ announced: true, categories: ["gas"], categoryLabels: ["Gas"], sourceUrl: tracker }, tracker),
    });
    expect(likely.confidence).toBe("likely");

    const invented = await lookupRotatingQuarter({
      productName: "Discover it",
      year: 2027,
      quarter: 2,
      client: fakeClient({ announced: true, categories: ["gas"], categoryLabels: ["Gas"], sourceUrl: "https://example.com/made-up" }, tracker),
    });
    expect(invented.confidence).toBe("uncertain");
    expect(invented.sourceUrl).toBeUndefined();

    const none = await lookupRotatingQuarter({
      productName: "Discover it",
      year: 2027,
      quarter: 3,
      client: fakeClient({ announced: false, categories: ["gas"], categoryLabels: [] }, tracker),
    });
    expect(none.categories).toEqual([]);
  });
});
