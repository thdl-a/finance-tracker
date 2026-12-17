import { describe, expect, it } from "vitest";
import { formatDateTime } from "./dates";

describe("formatDateTime", () => {
  it("shows a moment as the app's date plus a 12-hour time, in the given time zone", () => {
    expect(formatDateTime("2026-12-14T01:45:21Z", "America/New_York")).toBe("Dec 13, 2026 · 8:45 PM");
    expect(formatDateTime("2026-07-04T12:05:00Z", "UTC")).toBe("Jul 4, 2026 · 12:05 PM");
    expect(formatDateTime("2026-01-01T00:00:00Z", "UTC")).toBe("Jan 1, 2026 · 12:00 AM");
  });
  it("leaves anything that isn't a moment as it is", () => {
    expect(formatDateTime("not a date")).toBe("not a date");
  });
});
