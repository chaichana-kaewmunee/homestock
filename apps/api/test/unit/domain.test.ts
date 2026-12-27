import { describe, expect, it } from "bun:test";
import {
  calculateExpiryStatus,
  createInventoryItemSchema,
  diffCalendarDays,
  getLocalDateString,
  passwordSchema,
  roundQuantity,
} from "@homestock/shared";

describe("Expiry calculation (timezone-aware date-only)", () => {
  it("computes local calendar date respecting household timezone", () => {
    // 2026-12-31T18:00:00Z is already 2027-01-01 01:00 in Asia/Bangkok (UTC+7)
    const utcInstant = new Date("2026-12-31T18:00:00.000Z");
    expect(getLocalDateString("UTC", utcInstant)).toBe("2026-12-31");
    expect(getLocalDateString("Asia/Bangkok", utcInstant)).toBe("2027-01-01");
  });

  it("classifies expired, expiring_soon, normal, and no_expiry correctly", () => {
    const now = new Date("2026-06-15T10:00:00.000Z");
    expect(calculateExpiryStatus(null, "UTC", 7, now)).toEqual({
      status: "no_expiry",
      daysUntilExpiry: null,
    });
    expect(calculateExpiryStatus("2026-06-14", "UTC", 7, now)).toEqual({
      status: "expired",
      daysUntilExpiry: -1,
    });
    expect(calculateExpiryStatus("2026-06-15", "UTC", 7, now)).toEqual({
      status: "expiring_soon",
      daysUntilExpiry: 0,
    });
    expect(calculateExpiryStatus("2026-06-22", "UTC", 7, now)).toEqual({
      status: "expiring_soon",
      daysUntilExpiry: 7,
    });
    expect(calculateExpiryStatus("2026-06-23", "UTC", 7, now)).toEqual({
      status: "normal",
      daysUntilExpiry: 8,
    });
  });

  it("calculates day differences accurately across leap years", () => {
    expect(diffCalendarDays("2024-03-01", "2024-02-28")).toBe(2);
  });

  it("rounds NUMERIC(12,3) quantities accurately without float drift", () => {
    expect(roundQuantity(0.1 + 0.2)).toBe(0.3);
    expect(roundQuantity(1.23456)).toBe(1.235);
  });
});

describe("Shared validation schemas", () => {
  it("rejects purchaseDate after expiryDate", () => {
    const res = createInventoryItemSchema.safeParse({
      name: "Milk",
      location: "Fridge",
      quantity: 1,
      unit: "L",
      lowStockThreshold: 0,
      purchaseDate: "2026-07-10",
      expiryDate: "2026-07-05",
    });
    expect(res.success).toBe(false);
  });

  it("rejects non-positive quantities and negative thresholds", () => {
    expect(
      createInventoryItemSchema.safeParse({
        name: "Eggs",
        location: "Fridge",
        quantity: 0,
        unit: "pcs",
        lowStockThreshold: 0,
      }).success
    ).toBe(false);

    expect(
      createInventoryItemSchema.safeParse({
        name: "Eggs",
        location: "Fridge",
        quantity: 12,
        unit: "pcs",
        lowStockThreshold: -1,
      }).success
    ).toBe(false);
  });

  it("enforces password complexity", () => {
    expect(passwordSchema.safeParse("short1").success).toBe(false);
    expect(passwordSchema.safeParse("onlyletters").success).toBe(false);
    expect(passwordSchema.safeParse("12345678").success).toBe(false);
    expect(passwordSchema.safeParse("StrongPass1").success).toBe(true);
  });
});
