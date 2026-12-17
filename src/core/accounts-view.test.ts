import { describe, expect, it } from "vitest";
import { accountGroups, brandMark, updatedAgo } from "./accounts-view";

const accounts = [
  { id: 1, type: "checking", isLiability: false, balanceCents: 80_000 },
  { id: 2, type: "credit_card", isLiability: true, balanceCents: 30_000 },
  { id: 3, type: "credit_card", isLiability: true, balanceCents: 10_000 },
  { id: 4, type: "loan", isLiability: true, balanceCents: 60_000 },
];
const snap = (accountId: number, asOf: string, balanceCents: number) => ({ accountId, asOf, balanceCents });

describe("accountGroups", () => {
  const groups = accountGroups(accounts, [snap(1, "2026-10-01", 40_000), snap(2, "2026-10-01", 20_000)], "2026-11-01");
  const by = Object.fromEntries(groups.map((g) => [g.key, g]));

  it("groups in order, leaving out empty groups", () => {
    expect(groups.map((g) => g.key)).toEqual(["cash", "cards", "loans"]);
    expect(by.cards.totalCents).toBe(40_000);
    expect(by.cards.share).toBeCloseTo(0.4);
    expect(by.cash.share).toBe(1);
  });

  it("shows a change only when every account had a balance back then", () => {
    expect(by.cash.change).toEqual({ cents: 40_000, ratio: 1 });
    expect(by.cards.change).toBeNull(); // card 3 is newer
    expect(by.loans.change).toBeNull();
  });
});

describe("updatedAgo", () => {
  const now = Date.parse("2026-11-10T18:00:00Z");
  it("uses the sync time when there is a recent one", () => {
    expect(updatedAgo("2026-11-10", "2026-11-10T17:44:00Z", "2026-11-10", now)).toBe("16 minutes ago");
    expect(updatedAgo("2026-11-10", "2026-11-10T16:00:00Z", "2026-11-10", now)).toBe("2 hours ago");
  });
  it("falls back to the day", () => {
    expect(updatedAgo("2026-11-09", null, "2026-11-10", now)).toBe("yesterday");
    expect(updatedAgo("2026-11-07", "2026-11-07T10:00:00Z", "2026-11-10", now)).toBe("3 days ago");
    expect(updatedAgo("2026-09-01", null, "2026-11-10", now)).toBe("Sep 1, 2026");
    expect(updatedAgo(null, null, "2026-11-10", now)).toBe("no balance yet");
  });
});

describe("brandMark", () => {
  it("picks a color and initials", () => {
    expect(brandMark("TD Bank")).toEqual({ tile: "bg-[#1a7f37]", initials: "TD" });
    expect(brandMark("Chase")).toEqual({ tile: "bg-[#0b4ea2]", initials: "Ch" });
    expect(brandMark("Some Credit Union")).toEqual({ tile: "bg-[#64748b]", initials: "SC" });
  });
});
