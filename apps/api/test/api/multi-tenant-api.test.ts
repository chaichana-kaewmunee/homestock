import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { eq } from "drizzle-orm";
import { createApp } from "../../src/app";
import { checkDatabaseHealth, db } from "../../src/db/client";
import { households, notifications, users } from "../../src/db/schema/index";
import { reportError } from "../../src/lib/observability";
import { authService } from "../../src/modules/auth/service";
import { distributedRateLimiter } from "../../src/security/rate-limiter";

const dbAvailable = await checkDatabaseHealth();
const app = createApp();

async function jsonPost(
  path: string,
  body: unknown,
  cookie?: string
): Promise<{ status: number; body: Record<string, unknown>; setCookie: string | null }> {
  const res = await app.handle(
    new Request(`http://localhost:3001${path}`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Requested-With": "XMLHttpRequest",
        ...(cookie ? { Cookie: cookie } : {}),
      },
      body: JSON.stringify(body),
    })
  );
  const rawSetCookie = res.headers.get("set-cookie");
  const parsedCookie = rawSetCookie ? rawSetCookie.split(";")[0] ?? null : null;
  const json = (await res.json()) as Record<string, unknown>;
  return { status: res.status, body: json, setCookie: parsedCookie };
}

async function jsonGet(
  path: string,
  cookie?: string
): Promise<{ status: number; body: Record<string, unknown> }> {
  const res = await app.handle(
    new Request(`http://localhost:3001${path}`, {
      method: "GET",
      headers: cookie ? { Cookie: cookie } : {},
    })
  );
  return { status: res.status, body: (await res.json()) as Record<string, unknown> };
}

async function jsonDelete(
  path: string,
  cookie?: string
): Promise<{ status: number; body: Record<string, unknown> }> {
  const res = await app.handle(
    new Request(`http://localhost:3001${path}`, {
      method: "DELETE",
      headers: {
        "X-Requested-With": "XMLHttpRequest",
        ...(cookie ? { Cookie: cookie } : {}),
      },
    })
  );
  return { status: res.status, body: (await res.json()) as Record<string, unknown> };
}

describe.skipIf(!dbAvailable)("API Multi-Tenant Isolation & Auth Injection", () => {
  const suffix = `${Date.now()}-${Math.floor(Math.random() * 10000)}`;
  let cookieA = "";
  let cookieB = "";
  let cookieC = "";
  let cookieD = "";
  let householdAId = "";
  let householdBId = "";
  const createdEmails: string[] = [];

  beforeAll(async () => {
    const reg = async (label: string) => {
      const email = `${label}-${suffix}@test.local`;
      createdEmails.push(email);
      const r = await jsonPost("/api/auth/register", {
        name: `User ${label}`,
        email,
        password: "Password123!",
      });
      expect(r.status).toBe(201);
      return {
        cookie: r.setCookie!,
        email,
      };
    };

    const userA = await reg("a");
    const userB = await reg("b");
    const userC = await reg("c");
    const userD = await reg("d");
    cookieA = userA.cookie;
    cookieB = userB.cookie;
    cookieC = userC.cookie;
    cookieD = userD.cookie;

    const ha = await jsonPost(
      "/api/households",
      { name: `HH-A-${suffix}`, timezone: "Asia/Bangkok" },
      cookieA
    );
    expect(ha.status).toBe(201);
    householdAId = (ha.body.data as { id: string }).id;

    const hb = await jsonPost(
      "/api/households",
      { name: `HH-B-${suffix}`, timezone: "UTC" },
      cookieC
    );
    expect(hb.status).toBe(201);
    householdBId = (hb.body.data as { id: string }).id;

    // Invite User B as member of Household A (verify B's email first — HS-01)
    const meBInit = await jsonGet("/api/auth/me", cookieB);
    const userBId = (meBInit.body.data as { user: { id: string } }).user.id;
    const verifyIssued = await authService.requestEmailVerification(userBId, {
      ipAddress: "127.0.0.1",
      userAgent: "bun-test",
    });
    expect(verifyIssued.verifyToken).toBeTruthy();
    const verifyRes = await jsonPost(
      "/api/v1/auth/verify-email",
      { token: verifyIssued.verifyToken },
      cookieB
    );
    expect(verifyRes.status).toBe(200);

    const inv = await jsonPost(
      `/api/households/${householdAId}/invitations`,
      { invitedEmail: userB.email, role: "member" },
      cookieA
    );
    expect(inv.status).toBe(201);
    const token = (inv.body.data as { inviteToken: string }).inviteToken;
    const acc = await jsonPost("/api/invitations/accept", { token }, cookieB);
    expect(acc.status).toBe(200);
  });

  afterAll(async () => {
    if (householdAId) await db.delete(households).where(eq(households.id, householdAId));
    if (householdBId) await db.delete(households).where(eq(households.id, householdBId));
    for (const email of createdEmails) {
      await db.delete(users).where(eq(users.email, email));
    }
  });

  it("blocks unauthenticated access with 401", async () => {
    const res = await jsonGet(`/api/households/${householdAId}/inventory`);
    expect(res.status).toBe(401);
  });

  it("blocks cross-household access (User A -> B, User C -> A, User D -> A)", async () => {
    expect((await jsonGet(`/api/households/${householdBId}`, cookieA)).status).toBe(404);
    expect((await jsonGet(`/api/households/${householdAId}/inventory`, cookieC)).status).toBe(404);
    expect((await jsonGet(`/api/households/${householdAId}`, cookieD)).status).toBe(404);
  });

  it("blocks member (User B) from owner/admin-only actions with 403", async () => {
    const inviteRes = await jsonPost(
      `/api/households/${householdAId}/invitations`,
      { invitedEmail: "nobody@test.local", role: "member" },
      cookieB
    );
    expect(inviteRes.status).toBe(403);

    const catRes = await jsonPost(
      `/api/households/${householdAId}/categories`,
      { name: "Unauthorized Cat", color: "#10b981", icon: "package" },
      cookieB
    );
    expect(catRes.status).toBe(403);

    const auditRes = await jsonGet(
      `/api/households/${householdAId}/audit-logs`,
      cookieB
    );
    expect(auditRes.status).toBe(403);
  });

  it("verifies revoked session cookie cannot access protected routes", async () => {
    const logout = await jsonPost("/api/auth/logout", {}, cookieD);
    expect(logout.status).toBe(200);
    const after = await jsonGet("/api/auth/me", cookieD);
    expect(after.status).toBe(401);
  });

  it("DEF-03: rejects malformed percent-encoded session cookie with 401 instead of 500 URIError", async () => {
    const malformed = await jsonGet("/api/auth/me", "homestock_session=%E0%A4%A");
    expect(malformed.status).toBe(401);
    expect((malformed.body.error as { code: string }).code).toBe(
      "AUTHENTICATION_REQUIRED"
    );
  });

  it("DEF-07: rejects inviting an existing member (409), blocks sole-owner self-leave (409), and allows regular member self-leave (200)", async () => {
    const meA = await jsonGet("/api/auth/me", cookieA);
    const meB = await jsonGet("/api/auth/me", cookieB);
    const userA = (meA.body.data as { user: { id: string; email: string } }).user;
    const userB = (meB.body.data as { user: { id: string; email: string } }).user;

    // Inviting User B who is already a member of Household A must reject with 409
    const dupInvite = await jsonPost(
      `/api/households/${householdAId}/invitations`,
      { invitedEmail: userB.email, role: "admin" },
      cookieA
    );
    expect(dupInvite.status).toBe(409);

    // Regular member B cannot remove Owner A (403)
    const illegalRemove = await jsonDelete(
      `/api/households/${householdAId}/members/${userA.id}`,
      cookieB
    );
    expect(illegalRemove.status).toBe(403);

    // Sole Owner A cannot self-leave (409)
    const ownerSelfLeave = await jsonDelete(
      `/api/households/${householdAId}/members/${userA.id}`,
      cookieA
    );
    expect(ownerSelfLeave.status).toBe(409);

    // Regular member B CAN self-leave (200) and then loses access to Household A (404)
    const memberSelfLeave = await jsonDelete(
      `/api/households/${householdAId}/members/${userB.id}`,
      cookieB
    );
    expect(memberSelfLeave.status).toBe(200);
    const afterLeave = await jsonGet(`/api/households/${householdAId}`, cookieB);
    expect(afterLeave.status).toBe(404);
  });

  it("DEF-11 & DEF-13: enforces X-Requested-With CSRF header across all envs, rate-limits password changes, and paginates shopping-list & invitations", async () => {
    distributedRateLimiter.resetLocal();

    // Missing both Origin and X-Requested-With on POST must fail with 403 CSRF_VALIDATION_FAILED in test/dev too
    const missingCsrfRes = await app.handle(
      new Request(`http://localhost:3001/api/households`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Cookie: cookieA,
        },
        body: JSON.stringify({ name: "CSRF Bypass Attempt" }),
      })
    );
    expect(missingCsrfRes.status).toBe(403);
    const csrfBody = (await missingCsrfRes.json()) as { error: { code: string } };
    expect(csrfBody.error.code).toBe("CSRF_VALIDATION_FAILED");

    // Shopping list & invitations return PaginationMeta and respect pageSize bounds
    await jsonPost(
      `/api/households/${householdAId}/shopping-list`,
      { name: "Paginated Item 1", quantity: 1, unit: "pcs" },
      cookieA
    );
    await jsonPost(
      `/api/households/${householdAId}/shopping-list`,
      { name: "Paginated Item 2", quantity: 1, unit: "pcs" },
      cookieA
    );
    const pagedShop = await jsonGet(
      `/api/households/${householdAId}/shopping-list?page=1&pageSize=1`,
      cookieA
    );
    expect(pagedShop.status).toBe(200);
    expect((pagedShop.body.data as unknown[]).length).toBe(1);
    expect((pagedShop.body.meta as { pageSize: number; total: number }).pageSize).toBe(1);
    expect((pagedShop.body.meta as { total: number }).total).toBeGreaterThanOrEqual(2);

    const pagedInv = await jsonGet(
      `/api/households/${householdAId}/invitations?page=1&pageSize=1`,
      cookieA
    );
    expect(pagedInv.status).toBe(200);
    expect((pagedInv.body.meta as { pageSize: number }).pageSize).toBe(1);

    // Password change endpoint enforces authRateLimitMax (429 before global 120 limit)
    let hitPasswordRateLimit = false;
    for (let i = 0; i < 110; i += 1) {
      const pwRes = await jsonPost(
        "/api/users/me/password",
        { currentPassword: "", newPassword: "short" },
        cookieC
      );
      if (pwRes.status === 429) {
        hitPasswordRateLimit = true;
        break;
      }
    }
    expect(hitPasswordRateLimit).toBe(true);
    distributedRateLimiter.resetLocal();
  });

  it("CW-01 & CW-07: replays Idempotency-Key without double stock deduction, rejects mismatched payload (409), and enforces optimistic version lock (409)", async () => {
    const createKey = `idem-create-${suffix}`;
    const createRes1 = await app.handle(
      new Request(`http://localhost:3001/api/households/${householdAId}/inventory`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Requested-With": "XMLHttpRequest",
          "Idempotency-Key": createKey,
          Cookie: cookieA,
        },
        body: JSON.stringify({
          name: `IdemMilk-${suffix}`,
          location: "Fridge",
          quantity: 5,
          unit: "L",
        }),
      })
    );
    expect(createRes1.status).toBe(201);
    const createdBody1 = (await createRes1.json()) as {
      data: { id: string; quantity: number; version: number };
    };
    const itemId = createdBody1.data.id;
    expect(createdBody1.data.version).toBe(1);

    // Retry with same Idempotency-Key & payload -> replayed 201, same item id
    const createRes2 = await app.handle(
      new Request(`http://localhost:3001/api/households/${householdAId}/inventory`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Requested-With": "XMLHttpRequest",
          "Idempotency-Key": createKey,
          Cookie: cookieA,
        },
        body: JSON.stringify({
          name: `IdemMilk-${suffix}`,
          location: "Fridge",
          quantity: 5,
          unit: "L",
        }),
      })
    );
    expect(createRes2.status).toBe(201);
    expect(createRes2.headers.get("x-idempotent-replay")).toBe("true");
    const createdBody2 = (await createRes2.json()) as { data: { id: string } };
    expect(createdBody2.data.id).toBe(itemId);

    // Reusing same key with different payload -> 409 conflict
    const mismatchRes = await app.handle(
      new Request(`http://localhost:3001/api/households/${householdAId}/inventory`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Requested-With": "XMLHttpRequest",
          "Idempotency-Key": createKey,
          Cookie: cookieA,
        },
        body: JSON.stringify({
          name: "Different Item",
          location: "Pantry",
          quantity: 2,
          unit: "pcs",
        }),
      })
    );
    expect(mismatchRes.status).toBe(409);

    // Retry consume with same Idempotency-Key -> deducts ONLY 1 (5 -> 4, NOT 3)
    const consumeKey = `idem-consume-${suffix}`;
    const c1 = await app.handle(
      new Request(
        `http://localhost:3001/api/households/${householdAId}/inventory/${itemId}/consume`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "X-Requested-With": "XMLHttpRequest",
            "Idempotency-Key": consumeKey,
            Cookie: cookieA,
          },
          body: JSON.stringify({ quantity: 1 }),
        }
      )
    );
    expect(c1.status).toBe(200);
    const c2 = await app.handle(
      new Request(
        `http://localhost:3001/api/households/${householdAId}/inventory/${itemId}/consume`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "X-Requested-With": "XMLHttpRequest",
            "Idempotency-Key": consumeKey,
            Cookie: cookieA,
          },
          body: JSON.stringify({ quantity: 1 }),
        }
      )
    );
    expect(c2.status).toBe(200);
    expect(c2.headers.get("x-idempotent-replay")).toBe("true");
    const afterCheck = await jsonGet(
      `/api/households/${householdAId}/inventory/${itemId}`,
      cookieA
    );
    expect((afterCheck.body.data as { quantity: number; version: number }).quantity).toBe(4);
    expect((afterCheck.body.data as { quantity: number; version: number }).version).toBe(2);

    // Optimistic locking: stale version=1 PATCH fails with 409; current version=2 succeeds
    const stalePatch = await app.handle(
      new Request(
        `http://localhost:3001/api/households/${householdAId}/inventory/${itemId}`,
        {
          method: "PATCH",
          headers: {
            "Content-Type": "application/json",
            "X-Requested-With": "XMLHttpRequest",
            Cookie: cookieA,
          },
          body: JSON.stringify({ notes: "Stale edit", version: 1 }),
        }
      )
    );
    expect(stalePatch.status).toBe(409);

    const freshPatch = await app.handle(
      new Request(
        `http://localhost:3001/api/households/${householdAId}/inventory/${itemId}`,
        {
          method: "PATCH",
          headers: {
            "Content-Type": "application/json",
            "X-Requested-With": "XMLHttpRequest",
            Cookie: cookieA,
          },
          body: JSON.stringify({ notes: "Fresh edit", version: 2 }),
        }
      )
    );
    expect(freshPatch.status).toBe(200);
    expect((await freshPatch.json()).data.version).toBe(3);
  });

  it("CW-15: issuing a second invitation for the same email revokes the previous active invitation", async () => {
    const email = `reinvite-${suffix}@test.local`;
    const first = await jsonPost(
      `/api/households/${householdAId}/invitations`,
      { invitedEmail: email, role: "member" },
      cookieA
    );
    expect(first.status).toBe(201);
    const firstId = (first.body.data as { invitation: { id: string } }).invitation.id;

    const second = await jsonPost(
      `/api/households/${householdAId}/invitations`,
      { invitedEmail: email, role: "admin" },
      cookieA
    );
    expect(second.status).toBe(201);

    const listRes = await jsonGet(
      `/api/households/${householdAId}/invitations?page=1&pageSize=20`,
      cookieA
    );
    const rows = listRes.body.data as Array<{ id: string; revokedAt: string | null }>;
    const oldRow = rows.find((r) => r.id === firstId);
    expect(oldRow?.revokedAt).not.toBeNull();
  });

  it("CW-10: /api/v1/* mirrors /api/* handlers and sets X-API-Version: v1", async () => {
    const legacyRes = await jsonGet("/api/auth/me", cookieA);
    expect(legacyRes.status).toBe(200);
    const legacyUserId = (legacyRes.body.data as { user: { id: string } }).user.id;

    const res = await app.handle(
      new Request("http://localhost:3001/api/v1/auth/me", {
        headers: {
          "X-Requested-With": "XMLHttpRequest",
          Cookie: cookieA,
        },
      })
    );
    expect(res.status).toBe(200);
    expect(res.headers.get("x-api-version")).toBe("v1");
    const json = (await res.json()) as { success: boolean; data: { user: { id: string } } };
    expect(json.success).toBe(true);
    expect(json.data.user.id).toBe(legacyUserId);
  });

  it("CW-09 & CW-26: password reset is non-enumerating, single-use, revokes sessions; reportError is safe no-op without webhook", async () => {
    const unknownRes = await jsonPost("/api/auth/forgot-password", {
      email: `nobody-${suffix}@test.local`,
    });
    expect(unknownRes.status).toBe(200);
    expect(unknownRes.body.success).toBe(true);

    const resetEmail = `reset-${suffix}@test.local`;
    const reg = await jsonPost("/api/auth/register", {
      name: "Reset User",
      email: resetEmail,
      password: "OldPassword1!",
    });
    expect(reg.status).toBe(201);
    const oldCookie = reg.setCookie!.split(";")[0]!;

    const forgotRoute = await jsonPost("/api/auth/forgot-password", {
      email: resetEmail,
    });
    expect(forgotRoute.status).toBe(200);
    // Route must never leak raw reset token
    expect(forgotRoute.body.data).not.toHaveProperty("resetToken");

    const issued = await authService.requestPasswordReset(resetEmail, {
      ipAddress: "127.0.0.1",
      userAgent: "bun-test",
    });
    expect(issued.resetToken).toBeTruthy();

    const resetRes = await jsonPost("/api/auth/reset-password", {
      token: issued.resetToken,
      newPassword: "NewPassword2!",
    });
    expect(resetRes.status).toBe(200);

    // Old session revoked
    const meOld = await jsonGet("/api/auth/me", oldCookie);
    expect(meOld.status).toBe(401);

    // Token is single-use
    const reuseRes = await jsonPost("/api/auth/reset-password", {
      token: issued.resetToken,
      newPassword: "AnotherPassword3!",
    });
    expect(reuseRes.status).toBe(400);

    // New password works
    const loginNew = await jsonPost("/api/auth/login", {
      email: resetEmail,
      password: "NewPassword2!",
    });
    expect(loginNew.status).toBe(200);

    // Cleanup temp user
    await db.delete(users).where(eq(users.email, resetEmail));

    // CW-26: safe no-op when ERROR_REPORTING_WEBHOOK_URL is not configured
    expect(
      await reportError({ source: "api", message: "test error event" })
    ).toBe(false);
  });

  it("Enhancements: barcode lookup, unit price dashboard value, CSV export (formula-safe), and owner/admin worker-status RBAC", async () => {
    const barcode = `8850123${Math.floor(100000 + Math.random() * 899999)}`;
    const createRes = await jsonPost(
      `/api/households/${householdAId}/inventory`,
      {
        name: `=FormulaMilk-${suffix}`,
        location: "Fridge",
        quantity: 2,
        unit: "L",
        barcode,
        unitPrice: 45.5,
      },
      cookieA
    );
    expect(createRes.status).toBe(201);
    const created = createRes.body.data as { barcode: string; unitPrice: number };
    expect(created.barcode).toBe(barcode);
    expect(created.unitPrice).toBe(45.5);

    // Exact barcode lookup
    const lookupRes = await jsonGet(
      `/api/households/${householdAId}/inventory?barcode=${barcode}`,
      cookieA
    );
    expect(lookupRes.status).toBe(200);
    const found = lookupRes.body.data as Array<{ barcode: string }>;
    expect(found.length).toBe(1);
    expect(found[0]?.barcode).toBe(barcode);

    // Dashboard includes stock value (>= 91.00)
    const dashRes = await jsonGet(
      `/api/households/${householdAId}/dashboard`,
      cookieA
    );
    expect(dashRes.status).toBe(200);
    expect(
      (dashRes.body.data as { totalStockValue: number }).totalStockValue
    ).toBeGreaterThanOrEqual(91);

    // CSV export neutralizes formula injection (= -> '=)
    const exportRes = await app.handle(
      new Request(
        `http://localhost:3001/api/v1/households/${householdAId}/inventory/export?barcode=${barcode}`,
        {
          headers: {
            "X-Requested-With": "XMLHttpRequest",
            Cookie: cookieA,
          },
        }
      )
    );
    expect(exportRes.status).toBe(200);
    expect(exportRes.headers.get("content-type")).toContain("text/csv");
    expect(exportRes.headers.get("cache-control")).toBe("no-store");
    const csvText = await exportRes.text();
    expect(csvText).toContain(`'=FormulaMilk-${suffix}`);

    // Worker status: owner -> 200, non-member (left in DEF-07) -> 404 anti-enumeration
    const workerOwner = await jsonGet(
      `/api/households/${householdAId}/notifications/worker-status`,
      cookieA
    );
    expect(workerOwner.status).toBe(200);
    expect(workerOwner.body.data).toHaveProperty("pending");
    expect(workerOwner.body.data).toHaveProperty("failed");

    const workerMember = await jsonGet(
      `/api/households/${householdAId}/notifications/worker-status`,
      cookieB
    );
    expect(workerMember.status).toBe(404);

    // SEC-AUD-03: concurrent restock calls serialize cleanly via advisory lock
    const [restock1, restock2] = await Promise.all([
      jsonPost(
        `/api/v1/households/${householdAId}/inventory/restock-to-shopping-list`,
        {},
        cookieA
      ),
      jsonPost(
        `/api/v1/households/${householdAId}/inventory/restock-to-shopping-list`,
        {},
        cookieA
      ),
    ]);
    expect(restock1.status).toBe(200);
    expect(restock2.status).toBe(200);
  });

  it("HS-06: malformed percent-encoded barcode returns 400 validation error instead of 500", async () => {
    const res = await jsonGet(
      `/api/v1/households/${householdAId}/inventory/barcode-lookup/%E0%A4%A`,
      cookieA
    );
    expect(res.status).toBe(400);
    expect((res.body.error as { code: string }).code).toBe("VALIDATION_ERROR");
  });

  it("HS-08: reusing an Idempotency-Key across different HTTP methods is rejected with 409", async () => {
    const { withIdempotency } = await import("../../src/lib/idempotency");
    const meA = await jsonGet("/api/auth/me", cookieA);
    const userId = (meA.body.data as { user: { id: string } }).user.id;
    const key = `cross-method-${suffix}`;
    const payload = { quantity: 1 };

    const first = await withIdempotency({
      request: new Request(
        `http://localhost:3001/api/v1/households/${householdAId}/inventory/test-cross`,
        { method: "POST", headers: { "Idempotency-Key": key } }
      ),
      householdId: householdAId,
      userId,
      payload,
      statusCode: 200,
      execute: async () => ({ ok: true }),
    });
    expect(first.statusCode).toBe(200);

    await expect(
      withIdempotency({
        request: new Request(
          `http://localhost:3001/api/v1/households/${householdAId}/inventory/test-cross`,
          { method: "PATCH", headers: { "Idempotency-Key": key } }
        ),
        householdId: householdAId,
        userId,
        payload,
        statusCode: 200,
        execute: async () => ({ ok: true }),
      })
    ).rejects.toThrow("different request payload");
  });

  it("HS-01: unverified user receives 403 when calling POST /api/v1/invitations/accept until email is verified", async () => {
    const unverifiedEmail = `unverified-${suffix}@test.local`;
    createdEmails.push(unverifiedEmail);
    const reg = await jsonPost("/api/v1/auth/register", {
      name: "Unverified User",
      email: unverifiedEmail,
      password: "Password123!",
    });
    expect(reg.status).toBe(201);
    const unverifiedCookie = reg.setCookie!;
    const unverifiedId = (reg.body.data as { user: { id: string } }).user.id;

    const inv = await jsonPost(
      `/api/v1/households/${householdAId}/invitations`,
      { invitedEmail: unverifiedEmail, role: "member" },
      cookieA
    );
    expect(inv.status).toBe(201);
    const inviteToken = (inv.body.data as { inviteToken: string }).inviteToken;

    // Must reject while email_verified_at is null
    const blocked = await jsonPost(
      "/api/v1/invitations/accept",
      { token: inviteToken },
      unverifiedCookie
    );
    expect(blocked.status).toBe(403);

    // After verifying email with single-use token, accept succeeds
    const issued = await authService.requestEmailVerification(unverifiedId, {
      ipAddress: "127.0.0.1",
      userAgent: "bun-test",
    });
    expect(issued.verifyToken).toBeTruthy();
    const verifyRes = await jsonPost(
      "/api/v1/auth/verify-email",
      { token: issued.verifyToken },
      unverifiedCookie
    );
    expect(verifyRes.status).toBe(200);

    const accepted = await jsonPost(
      "/api/v1/invitations/accept",
      { token: inviteToken },
      unverifiedCookie
    );
    expect(accepted.status).toBe(200);
  });

  it("BOLA/IDOR matrix: blocks cross-tenant ID swaps, nested foreign refs, member-existence oracle, post-removal idempotency replay, mass assignment, and enforces SA-19 1B/2B", async () => {
    const send = async (
      method: string,
      path: string,
      cookie: string,
      body?: unknown,
      extraHeaders?: Record<string, string>
    ) => {
      const res = await app.handle(
        new Request(`http://localhost:3001${path}`, {
          method,
          headers: {
            "X-Requested-With": "XMLHttpRequest",
            ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
            Cookie: cookie,
            ...extraHeaders,
          },
          ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
        })
      );
      const text = await res.text();
      let json: Record<string, unknown> = {};
      try {
        json = JSON.parse(text) as Record<string, unknown>;
      } catch {
        // CSV or empty body
      }
      return { status: res.status, body: json, text, headers: res.headers };
    };

    const tempEmails: string[] = [];
    const tempHouseholds: string[] = [];
    try {
      const makeVerifiedUser = async (tag: string) => {
        const email = `bola-${tag}-${suffix}@test.local`;
        tempEmails.push(email);
        const reg = await jsonPost("/api/v1/auth/register", {
          name: `Bola ${tag}`,
          email,
          password: "Password123!",
        });
        expect(reg.status).toBe(201);
        const id = (reg.body.data as { user: { id: string } }).user.id;
        const issued = await authService.requestEmailVerification(id, {
          ipAddress: "127.0.0.1",
          userAgent: "bun-test",
        });
        const vr = await jsonPost(
          "/api/v1/auth/verify-email",
          { token: issued.verifyToken },
          reg.setCookie!
        );
        expect(vr.status).toBe(200);
        return { id, email, cookie: reg.setCookie! };
      };

      const owner1 = await makeVerifiedUser("owner1");
      const admin1 = await makeVerifiedUser("admin1");
      const admin2 = await makeVerifiedUser("admin2");
      const member1 = await makeVerifiedUser("member1");
      const owner2 = await makeVerifiedUser("owner2");

      const hh1Res = await send("POST", "/api/v1/households", owner1.cookie, {
        name: `BOLA-HH1-${suffix}`,
        timezone: "Asia/Bangkok",
      });
      expect(hh1Res.status).toBe(201);
      const hh1 = (hh1Res.body.data as { id: string }).id;
      tempHouseholds.push(hh1);

      const hh2Res = await send("POST", "/api/v1/households", owner2.cookie, {
        name: `BOLA-HH2-${suffix}`,
        timezone: "UTC",
      });
      expect(hh2Res.status).toBe(201);
      const hh2 = (hh2Res.body.data as { id: string }).id;
      tempHouseholds.push(hh2);

      const inviteAndJoin = async (
        hhId: string,
        ownerCookie: string,
        target: { email: string; cookie: string },
        role: "admin" | "member"
      ) => {
        const inv = await send(
          "POST",
          `/api/v1/households/${hhId}/invitations`,
          ownerCookie,
          { invitedEmail: target.email, role }
        );
        expect(inv.status).toBe(201);
        const token = (inv.body.data as { inviteToken: string }).inviteToken;
        const acc = await send("POST", "/api/v1/invitations/accept", target.cookie, {
          token,
        });
        expect(acc.status).toBe(200);
      };

      await inviteAndJoin(hh1, owner1.cookie, admin1, "admin");
      await inviteAndJoin(hh1, owner1.cookie, admin2, "admin");
      await inviteAndJoin(hh1, owner1.cookie, member1, "member");

      // Seed resources in Household 2 (victim tenant)
      const cat2Res = await send("POST", `/api/v1/households/${hh2}/categories`, owner2.cookie, {
        name: `SecretCat-${suffix}`,
        color: "#ef4444",
        icon: "lock",
      });
      expect(cat2Res.status).toBe(201);
      const cat2 = (cat2Res.body.data as { id: string }).id;

      const item2Res = await send("POST", `/api/v1/households/${hh2}/inventory`, owner2.cookie, {
        name: `SecretItem-${suffix}`,
        categoryId: cat2,
        location: "Vault",
        quantity: 5,
        unit: "pcs",
      });
      expect(item2Res.status).toBe(201);
      const item2 = (item2Res.body.data as { id: string }).id;

      const shop2Res = await send(
        "POST",
        `/api/v1/households/${hh2}/shopping-list`,
        owner2.cookie,
        { name: `SecretShop-${suffix}`, inventoryItemId: item2, quantity: 2, unit: "pcs" }
      );
      expect(shop2Res.status).toBe(201);
      const shop2 = (shop2Res.body.data as { id: string }).id;

      const inv2Res = await send(
        "POST",
        `/api/v1/households/${hh2}/invitations`,
        owner2.cookie,
        { invitedEmail: `victim-${suffix}@test.local`, role: "member" }
      );
      expect(inv2Res.status).toBe(201);
      const inv2 = (inv2Res.body.data as { invitation: { id: string } }).invitation.id;

      const [notif2] = await db
        .insert(notifications)
        .values({
          householdId: hh2,
          inventoryItemId: item2,
          type: "low_stock",
          title: "Victim alert",
          message: "Victim details",
          idempotencyKey: `bola-notif-${suffix}`,
        })
        .returning({ id: notifications.id });
      expect(notif2?.id).toBeTruthy();

      // 1. Swapped object IDs under caller's own household (hh1) referencing hh2 IDs -> 404
      expect((await send("GET", `/api/v1/households/${hh1}/inventory/${item2}`, owner1.cookie)).status).toBe(404);
      expect((await send("PATCH", `/api/v1/households/${hh1}/inventory/${item2}`, owner1.cookie, { name: "Hijack" })).status).toBe(404);
      expect((await send("DELETE", `/api/v1/households/${hh1}/inventory/${item2}`, owner1.cookie)).status).toBe(404);
      expect((await send("POST", `/api/v1/households/${hh1}/inventory/${item2}/adjust`, owner1.cookie, { movementType: "increase", quantityChange: 1 })).status).toBe(404);
      expect((await send("POST", `/api/v1/households/${hh1}/inventory/${item2}/consume`, owner1.cookie, { quantity: 1 })).status).toBe(404);
      expect((await send("POST", `/api/v1/households/${hh1}/inventory/${item2}/restore`, owner1.cookie)).status).toBe(404);
      expect((await send("PATCH", `/api/v1/households/${hh1}/categories/${cat2}`, owner1.cookie, { name: "Hijack" })).status).toBe(404);
      expect((await send("DELETE", `/api/v1/households/${hh1}/categories/${cat2}`, owner1.cookie)).status).toBe(404);
      expect((await send("PATCH", `/api/v1/households/${hh1}/shopping-list/${shop2}`, owner1.cookie, { name: "Hijack" })).status).toBe(404);
      expect((await send("DELETE", `/api/v1/households/${hh1}/shopping-list/${shop2}`, owner1.cookie)).status).toBe(404);
      expect((await send("DELETE", `/api/v1/households/${hh1}/invitations/${inv2}`, owner1.cookie)).status).toBe(404);
      expect((await send("POST", `/api/v1/households/${hh1}/notifications/${notif2!.id}/read`, owner1.cookie)).status).toBe(404);

      // 2. Cross-tenant nested FK references -> 400 (not accepted) and filter queries return empty
      const crossCatCreate = await send("POST", `/api/v1/households/${hh1}/inventory`, owner1.cookie, {
        name: "CrossCatItem",
        categoryId: cat2,
        location: "Pantry",
        quantity: 1,
        unit: "pcs",
      });
      expect(crossCatCreate.status).toBe(400);

      const crossShopCreate = await send("POST", `/api/v1/households/${hh1}/shopping-list`, owner1.cookie, {
        name: "CrossShopItem",
        inventoryItemId: item2,
        quantity: 1,
        unit: "pcs",
      });
      expect(crossShopCreate.status).toBe(400);

      const movFilter = await send("GET", `/api/v1/households/${hh1}/movements?inventoryItemId=${item2}`, owner1.cookie);
      expect(movFilter.status).toBe(200);
      expect((movFilter.body.data as unknown[]).length).toBe(0);

      const movExport = await send("GET", `/api/v1/households/${hh1}/movements/export?inventoryItemId=${item2}`, owner1.cookie);
      expect(movExport.status).toBe(200);
      expect(movExport.text).not.toContain(`SecretItem-${suffix}`);

      // Direct cross-tenant reads on preferences / notifications / export / dashboard / movements -> 404
      expect((await send("GET", `/api/v1/households/${hh2}/notification-preferences`, owner1.cookie)).status).toBe(404);
      expect((await send("PATCH", `/api/v1/households/${hh2}/notification-preferences`, owner1.cookie, { lowStockEnabled: false })).status).toBe(404);
      expect((await send("GET", `/api/v1/households/${hh2}/notifications`, owner1.cookie)).status).toBe(404);
      expect((await send("GET", `/api/v1/households/${hh2}/inventory/export`, owner1.cookie)).status).toBe(404);
      expect((await send("GET", `/api/v1/households/${hh2}/dashboard`, owner1.cookie)).status).toBe(404);
      expect((await send("GET", `/api/v1/households/${hh2}/movements`, owner1.cookie)).status).toBe(404);

      // 3. SA-19 1B & 2B live API checks
      const adminDemoteAdmin = await send("PATCH", `/api/v1/households/${hh1}/members/${admin2.id}`, admin1.cookie, { role: "member" });
      expect(adminDemoteAdmin.status).toBe(403);
      const adminRemoveAdmin = await send("DELETE", `/api/v1/households/${hh1}/members/${admin2.id}`, admin1.cookie);
      expect(adminRemoveAdmin.status).toBe(403);

      const membersAsMember = await send("GET", `/api/v1/households/${hh1}/members`, member1.cookie);
      expect(membersAsMember.status).toBe(200);
      const memberRows = membersAsMember.body.data as Array<{ userId: string; email: string }>;
      expect(memberRows.find((m) => m.userId === member1.id)?.email).toBe(member1.email);
      expect(memberRows.find((m) => m.userId === owner1.id)?.email).toContain("***@");

      // 4. Member-existence oracle check on DELETE /members/:userId (both real peer and random UUID -> 403)
      const delExistingPeer = await send("DELETE", `/api/v1/households/${hh1}/members/${admin1.id}`, member1.cookie);
      const delRandomUuid = await send("DELETE", `/api/v1/households/${hh1}/members/00000000-0000-4000-8000-000000009999`, member1.cookie);
      expect(delExistingPeer.status).toBe(403);
      expect(delRandomUuid.status).toBe(403);

      // 5. Mass assignment check: extra privileged fields are stripped
      const massItem = await send("POST", `/api/v1/households/${hh1}/inventory`, owner1.cookie, {
        name: "SafeItem",
        location: "Pantry",
        quantity: 2,
        unit: "pcs",
        householdId: hh2,
      });
      expect(massItem.status).toBe(201);
      expect((massItem.body.data as { householdId: string }).householdId).toBe(hh1);
      const massItemId = (massItem.body.data as { id: string }).id;

      const massPatch = await send("PATCH", `/api/v1/households/${hh1}/inventory/${massItemId}`, owner1.cookie, {
        notes: "Updated",
        quantity: 9999,
        householdId: hh2,
      });
      expect(massPatch.status).toBe(200);
      expect((massPatch.body.data as { quantity: number; householdId: string }).quantity).toBe(2);
      expect((massPatch.body.data as { householdId: string }).householdId).toBe(hh1);

      // 6. Post-removal Idempotency-Key replay MUST return 404 (not cached 201 DTO!)
      const replayKey = `bola-replay-${suffix}`;
      const memberPayload = {
        name: "MemberCreatedItem",
        location: "Fridge",
        quantity: 1,
        unit: "pcs",
      };
      const firstCreate = await send(
        "POST",
        `/api/v1/households/${hh1}/inventory`,
        member1.cookie,
        memberPayload,
        { "Idempotency-Key": replayKey }
      );
      expect(firstCreate.status).toBe(201);

      const removedRes = await send("DELETE", `/api/v1/households/${hh1}/members/${member1.id}`, owner1.cookie);
      expect(removedRes.status).toBe(200);

      const replayAfterRemoval = await send(
        "POST",
        `/api/v1/households/${hh1}/inventory`,
        member1.cookie,
        memberPayload,
        { "Idempotency-Key": replayKey }
      );
      expect(replayAfterRemoval.status).toBe(404);
      expect(replayAfterRemoval.headers.get("x-idempotent-replay")).toBeNull();
    } finally {
      for (const hid of tempHouseholds) {
        await db.delete(households).where(eq(households.id, hid));
      }
      for (const email of tempEmails) {
        await db.delete(users).where(eq(users.email, email));
      }
    }
  });
});
