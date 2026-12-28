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
import { wsHub } from "./hub";

const wsClientMessageSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("subscribe"), householdId: uuidSchema }),
  z.object({ action: z.literal("unsubscribe"), householdId: uuidSchema }),
  z.object({ action: z.literal("ping") }),
]);

interface WsSocketData {
  clientId?: string;
  userId?: string;
  sessionId?: string;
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

export const websocketRoutes = new Elysia().ws("/ws", {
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
    if (!auth) {
      ws.close(4001, "Authentication required");
      return;
    }

    const clientId = randomUUID();
    const data = ws.data as WsSocketData;
    data.clientId = clientId;
    data.userId = auth.user.id;
    data.sessionId = auth.sessionId;

    const registered = wsHub.register({
      id: clientId,
      userId: auth.user.id,
      sessionId: auth.sessionId,
      subscribedHouseholds: new Set<string>(),
      send: (payload: string) => ws.send(payload),
      close: (code?: number, reason?: string) => ws.close(code, reason),
    });

    if (!registered) {
      ws.close(4008, "Connection limit exceeded");
      return;
    }

    ws.send(
      JSON.stringify({
        event: "connection.ready",
        eventId: randomUUID(),
        householdId: null,
        occurredAt: new Date().toISOString(),
        payload: { userId: auth.user.id },
      })
    );
  },

  async message(ws, rawMessage) {
    const data = ws.data as WsSocketData;
    if (!data.clientId || !data.userId || !data.sessionId) {
      ws.close(4001, "Authentication required");
      return;
    }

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
    if (msg.action === "ping") {
      ws.send(JSON.stringify({ event: "pong", occurredAt: new Date().toISOString() }));
      return;
    }

    if (msg.action === "unsubscribe") {
      wsHub.unsubscribe(data.clientId, msg.householdId);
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
    if (data.clientId) {
      wsHub.unregister(data.clientId);
    }
  },
});
