import { describe, expect, it } from "vitest";
import { fieldProblem } from "./field-problem";

describe("fieldProblem", () => {
  it("says what to do about a missing value", () => {
    expect(fieldProblem({ valueMissing: true }, { tag: "input", type: "text" })).toBe("Fill this in.");
    expect(fieldProblem({ valueMissing: true }, { tag: "select", type: "select-one" })).toBe("Pick one.");
    expect(fieldProblem({ valueMissing: true }, { tag: "input", type: "date" })).toBe("Pick a date.");
  });

  it("gives the limit for a number or date out of range", () => {
    expect(fieldProblem({ rangeUnderflow: true }, { tag: "input", type: "number", min: "1900" })).toBe("Enter 1900 or more.");
    expect(fieldProblem({ rangeOverflow: true }, { tag: "input", type: "date", max: "2026-12-31" })).toBe("Pick Dec 31, 2026 or earlier.");
  });

  it("asks for a number when a number field has something else, even if it's required", () => {
    expect(fieldProblem({ badInput: true, valueMissing: true }, { tag: "input", type: "number" })).toBe("Enter a number.");
  });

  it("keeps the form's own message, then the browser's", () => {
    expect(fieldProblem({ customError: true }, { tag: "select", native: "Pick the day too, or clear the date." })).toBe("Pick the day too, or clear the date.");
    expect(fieldProblem({}, { tag: "input", native: "Please use the format shown." })).toBe("Please use the format shown.");
  });
});
