import { isIP } from "node:net";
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

export interface IpResolvableServer {
  requestIP(request: Request): { address: string } | null;
}

export interface ProxyTrustConfig {
  trustProxy: boolean;
  trustProxyHops: number;
}

export function normalizeIpToken(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 64) return null;

  let candidate = trimmed;
  // Bracketed IPv6 with optional port: [2001:db8::1]:54321
  if (candidate.startsWith("[")) {
    const closeIdx = candidate.indexOf("]");
    if (closeIdx === -1) return null;
    candidate = candidate.slice(1, closeIdx);
  } else if (isIP(candidate) === 0) {
    // IPv4 with port: 203.0.113.10:54321
    const lastColon = candidate.lastIndexOf(":");
    if (lastColon > 0 && candidate.indexOf(":") === lastColon) {
      candidate = candidate.slice(0, lastColon);
    }
  }

  if (candidate.toLowerCase().startsWith("::ffff:")) {
    const mappedV4 = candidate.slice(7);
    if (isIP(mappedV4) === 4) {
      return mappedV4;
    }
  }

  return isIP(candidate) !== 0 ? candidate : null;
}

export function resolveClientIp(
  request: Request,
  server?: IpResolvableServer | null,
  trustConfig: ProxyTrustConfig = config
): string | null {
  const rawSocketIp = server?.requestIP(request)?.address ?? null;
  const socketIp = rawSocketIp ? normalizeIpToken(rawSocketIp) : null;

  if (!trustConfig.trustProxy) {
    return socketIp;
  }

  const forwarded = request.headers.get("x-forwarded-for");
  if (forwarded) {
    const hops = forwarded
      .split(",")
      .map((h) => h.trim())
      .filter((h) => h.length > 0);

    if (hops.length >= trustConfig.trustProxyHops) {
      const targetHop = hops[hops.length - trustConfig.trustProxyHops];
      const validated = targetHop ? normalizeIpToken(targetHop) : null;
      if (validated) {
        return validated;
      }
    }
  }

  return socketIp;
}

export function getClientIp(
  request: Request,
  server?: IpResolvableServer | null,
  trustConfig: ProxyTrustConfig = config
): string {
  return resolveClientIp(request, server, trustConfig) ?? "in-memory-test";
}

export function getRequestMeta(
  request: Request,
  server?: IpResolvableServer | null
): {
  ipAddress: string | null;
  userAgent: string | null;
} {
  const ipAddress = resolveClientIp(request, server);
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
      if (!value) return null;
      try {
        return decodeURIComponent(value);
      } catch {
        return null;
      }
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
      emailVerifiedAt: users.emailVerifiedAt,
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

  if (!row?.isActive) return null;

  return {
    sessionId: row.sessionId,
    user: {
      id: row.userId,
      name: row.name,
      email: row.email,
      isActive: row.isActive,
      emailVerifiedAt: row.emailVerifiedAt
        ? row.emailVerifiedAt.toISOString()
        : null,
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
