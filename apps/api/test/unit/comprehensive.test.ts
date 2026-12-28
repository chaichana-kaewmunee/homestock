import { describe, expect, it } from "bun:test";
import {
  acceptInvitationSchema,
  adjustInventoryQuantitySchema,
  calculateExpiryStatus,
  createCategorySchema,
  createHouseholdSchema,
  createInventoryItemSchema,
  createInvitationSchema,
  createShoppingItemSchema,
  diffCalendarDays,
  emailSchema,
  getLocalDateString,
  inventoryListQuerySchema,
  isValidDateOnly,
  isValidTimezone,
  loginSchema,
  paginationQuerySchema,
  passwordSchema,
  registerSchema,
  updateHouseholdSchema,
  updateInventoryItemSchema,
  updateNotificationPreferencesSchema,
  updateShoppingItemSchema,
} from "@homestock/shared";
import {
  buildClearSessionCookie,
  buildSessionSetCookie,
  parseSessionCookie,
} from "../../src/middleware/auth";
import { ok, okPaged, fail } from "../../src/lib/response";
import { AppError, isPgErrorCode } from "../../src/lib/errors";

describe("Authentication unit tests", () => {
  it("normalizes valid emails and rejects invalid ones", () => {
    expect(emailSchema.parse("  User@Example.COM ")).toBe("user@example.com");
    expect(emailSchema.safeParse("not-an-email").success).toBe(false);
    expect(emailSchema.safeParse("").success).toBe(false);
  });

  it("enforces password complexity and length boundaries", () => {
    expect(passwordSchema.safeParse("Abc1234").success).toBe(false); // 7 chars
    expect(passwordSchema.safeParse("Abc12345").success).toBe(true); // 8 chars
    expect(passwordSchema.safeParse("onlyletters").success).toBe(false);
    expect(passwordSchema.safeParse("123456789").success).toBe(false);
    expect(passwordSchema.safeParse("A1".repeat(65)).success).toBe(false); // > 128 chars
  });

  it("validates register and login schemas", () => {
    expect(
      registerSchema.safeParse({
        name: "Alice",
        email: "alice@example.com",
        password: "Password1",
      }).success
    ).toBe(true);
    expect(
      registerSchema.safeParse({
        name: "",
        email: "alice@example.com",
        password: "Password1",
      }).success
    ).toBe(false);
    expect(
      loginSchema.safeParse({ email: "alice@example.com", password: "" }).success
    ).toBe(false);
  });

  it("hashes and verifies passwords with Argon2id via Bun.password", async () => {
    const hash = await Bun.password.hash("SecurePass99!", {
      algorithm: "argon2id",
    });
    expect(hash.startsWith("$argon2id$")).toBe(true);
    expect(await Bun.password.verify("SecurePass99!", hash)).toBe(true);
    expect(await Bun.password.verify("WrongPass99!", hash)).toBe(false);
  });

  it("builds, parses, and clears session cookies safely", () => {
    const setCookie = buildSessionSetCookie("tok_abc+123=");
    expect(setCookie).toContain("HttpOnly");
    expect(setCookie).toContain("Path=/");
    expect(setCookie).toContain("Max-Age=");
    expect(setCookie).toContain("SameSite=");

    const raw = `other=1; homestock_session=${encodeURIComponent("tok_abc+123=")}; foo=bar`;
    expect(parseSessionCookie(raw)).toBe("tok_abc+123=");
    expect(parseSessionCookie("other=1")).toBeNull();
    expect(parseSessionCookie(null)).toBeNull();
    // DEF-03: malformed percent-encoding must return null instead of throwing URIError
    expect(parseSessionCookie("homestock_session=%E0%A4%A")).toBeNull();
    expect(parseSessionCookie("homestock_session=%")).toBeNull();

    const clear = buildClearSessionCookie();
    expect(clear).toContain("Max-Age=0");
    expect(clear).toContain("HttpOnly");
  });
});

describe("Household & Invitation validation", () => {
  it("validates IANA timezones and household settings bounds", () => {
    expect(isValidTimezone("Asia/Bangkok")).toBe(true);
    expect(isValidTimezone("America/New_York")).toBe(true);
    expect(isValidTimezone("Invalid/Timezone")).toBe(false);

    expect(
      createHouseholdSchema.safeParse({
        name: "Home",
        timezone: "Asia/Bangkok",
        expiringSoonDays: 7,
      }).success
    ).toBe(true);
    expect(
      createHouseholdSchema.safeParse({
        name: "Home",
        timezone: "Bad/Zone",
      }).success
    ).toBe(false);
    expect(
      updateHouseholdSchema.safeParse({ expiringSoonDays: 0 }).success
    ).toBe(false);
    expect(
      updateHouseholdSchema.safeParse({ expiringSoonDays: 91 }).success
    ).toBe(false);
  });

  it("prevents creating owner invitations via schema", () => {
    expect(
      createInvitationSchema.safeParse({
        invitedEmail: "guest@example.com",
        role: "member",
      }).success
    ).toBe(true);
    expect(
      createInvitationSchema.safeParse({
        invitedEmail: "guest@example.com",
        role: "admin",
      }).success
    ).toBe(true);
    expect(
      createInvitationSchema.safeParse({
        invitedEmail: "guest@example.com",
        role: "owner",
      }).success
    ).toBe(false);
    expect(acceptInvitationSchema.safeParse({ token: "short" }).success).toBe(false);
  });
});

describe("Inventory & Date/Timezone edge cases", () => {
  it("validates real calendar dates strictly", () => {
    expect(isValidDateOnly("2026-06-15")).toBe(true);
    expect(isValidDateOnly("2024-02-29")).toBe(true); // leap year
    expect(isValidDateOnly("2026-02-29")).toBe(false); // non-leap year
    expect(isValidDateOnly("2026-13-01")).toBe(false);
    expect(isValidDateOnly("2026-06-31")).toBe(false);
    expect(isValidDateOnly("15-06-2026")).toBe(false);
  });

  it("computes expiry status across timezone and DST boundaries", () => {
    // 2026-12-31T18:00:00Z = 2027-01-01 in Asia/Bangkok (UTC+7)
    const nyeUtc = new Date("2026-12-31T18:00:00.000Z");
    expect(getLocalDateString("UTC", nyeUtc)).toBe("2026-12-31");
    expect(getLocalDateString("Asia/Bangkok", nyeUtc)).toBe("2027-01-01");

    expect(calculateExpiryStatus("2026-12-31", "UTC", 3, nyeUtc).status).toBe(
      "expiring_soon"
    );
    expect(
      calculateExpiryStatus("2026-12-31", "Asia/Bangkok", 3, nyeUtc).status
    ).toBe("expired");

    // DST transition in America/New_York (spring forward 2026-03-08)
    const dstInstant = new Date("2026-03-08T08:00:00.000Z");
    expect(getLocalDateString("America/New_York", dstInstant)).toBe("2026-03-08");
    expect(diffCalendarDays("2026-03-09", "2026-03-08")).toBe(1);
  });

  it("validates quantity adjustments and rejects initial_stock or zero change", () => {
    expect(
      adjustInventoryQuantitySchema.safeParse({
        movementType: "initial_stock",
        quantityChange: 5,
      }).success
    ).toBe(false);
    expect(
      adjustInventoryQuantitySchema.safeParse({
        movementType: "adjustment",
        quantityChange: 0,
      }).success
    ).toBe(false);
    expect(
      adjustInventoryQuantitySchema.safeParse({
        movementType: "consumption",
        quantityChange: -2.5,
        reason: "Used for dinner",
      }).success
    ).toBe(true);
    // DEF-05 & DEF-06: sub-milligram changes and mismatched movementType signs are rejected
    expect(
      adjustInventoryQuantitySchema.safeParse({
        movementType: "adjustment",
        quantityChange: 0.0004,
      }).success
    ).toBe(false);
    expect(
      adjustInventoryQuantitySchema.safeParse({
        movementType: "increase",
        quantityChange: -5,
      }).success
    ).toBe(false);
    expect(
      adjustInventoryQuantitySchema.safeParse({
        movementType: "decrease",
        quantityChange: 5,
      }).success
    ).toBe(false);
    expect(
      adjustInventoryQuantitySchema.safeParse({
        movementType: "consumption",
        quantityChange: 1,
      }).success
    ).toBe(false);
    expect(
      adjustInventoryQuantitySchema.safeParse({
        movementType: "correction",
        quantityChange: -1.25,
      }).success
    ).toBe(true);
  });

  it("validates updateInventoryItemSchema date order", () => {
    expect(
      updateInventoryItemSchema.safeParse({
        purchaseDate: "2026-08-10",
        expiryDate: "2026-08-01",
      }).success
    ).toBe(false);
    expect(
      updateInventoryItemSchema.safeParse({
        purchaseDate: "2026-08-01",
        expiryDate: "2026-08-01",
      }).success
    ).toBe(true);
  });

  it("rejects empty unit or invalid category color", () => {
    expect(
      createInventoryItemSchema.safeParse({
        name: "Rice",
        quantity: 2,
        unit: "   ",
      }).success
    ).toBe(false);
    expect(
      createCategorySchema.safeParse({ name: "Dairy", color: "blue" }).success
    ).toBe(false);
    expect(
      createCategorySchema.safeParse({ name: "Dairy", color: "#0ea5e9" }).success
    ).toBe(true);
  });

  it("enforces pagination bounds and sorting allowlist", () => {
    expect(paginationQuerySchema.parse({}).pageSize).toBe(20);
    expect(paginationQuerySchema.safeParse({ pageSize: 101 }).success).toBe(false);
    expect(paginationQuerySchema.safeParse({ page: 0 }).success).toBe(false);
    expect(
      inventoryListQuerySchema.safeParse({ sortBy: "id; DROP TABLE users" })
        .success
    ).toBe(false);
    expect(
      inventoryListQuerySchema.safeParse({ sortBy: "expiryDate", sortDir: "desc" })
        .success
    ).toBe(true);
  });
});

describe("Shopping list & Notification preferences validation", () => {
  it("validates shopping items and rejects non-positive quantities", () => {
    expect(
      createShoppingItemSchema.safeParse({ name: "Milk", quantity: 2, unit: "L" })
        .success
    ).toBe(true);
    expect(
      createShoppingItemSchema.safeParse({ name: "Milk", quantity: 0 }).success
    ).toBe(false);
    // DEF-05: rejects sub-milligram quantities (< 0.001) that would round to 0.000 in NUMERIC(12,3)
    expect(
      createShoppingItemSchema.safeParse({ name: "Salt", quantity: 0.0004 }).success
    ).toBe(false);
    expect(
      updateShoppingItemSchema.safeParse({ quantity: 0.0004 }).success
    ).toBe(false);
    expect(
      createInventoryItemSchema.safeParse({
        name: "Spice",
        quantity: 0.0004,
        unit: "kg",
      }).success
    ).toBe(false);
    expect(
      updateShoppingItemSchema.safeParse({ status: "invalid" }).success
    ).toBe(false);
    expect(
      updateShoppingItemSchema.safeParse({ status: "purchased" }).success
    ).toBe(true);
  });

  it("validates notification preference toggles", () => {
    expect(
      updateNotificationPreferencesSchema.safeParse({
        expiringSoonEnabled: false,
      }).success
    ).toBe(true);
    expect(
      updateNotificationPreferencesSchema.safeParse({
        expiringSoonEnabled: "yes",
      }).success
    ).toBe(false);
  });
});

describe("Response envelopes & error helpers", () => {
  it("formats standard success, paginated, and error envelopes", () => {
    expect(ok({ id: "1" })).toEqual({ success: true, data: { id: "1" }, meta: null });
    expect(okPaged(["a", "b"], 1, 20, 45).meta).toEqual({
      page: 1,
      pageSize: 20,
      total: 45,
      totalPages: 3,
    });
    expect(fail("FORBIDDEN", "Denied")).toEqual({
      success: false,
      error: { code: "FORBIDDEN", message: "Denied", details: [] },
    });
  });

  it("detects PostgreSQL error codes directly and in cause", () => {
    expect(isPgErrorCode({ code: "23505" }, "23505")).toBe(true);
    expect(isPgErrorCode({ cause: { code: "23503" } }, "23503")).toBe(true);
    expect(isPgErrorCode({ code: "22000" }, "23505")).toBe(false);
    expect(AppError.forbidden().statusCode).toBe(403);
    expect(AppError.unauthorized().statusCode).toBe(401);
    expect(AppError.notFound().statusCode).toBe(404);
  });
});
