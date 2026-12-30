import { randomUUID } from "node:crypto";
import { and, eq, gt, isNull } from "drizzle-orm";
import { Elysia } from "elysia";
import { z } from "zod";
import { MAX_WS_MESSAGE_BYTES, uuidSchema } from "@homestock/shared";
import { db } from "../db/client";
import { sessions, users } from "../db/schema/index";
import { resolveSessionFromRequest } from "../middleware/auth";
import { authorizationService } from "../security/authorization";
import { assertWebSocketOrigin } from "../security/csrf";
import { SlidingWindowRateLimiter } from "../security/rate-limiter";
import { wsHub } from "./hub";
import { wsTicketStore } from "./tickets";

const MAX_SUBSCRIPTIONS_PER_SOCKET = 25;
const WS_MESSAGES_PER_10S = 30;
const WS_AUTH_TIMEOUT_MS = 5_000;
const wsMessageLimiter = new SlidingWindowRateLimiter(10_000);

const wsClientMessageSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("auth"), ticket: z.string().trim().min(16).max(256) }),
  z.object({ action: z.literal("subscribe"), householdId: uuidSchema }),
  z.object({ action: z.literal("unsubscribe"), householdId: uuidSchema }),
  z.object({ action: z.literal("ping") }),
]);

interface WsSocketData {
  clientId?: string;
  userId?: string;
  sessionId?: string;
  subscribedCount?: number;
  authTimer?: ReturnType<typeof setTimeout>;
}

async function isSessionStillActive(
  sessionId: string,
  userId: string
): Promise<boolean> {
  const now = new Date();
  const [row] = await db
    .select({ id: sessions.id })
    .from(sessions)
    .innerJoin(users, eq(sessions.userId, users.id))
    .where(
      and(
        eq(sessions.id, sessionId),
        eq(sessions.userId, userId),
        eq(users.isActive, true),
        isNull(sessions.revokedAt),
        gt(sessions.expiresAt, now)
      )
    )
    .limit(1);
  return Boolean(row);
}

function registerAuthenticatedSocket(
  ws: { send: (data: string) => void; close: (code?: number, reason?: string) => void },
  data: WsSocketData,
  userId: string,
  sessionId: string
): boolean {
  if (data.authTimer) {
    clearTimeout(data.authTimer);
    data.authTimer = undefined;
  }
  const clientId = randomUUID();
  data.clientId = clientId;
  data.userId = userId;
  data.sessionId = sessionId;
  data.subscribedCount = 0;

  const registered = wsHub.register({
    id: clientId,
    userId,
    sessionId,
    subscribedHouseholds: new Set<string>(),
    send: (payload: string) => ws.send(payload),
    close: (code?: number, reason?: string) => ws.close(code, reason),
  });

  if (!registered) {
    ws.close(4008, "Connection limit exceeded");
    return false;
  }

  ws.send(
    JSON.stringify({
      event: "connection.ready",
      eventId: randomUUID(),
      householdId: null,
      occurredAt: new Date().toISOString(),
      payload: { userId },
    })
  );
  return true;
}

export const websocketRoutes = new Elysia().ws("/ws", {
  // SA-10: Enforce pre-parse frame size limit at Bun/Elysia transport layer
  maxPayloadLength: MAX_WS_MESSAGE_BYTES,

  async open(ws) {
    const rawRequest = ws.data.request;
    if (!assertWebSocketOrigin(rawRequest)) {
      ws.close(4003, "Origin not allowed");
      return;
    }

    let auth: Awaited<ReturnType<typeof resolveSessionFromRequest>> = null;
    try {
      auth = await resolveSessionFromRequest(rawRequest);
    } catch {
      auth = null;
    }
    const data = ws.data as WsSocketData;

    if (auth) {
      registerAuthenticatedSocket(ws, data, auth.user.id, auth.sessionId);
      return;
    }

    // SA-05: Allow cross-origin clients to authenticate via single-use ticket as first message
    data.authTimer = setTimeout(() => {
      if (!data.clientId) {
        ws.close(4001, "Authentication required");
      }
    }, WS_AUTH_TIMEOUT_MS);
  },

  async message(ws, rawMessage) {
    const data = ws.data as WsSocketData;

    const serialized =
      typeof rawMessage === "string" ? rawMessage : JSON.stringify(rawMessage);
    if (Buffer.byteLength(serialized, "utf8") > MAX_WS_MESSAGE_BYTES) {
      ws.send(
        JSON.stringify({
          event: "subscription.error",
          eventId: randomUUID(),
          householdId: null,
          occurredAt: new Date().toISOString(),
          payload: { message: "Message exceeds maximum allowed size" },
        })
      );
      return;
    }

    let parsedJson: unknown;
    try {
      parsedJson =
        typeof rawMessage === "string" ? JSON.parse(rawMessage) : rawMessage;
    } catch {
      return;
    }

    const parsed = wsClientMessageSchema.safeParse(parsedJson);
    if (!parsed.success) {
      ws.send(
        JSON.stringify({
          event: "subscription.error",
          eventId: randomUUID(),
          householdId: null,
          occurredAt: new Date().toISOString(),
          payload: { message: "Invalid message format" },
        })
      );
      return;
    }

    const msg = parsed.data;

    // Handle first-message ticket auth for cross-origin WS connections (SA-05)
    if (!data.clientId || !data.userId || !data.sessionId) {
      if (msg.action !== "auth") {
        ws.close(4001, "Authentication required");
        return;
      }
      const ticketPayload = await wsTicketStore.consume(msg.ticket);
      if (!ticketPayload) {
        ws.close(4001, "Invalid or expired WebSocket ticket");
        return;
      }
      const active = await isSessionStillActive(
        ticketPayload.sessionId,
        ticketPayload.userId
      );
      if (!active) {
        ws.close(4001, "Session revoked or account disabled");
        return;
      }
      registerAuthenticatedSocket(
        ws,
        data,
        ticketPayload.userId,
        ticketPayload.sessionId
      );
      return;
    }

    if (msg.action === "auth") {
      return;
    }

    // SA-10: Per-socket message rate limiting prevents subscribe/ping DB amplification
    const msgLimit = wsMessageLimiter.check(
      `ws:msg:${data.clientId}`,
      WS_MESSAGES_PER_10S,
      10
    );
    if (!msgLimit.allowed) {
      ws.send(
        JSON.stringify({
          event: "subscription.error",
          eventId: randomUUID(),
          householdId: null,
          occurredAt: new Date().toISOString(),
          payload: { message: "Message rate limit exceeded" },
        })
      );
      return;
    }

    if (msg.action === "ping") {
      ws.send(JSON.stringify({ event: "pong", occurredAt: new Date().toISOString() }));
      return;
    }

    if (msg.action === "unsubscribe") {
      wsHub.unsubscribe(data.clientId, msg.householdId);
      data.subscribedCount = Math.max(0, (data.subscribedCount ?? 1) - 1);
      return;
    }

    if ((data.subscribedCount ?? 0) >= MAX_SUBSCRIPTIONS_PER_SOCKET) {
      ws.send(
        JSON.stringify({
          event: "subscription.error",
          eventId: randomUUID(),
          householdId: msg.householdId,
          occurredAt: new Date().toISOString(),
          payload: { message: "Subscription limit exceeded" },
        })
      );
      return;
    }

    // Re-verify session and active user status before granting subscriptions
    const sessionActive = await isSessionStillActive(data.sessionId, data.userId);
    if (!sessionActive) {
      wsHub.unregister(data.clientId);
      ws.close(4001, "Session revoked or account disabled");
      return;
    }

    // Server-side membership verification before subscribing to a household channel
    const membership = await authorizationService.getMembership(
      msg.householdId,
      data.userId
    );
    if (!membership) {
      ws.send(
        JSON.stringify({
          event: "subscription.error",
          eventId: randomUUID(),
          householdId: msg.householdId,
          occurredAt: new Date().toISOString(),
          payload: { message: "Not authorized to subscribe to this household" },
        })
      );
      return;
    }

    wsHub.subscribe(data.clientId, msg.householdId);
    data.subscribedCount = (data.subscribedCount ?? 0) + 1;
    ws.send(
      JSON.stringify({
        event: "subscription.confirmed",
        eventId: randomUUID(),
        householdId: msg.householdId,
        occurredAt: new Date().toISOString(),
        payload: { role: membership.role },
      })
    );
  },

  close(ws) {
    const data = ws.data as WsSocketData;
    if (data.authTimer) {
      clearTimeout(data.authTimer);
      data.authTimer = undefined;
    }
    if (data.clientId) {
      wsHub.unregister(data.clientId);
    }
  },
});
