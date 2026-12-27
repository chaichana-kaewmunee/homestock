import { and, eq, gt, isNull } from "drizzle-orm";
import type { UserDTO } from "@homestock/shared";
import { config } from "../config/env";
import { db } from "../db/client";
import { sessions, users } from "../db/schema/index";
import { AppError } from "../lib/errors";
import { sha256Hex } from "../security/crypto";

export interface AuthenticatedContext {
  user: UserDTO;
  sessionId: string;
}

export function getClientIp(request: Request): string {
  if (config.trustProxy) {
    const forwarded = request.headers.get("x-forwarded-for");
    if (forwarded) {
      const hops = forwarded
        .split(",")
        .map((h) => h.trim())
        .filter((h) => h.length > 0);
      // Rightmost hop is appended by the trusted reverse proxy
      const last = hops[hops.length - 1];
      if (last) return last;
    }
  }
  return "direct";
}

export function getRequestMeta(request: Request): {
  ipAddress: string | null;
  userAgent: string | null;
} {
  const ipAddress = config.trustProxy ? getClientIp(request) : null;
  const userAgent = request.headers.get("user-agent")?.slice(0, 512) ?? null;
  return { ipAddress, userAgent };
}

export function parseSessionCookie(cookieHeader: string | null): string | null {
  if (!cookieHeader) return null;
  const pairs = cookieHeader.split(";");
  for (const pair of pairs) {
    const idx = pair.indexOf("=");
    if (idx === -1) continue;
    const key = pair.slice(0, idx).trim();
    if (key === config.cookieName) {
      const value = pair.slice(idx + 1).trim();
      return value ? decodeURIComponent(value) : null;
    }
  }
  return null;
}

export function buildSessionSetCookie(rawToken: string): string {
  const parts = [
    `${config.cookieName}=${encodeURIComponent(rawToken)}`,
    "Path=/",
    "HttpOnly",
    `Max-Age=${config.sessionMaxAgeSeconds}`,
    `Expires=${new Date(Date.now() + config.sessionMaxAgeSeconds * 1000).toUTCString()}`,
    `SameSite=${config.cookieSameSite.charAt(0).toUpperCase()}${config.cookieSameSite.slice(1)}`,
  ];
  if (config.cookieSecure) {
    parts.push("Secure");
  }
  return parts.join("; ");
}

export function buildClearSessionCookie(): string {
  const parts = [
    `${config.cookieName}=`,
    "Path=/",
    "HttpOnly",
    "Max-Age=0",
    "Expires=Thu, 01 Jan 1970 00:00:00 GMT",
    `SameSite=${config.cookieSameSite.charAt(0).toUpperCase()}${config.cookieSameSite.slice(1)}`,
  ];
  if (config.cookieSecure) {
    parts.push("Secure");
  }
  return parts.join("; ");
}

export async function resolveSessionFromRequest(
  request: Request
): Promise<AuthenticatedContext | null> {
  const rawToken = parseSessionCookie(request.headers.get("cookie"));
  if (!rawToken) return null;

  const tokenHash = sha256Hex(rawToken);
  const now = new Date();

  const [row] = await db
    .select({
      sessionId: sessions.id,
      userId: users.id,
      name: users.name,
      email: users.email,
      isActive: users.isActive,
      createdAt: users.createdAt,
    })
    .from(sessions)
    .innerJoin(users, eq(sessions.userId, users.id))
    .where(
      and(
        eq(sessions.tokenHash, tokenHash),
        isNull(sessions.revokedAt),
        gt(sessions.expiresAt, now)
      )
    )
    .limit(1);

  if (!row || !row.isActive) return null;

  return {
    sessionId: row.sessionId,
    user: {
      id: row.userId,
      name: row.name,
      email: row.email,
      isActive: row.isActive,
      createdAt: row.createdAt.toISOString(),
    },
  };
}

export async function requireAuth(request: Request): Promise<AuthenticatedContext> {
  const ctx = await resolveSessionFromRequest(request);
  if (!ctx) {
    throw AppError.unauthorized();
  }
  return ctx;
}
