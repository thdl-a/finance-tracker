import { describe, expect, it } from "vitest";
import { roughMoney } from "./projection-chart";

describe("roughMoney", () => {
  it("rounds far-off amounts instead of showing cents", () => {
    expect(roughMoney(95_312_345)).toBe("$953K");
    expect(roughMoney(123_456_789)).toBe("$1.23M");
    expect(roughMoney(4_000_000)).toBe("$40K");
    expect(roughMoney(0)).toBe("$0");
  });
});
