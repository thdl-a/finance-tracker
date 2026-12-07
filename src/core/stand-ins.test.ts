import { describe, expect, it } from "vitest";
import { cardFactsFrom, cardFlags, utilizationOf } from "./card-panel";
import { utilization } from "./networth";
import { buildAlerts } from "./alerts";
import { cardAprOf, isMustPayNote, loanRateOf, missingValueNotes, STAND_IN_CARD_APR } from "./stand-ins";

const TODAY = "2026-12-07";

describe("stand-ins for values added later", () => {
  it("uses a high card APR and a 0% loan rate only when the value is missing", () => {
    expect(cardAprOf({ apr: null })).toEqual({ apr: STAND_IN_CARD_APR, estimated: true });
    expect(cardAprOf({ apr: 0 })).toEqual({ apr: 0, estimated: false });
    expect(loanRateOf({ rate: null })).toEqual({ rate: 0, estimated: true });
    expect(loanRateOf({ rate: 0.05 })).toEqual({ rate: 0.05, estimated: false });
  });

  it("notes what's missing, payments first, with singular and plural wording", () => {
    const notes = missingValueNotes({
      cards: [
        { name: "Freedom", apr: null, creditLimitCents: null },
        { name: "Sapphire", apr: 0.2, creditLimitCents: 500_000 },
      ],
      loans: [
        { name: "Car", rate: null, monthlyPaymentCents: null },
        { name: "Student", rate: null, monthlyPaymentCents: 20_000 },
      ],
      bills: [
        { name: "Phone", amountCents: null },
        { name: "Gym", amountCents: null },
        { name: "Rent", amountCents: 150_000 },
      ],
    });
    expect(notes.map((n) => n.tone)).toEqual(["warning", "warning", "info", "info", "info"]);
    expect(notes[0].text).toBe("Add the monthly payment for Car. Until then it isn't in what you must pay.");
    expect(notes[1].text).toBe("Add the amount for Phone and Gym. Until then they aren't counted.");
    expect(notes[2].text).toContain("Freedom");
    expect(notes[2].text).toContain("29.99%");
    // A loan with no payment is already flagged; its missing rate isn't repeated.
    expect(notes[3].text).toBe("No interest rate yet for Student, so the plan doesn't put extra money toward it.");
    expect(notes[4].text).toContain("Freedom");
  });

  it("returns no notes when nothing is missing", () => {
    expect(missingValueNotes({ cards: [{ name: "A", apr: 0.2, creditLimitCents: 1 }], loans: [], bills: [] })).toEqual([]);
  });

  it("card facts: stand-in APR is flagged, a missing limit hides utilization, both link to their field", () => {
    const facts = cardFactsFrom({ creditLimitCents: null, apr: null, dueDay: 15, promotions: [] } as never, null, 50_000, []);
    expect(facts.apr).toBe(STAND_IN_CARD_APR);
    expect(facts.aprEstimated).toBe(true);
    expect(utilizationOf(facts)).toBeNull();
    const flags = cardFlags(facts, TODAY);
    expect(flags.find((f) => f.fixField === "apr")?.tone).toBe("warn");
    expect(flags.find((f) => f.fixField === "limit")).toBeDefined();

    const known = cardFactsFrom({ creditLimitCents: 100_000, apr: 0.2, dueDay: 15, promotions: [] } as never, null, 50_000, []);
    expect(known.aprEstimated).toBe(false);
    expect(cardFlags(known, TODAY).some((f) => f.fixField === "apr" || f.fixField === "limit")).toBe(false);
  });

  it("utilization leaves cards without a limit out of the overall share", () => {
    const u = utilization([
      { id: 1, balanceCents: 30_000, creditLimitCents: 100_000 },
      { id: 2, balanceCents: 90_000, creditLimitCents: null },
    ]);
    expect(u.overall).toBeCloseTo(0.3);
    expect(u.totalBalanceCents).toBe(30_000);
    expect(u.cardsWithoutLimit).toBe(1);
    expect(u.perCard.map((c) => c.id)).toEqual([1]);
  });

  it("no utilization alert for a card without a limit", () => {
    const alerts = buildAlerts({
      today: TODAY,
      cards: [{ id: 1, name: "Freedom", balanceCents: 90_000, creditLimitCents: null, promotions: [] }],
      activations: [],
      promotions: [],
      recurring: [],
    } as never);
    expect(alerts.some((a) => a.kind === "utilization")).toBe(false);
    // Same card with a limit: 90% used is flagged.
    const withLimit = buildAlerts({
      today: TODAY,
      cards: [{ id: 1, name: "Freedom", balanceCents: 90_000, creditLimitCents: 100_000, promotions: [] }],
      activations: [],
      promotions: [],
      recurring: [],
    } as never);
    expect(withLimit.some((a) => a.kind === "utilization")).toBe(true);
  });
});

describe("notes about amounts left out of Must pay", () => {
  it("are told apart from estimate notes", () => {
    const notes = missingValueNotes({
      cards: [{ name: "Card", apr: null, creditLimitCents: null }],
      loans: [{ name: "Car loan", rate: 0.05, monthlyPaymentCents: null }],
      bills: [{ name: "Water", amountCents: null }],
    });
    expect(notes.filter((n) => isMustPayNote(n.text)).map((n) => n.tone)).toEqual(["warning", "warning"]);
    expect(notes.filter((n) => !isMustPayNote(n.text)).every((n) => n.tone === "info")).toBe(true);
  });

  it("a card whose limit was skipped has no 'add it' flag", () => {
    const facts = cardFactsFrom({ creditLimitCents: null, apr: 0.2, dueDay: 5 } as never, null, 100, []);
    expect(cardFlags(facts, "2026-12-07").map((f) => f.fixField)).toContain("limit");
    expect(cardFlags({ ...facts, limitSkipped: true }, "2026-12-07").map((f) => f.fixField)).not.toContain("limit");
  });
});
