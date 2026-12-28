import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { eq } from "drizzle-orm";
import { createApp } from "../../src/app";
import { checkDatabaseHealth, db } from "../../src/db/client";
import { households, users } from "../../src/db/schema/index";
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

    // Invite User B as member of Household A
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
});
