import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { eq } from "drizzle-orm";
import { createApp } from "../../src/app";
import { checkDatabaseHealth, db } from "../../src/db/client";
import { households, users } from "../../src/db/schema/index";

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
});
