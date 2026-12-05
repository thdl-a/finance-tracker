import { describe, expect, it } from "vitest";
import { z } from "zod";
import { errorFields, failure, friendlyError, money, pct, required } from "./form-data";
import { formatDate, formatMonth } from "@/core/dates";
import { CardInput, IncomeInput } from "@/services/setup";

const fd = (o: Record<string, string>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(o)) f.set(k, v);
  return f;
};
const errorOf = (fn: () => unknown) => {
  try {
    fn();
  } catch (e) {
    return friendlyError(e);
  }
  return null;
};

describe("plain-English form errors", () => {
  it("names the field and says how to fix bad input", () => {
    expect(errorOf(() => money(fd({ balance: "abc" }), "balance"))).toBe("Current balance: enter a dollar amount, like 1250.00.");
    expect(errorOf(() => pct(fd({ apr: "lots" }), "apr"))).toBe("Interest rate (APR): enter a percentage, like 24.99.");
    expect(errorOf(() => required(money(fd({}), "net"), "net"))).toBe("Please fill in Take-home pay per paycheck.");
  });
  it("turns schema errors into sentences without code names", () => {
    const card = CardInput.safeParse({ last4: "12", balanceCents: 0, creditLimitCents: -5, apr: 1.5, statementDay: 40 });
    const msg = friendlyError(card.error);
    expect(msg).toContain("Last 4 must be 4 digits");
    expect(msg).toContain("Credit limit can't be negative.");
    expect(msg).toContain("Interest rate (APR) must be between 0% and 100%.");
    expect(msg).toContain("Day your statement closes must be a day from 1 to 31.");
    expect(msg).not.toMatch(/Cents|expected number/);
    const income = IncomeInput.safeParse({ name: "", payFrequency: "biweekly", netPerPaycheckCents: 100, nextPayday: "2026-12" });
    expect(friendlyError(income.error)).toBe("Please fill in Name. Next payday: pick the month, day and year.");
    expect(friendlyError(z.object({ endsOn: z.string() }).safeParse({}).error)).toBe("Please fill in End date.");
  });
  it("says which form fields hold the problem", () => {
    let err: unknown;
    try {
      money(fd({ balance: "abc" }), "balance");
    } catch (e) {
      err = e;
    }
    expect(failure(err)).toEqual({ error: "Current balance: enter a dollar amount, like 1250.00.", fields: ["balance"] });
    // Schema keys are matched to the form field with the same label.
    const income = IncomeInput.safeParse({ name: "Job", payFrequency: "biweekly", netPerPaycheckCents: -1 });
    expect(errorFields(income.error)).toEqual(["netPerPaycheckCents", "net"]);
    // Special-rate keys point at the card form's promo fields first.
    const promo = z.object({ promotions: z.array(z.object({ endsOn: z.string() })) }).safeParse({ promotions: [{}] });
    expect(errorFields(promo.error)[0]).toBe("promoEndsOn");
    expect(failure(new Error("Card not found."))).toEqual({ error: "Card not found." });
  });
  it("falls back to a friendly sentence for unknown errors", () => {
    expect(friendlyError("boom")).toBe("Something went wrong. Please try again.");
  });
});

describe("display dates", () => {
  it("formats ISO dates and months for people", () => {
    expect(formatDate("2026-12-05")).toBe("Dec 5, 2026");
    expect(formatDate("2026-12-05", { year: false })).toBe("Dec 5");
    expect(formatDate(null)).toBe("");
    expect(formatMonth("2026-12")).toBe("December 2026");
  });
});
