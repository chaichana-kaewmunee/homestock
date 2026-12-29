import { describe, expect, it } from "vitest";
import { formatDate, formatDateTime } from "../lib/date";

describe("Date formatting (DD/MM/YYYY)", () => {
  it("formats YYYY-MM-DD strings literally without timezone shift", () => {
    expect(formatDate("2026-12-30")).toBe("30/12/2026");
    expect(formatDate("2026-01-05")).toBe("05/01/2026");
  });

  it("handles null, undefined, and empty values with fallback", () => {
    expect(formatDate(null)).toBe("—");
    expect(formatDate(undefined)).toBe("—");
    expect(formatDate("", "Not set")).toBe("Not set");
  });

  it("formats ISO timestamps as DD/MM/YYYY HH:mm", () => {
    const sample = new Date(2026, 11, 30, 9, 5);
    expect(formatDate(sample)).toBe("30/12/2026");
    expect(formatDateTime(sample)).toBe("30/12/2026 09:05");
  });
});
