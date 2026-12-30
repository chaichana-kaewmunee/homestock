import { randomUUID } from "node:crypto";
import { RedisClient } from "bun";
import type { WsEventEnvelope, WsEventType } from "@homestock/shared";
import { MAX_WS_CONNECTIONS_PER_USER } from "@homestock/shared";
import { sanitizeErrorMessage } from "../lib/errors";
import { logger } from "../lib/logger";

export interface WsClientHandle {
  id: string;
  userId: string;
  sessionId?: string;
  send: (data: string) => void;
  close: (code?: number, reason?: string) => void;
  subscribedHouseholds: Set<string>;
}

const WS_EVENTS_CHANNEL = "homestock:ws:events";
const WS_CONTROL_CHANNEL = "homestock:ws:control";

interface RedisEventMessage {
  originId: string;
  householdId: string;
  targetUserId?: string;
  serialized: string;
}

type RedisControlMessage =
  | {
      originId: string;
      action: "unsubscribe_user";
      userId: string;
      householdId: string;
      finalEventSerialized?: string;
    }
  | {
      originId: string;
      action: "disconnect_session";
      sessionId: string;
    }
  | {
      originId: string;
      action: "disconnect_user";
      userId: string;
    }
  | {
      originId: string;
      action: "evict_household";
      householdId: string;
    };

export class HouseholdWsHub {
  private readonly instanceId = randomUUID();
  private readonly clientsById = new Map<string, WsClientHandle>();
  private readonly clientsByUser = new Map<string, Set<string>>();
  private readonly clientsByHousehold = new Map<string, Set<string>>();
  private redisPub: RedisClient | null = null;
  private redisSub: RedisClient | null = null;

  async attachRedis(redisUrl: string): Promise<void> {
    await this.detachRedis();
    const pub = new RedisClient(redisUrl);
    const sub = new RedisClient(redisUrl);

    try {
      await pub.connect();
      await sub.connect();

      await sub.subscribe(WS_EVENTS_CHANNEL, (message) => {
        try {
          const parsed = JSON.parse(message) as RedisEventMessage;
          if (!parsed || parsed.originId === this.instanceId) return;
          this.deliverLocal(parsed.householdId, parsed.serialized, parsed.targetUserId);
        } catch (err: unknown) {
          logger.warn("Failed to process Redis WS event message", {
            error: sanitizeErrorMessage(err),
          });
        }
      });

      await sub.subscribe(WS_CONTROL_CHANNEL, (message) => {
        try {
          const parsed = JSON.parse(message) as RedisControlMessage;
          if (!parsed || parsed.originId === this.instanceId) return;
          if (parsed.action === "unsubscribe_user") {
            if (parsed.finalEventSerialized) {
              this.deliverLocal(
                parsed.householdId,
                parsed.finalEventSerialized,
                parsed.userId
              );
            }
            this.unsubscribeUserFromHouseholdLocal(parsed.userId, parsed.householdId);
          } else if (parsed.action === "disconnect_session") {
            this.disconnectSessionLocal(parsed.sessionId);
          } else if (parsed.action === "disconnect_user") {
            this.disconnectUserLocal(parsed.userId);
          } else if (parsed.action === "evict_household") {
            this.evictHouseholdLocal(parsed.householdId);
          }
        } catch (err: unknown) {
          logger.warn("Failed to process Redis WS control message", {
            error: sanitizeErrorMessage(err),
          });
        }
      });

      this.redisPub = pub;
      this.redisSub = sub;
    } catch (err: unknown) {
      try {
        sub.close();
      } catch {
        // Ignore cleanup failure
      }
      try {
        pub.close();
      } catch {
        // Ignore cleanup failure
      }
      throw err;
    }
  }

  async detachRedis(): Promise<void> {
    if (this.redisSub) {
      await this.redisSub.unsubscribe(WS_EVENTS_CHANNEL).catch(() => {});
      await this.redisSub.unsubscribe(WS_CONTROL_CHANNEL).catch(() => {});
      this.redisSub.close();
      this.redisSub = null;
    }
    if (this.redisPub) {
      this.redisPub.close();
      this.redisPub = null;
    }
  }

  register(client: WsClientHandle): boolean {
    const existing = this.clientsByUser.get(client.userId) ?? new Set<string>();
    if (existing.size >= MAX_WS_CONNECTIONS_PER_USER) {
      return false;
    }
    existing.add(client.id);
    this.clientsByUser.set(client.userId, existing);
    this.clientsById.set(client.id, client);
    return true;
  }

  unregister(clientId: string): void {
    const client = this.clientsById.get(clientId);
    if (!client) return;

    for (const householdId of client.subscribedHouseholds) {
      const set = this.clientsByHousehold.get(householdId);
      if (set) {
        set.delete(clientId);
        if (set.size === 0) {
          this.clientsByHousehold.delete(householdId);
        }
      }
    }

    const userSet = this.clientsByUser.get(client.userId);
    if (userSet) {
      userSet.delete(clientId);
      if (userSet.size === 0) {
        this.clientsByUser.delete(client.userId);
      }
    }

    this.clientsById.delete(clientId);
  }

  subscribe(clientId: string, householdId: string): void {
    const client = this.clientsById.get(clientId);
    if (!client) return;
    client.subscribedHouseholds.add(householdId);
    const set = this.clientsByHousehold.get(householdId) ?? new Set<string>();
    set.add(clientId);
    this.clientsByHousehold.set(householdId, set);
  }

  unsubscribe(clientId: string, householdId: string): boolean {
    let removed = false;
    const client = this.clientsById.get(clientId);
    if (client) {
      removed = client.subscribedHouseholds.delete(householdId);
    }
    const set = this.clientsByHousehold.get(householdId);
    if (set) {
      if (set.delete(clientId)) removed = true;
      if (set.size === 0) {
        this.clientsByHousehold.delete(householdId);
      }
    }
    return removed;
  }

  isSubscribed(clientId: string, householdId: string): boolean {
    return this.clientsById.get(clientId)?.subscribedHouseholds.has(householdId) ?? false;
  }

  getClientSubscriptionCount(clientId: string): number {
    return this.clientsById.get(clientId)?.subscribedHouseholds.size ?? 0;
  }

  private unsubscribeUserFromHouseholdLocal(
    userId: string,
    householdId: string
  ): number {
    const userSet = this.clientsByUser.get(userId);
    if (!userSet) return 0;
    let removed = 0;
    for (const clientId of Array.from(userSet)) {
      const client = this.clientsById.get(clientId);
      if (client?.subscribedHouseholds.has(householdId)) {
        this.unsubscribe(clientId, householdId);
        removed += 1;
      }
    }
    return removed;
  }

  unsubscribeUserFromHousehold<TPayload extends Record<string, unknown>>(
    userId: string,
    householdId: string,
    finalEvent?: { event: WsEventType; payload: TPayload }
  ): number {
    let finalEventSerialized: string | undefined;
    if (finalEvent) {
      const envelope: WsEventEnvelope<TPayload> = {
        event: finalEvent.event,
        eventId: randomUUID(),
        householdId,
        occurredAt: new Date().toISOString(),
        payload: finalEvent.payload,
      };
      finalEventSerialized = JSON.stringify(envelope);
      // Deliver final notification BEFORE unsubscribing locally to preserve ordering (DR-04)
      this.deliverLocal(householdId, finalEventSerialized, userId);
    }

    const removed = this.unsubscribeUserFromHouseholdLocal(userId, householdId);
    this.publishControl({
      originId: this.instanceId,
      action: "unsubscribe_user",
      userId,
      householdId,
      ...(finalEventSerialized ? { finalEventSerialized } : {}),
    });
    return removed;
  }

  private disconnectSessionLocal(sessionId: string): number {
    let closed = 0;
    for (const client of Array.from(this.clientsById.values())) {
      if (client.sessionId === sessionId) {
        client.close(4001, "Session revoked");
        this.unregister(client.id);
        closed += 1;
      }
    }
    return closed;
  }

  disconnectSession(sessionId: string): number {
    const closed = this.disconnectSessionLocal(sessionId);
    this.publishControl({
      originId: this.instanceId,
      action: "disconnect_session",
      sessionId,
    });
    return closed;
  }

  private disconnectUserLocal(userId: string): void {
    const userSet = this.clientsByUser.get(userId);
    if (!userSet) return;
    for (const clientId of Array.from(userSet)) {
      const client = this.clientsById.get(clientId);
      if (client) {
        client.close(4001, "Session revoked");
        this.unregister(clientId);
      }
    }
  }

  disconnectUser(userId: string): void {
    this.disconnectUserLocal(userId);
    this.publishControl({
      originId: this.instanceId,
      action: "disconnect_user",
      userId,
    });
  }

  private deliverLocal(
    householdId: string,
    serialized: string,
    targetUserId?: string
  ): number {
    const subscribers = this.clientsByHousehold.get(householdId);
    if (!subscribers || subscribers.size === 0) return 0;

    let sent = 0;
    for (const clientId of Array.from(subscribers)) {
      const client = this.clientsById.get(clientId);
      if (!client) {
        subscribers.delete(clientId);
        continue;
      }
      if (targetUserId && client.userId !== targetUserId) {
        continue;
      }
      try {
        client.send(serialized);
        sent += 1;
      } catch {
        this.unregister(clientId);
      }
    }
    return sent;
  }

  private publishControl(msg: RedisControlMessage): void {
    if (!this.redisPub) return;
    void this.redisPub
      .publish(WS_CONTROL_CHANNEL, JSON.stringify(msg))
      .catch((err: unknown) => {
        logger.warn("Failed to publish Redis WS control message", {
          error: sanitizeErrorMessage(err),
        });
      });
  }

  publishToHousehold<TPayload extends Record<string, unknown>>(
    householdId: string,
    event: WsEventType,
    payload: TPayload
  ): number {
    const envelope: WsEventEnvelope<TPayload> = {
      event,
      eventId: randomUUID(),
      householdId,
      occurredAt: new Date().toISOString(),
      payload,
    };

    const serialized = JSON.stringify(envelope);
    const localSent = this.deliverLocal(householdId, serialized);

    if (this.redisPub) {
      const message: RedisEventMessage = {
        originId: this.instanceId,
        householdId,
        serialized,
      };
      void this.redisPub
        .publish(WS_EVENTS_CHANNEL, JSON.stringify(message))
        .catch((err: unknown) => {
          logger.warn("Failed to publish Redis WS event", {
            error: sanitizeErrorMessage(err),
          });
        });
    }

    return localSent;
  }

  publishToUserInHousehold<TPayload extends Record<string, unknown>>(
    userId: string,
    householdId: string,
    event: WsEventType,
    payload: TPayload
  ): number {
    const envelope: WsEventEnvelope<TPayload> = {
      event,
      eventId: randomUUID(),
      householdId,
      occurredAt: new Date().toISOString(),
      payload,
    };

    const serialized = JSON.stringify(envelope);
    const localSent = this.deliverLocal(householdId, serialized, userId);

    if (this.redisPub) {
      const message: RedisEventMessage = {
        originId: this.instanceId,
        householdId,
        targetUserId: userId,
        serialized,
      };
      void this.redisPub
        .publish(WS_EVENTS_CHANNEL, JSON.stringify(message))
        .catch((err: unknown) => {
          logger.warn("Failed to publish targeted Redis WS event", {
            error: sanitizeErrorMessage(err),
          });
        });
    }

    return localSent;
  }

  private evictHouseholdLocal(householdId: string): number {
    const subscribers = this.clientsByHousehold.get(householdId);
    if (!subscribers) return 0;
    const ids = Array.from(subscribers);
    for (const clientId of ids) {
      this.unsubscribe(clientId, householdId);
    }
    return ids.length;
  }

  evictHousehold(householdId: string): number {
    const removed = this.evictHouseholdLocal(householdId);
    this.publishControl({
      originId: this.instanceId,
      action: "evict_household",
      householdId,
    });
    return removed;
  }

  getSubscriberCount(householdId: string): number {
    return this.clientsByHousehold.get(householdId)?.size ?? 0;
  }
}

export const wsHub = new HouseholdWsHub();
