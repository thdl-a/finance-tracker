import { describe, expect, it } from "vitest";
import { findPrivate } from "./check-private";

describe("private strings check", () => {
  it("finds each listed string, ignoring case, with the line it's on", () => {
    const text = "commit abc\n+const pay = 1234.56; // from MyPC\n+fine line";
    expect(findPrivate(text, ["mypc", "1234.56", "not-there"])).toEqual([
      { value: "mypc", line: "+const pay = 1234.56; // from MyPC" },
      { value: "1234.56", line: "+const pay = 1234.56; // from MyPC" },
    ]);
  });
  it("finds nothing in clean text", () => {
    expect(findPrivate("all fictional", ["secret"])).toEqual([]);
  });
});
