import { describe, expect, it } from "vitest";
import { nextStatementAfter } from "./statements";

describe("after a $0 statement", () => {
  it("the next payment is due after the next statement closes", () => {
    // $0 statement closed Nov 28 (due Dec 22, nothing owed); next closes Dec 28, due Jan 22
    expect(nextStatementAfter("2026-11-28", 28, 22, "2026-12-05")).toEqual({ closeDate: "2026-12-28", dueDate: "2027-01-22" });
    // an old $0 statement (Sep): a later statement (Nov 28, not entered) is the one due next, Dec 22
    expect(nextStatementAfter("2026-09-28", 28, 22, "2026-12-05")).toEqual({ closeDate: "2026-11-28", dueDate: "2026-12-22" });
  });
});
