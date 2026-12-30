import { RedisClient } from "bun";
import { sanitizeErrorMessage } from "../lib/errors";
import { logger } from "../lib/logger";
import { generateOpaqueToken, sha256Hex } from "../security/crypto";

export interface WsAuthTicketPayload {
  userId: string;
  sessionId: string;
}

const DEFAULT_TICKET_TTL_SECONDS = 30;
const MAX_LOCAL_TICKETS = 5_000;
const REDIS_TICKET_PREFIX = "homestock:ws:ticket:";

/**
 * Short-lived, single-use opaque WebSocket authentication tickets (SA-05).
 * Enables secure cross-origin WebSocket auth (e.g., Vercel frontend -> Railway WS)
 * without widening session cookie domain or placing long-lived tokens in URLs.
 */
export class WsTicketStore {
  private readonly local = new Map<
    string,
    WsAuthTicketPayload & { expiresAtMs: number }
  >();
  private client: RedisClient | null = null;

  async connect(redisUrl: string): Promise<void> {
    await this.close();
    const client = new RedisClient(redisUrl);
    try {
      await client.connect();
      this.client = client;
    } catch (err: unknown) {
      try {
        client.close();
      } catch {
        // Ignore cleanup failure
      }
      throw err;
    }
  }

  async close(): Promise<void> {
    if (this.client) {
      this.client.close();
      this.client = null;
    }
  }

  async issue(
    payload: WsAuthTicketPayload,
    ttlSeconds = DEFAULT_TICKET_TTL_SECONDS
  ): Promise<{ ticket: string; expiresInSeconds: number }> {
    const ticket = generateOpaqueToken(32);
    const keyHash = sha256Hex(ticket);

    if (this.client) {
      try {
        await this.client.send("SET", [
          `${REDIS_TICKET_PREFIX}${keyHash}`,
          JSON.stringify(payload),
          "EX",
          String(ttlSeconds),
        ]);
        return { ticket, expiresInSeconds: ttlSeconds };
      } catch (err: unknown) {
        logger.warn("Redis WS ticket write failed; falling back to in-memory", {
          error: sanitizeErrorMessage(err),
        });
      }
    }

    const now = Date.now();
    if (this.local.size >= MAX_LOCAL_TICKETS) {
      for (const [k, v] of this.local.entries()) {
        if (v.expiresAtMs <= now) this.local.delete(k);
      }
      if (this.local.size >= MAX_LOCAL_TICKETS) {
        const oldest = this.local.keys().next().value;
        if (oldest !== undefined) this.local.delete(oldest);
      }
    }
    this.local.set(keyHash, {
      userId: payload.userId,
      sessionId: payload.sessionId,
      expiresAtMs: now + ttlSeconds * 1000,
    });
    return { ticket, expiresInSeconds: ttlSeconds };
  }

  async consume(rawTicket: string): Promise<WsAuthTicketPayload | null> {
    const trimmed = rawTicket.trim();
    if (!trimmed || trimmed.length > 256) return null;
    const keyHash = sha256Hex(trimmed);

    if (this.client) {
      try {
        const raw = await this.client.send("GETDEL", [
          `${REDIS_TICKET_PREFIX}${keyHash}`,
        ]);
        if (typeof raw === "string" && raw.length > 0) {
          const parsed = JSON.parse(raw) as WsAuthTicketPayload;
          if (parsed?.userId && parsed?.sessionId) {
            return { userId: parsed.userId, sessionId: parsed.sessionId };
          }
        }
        return null;
      } catch (err: unknown) {
        logger.warn("Redis WS ticket consume failed; checking in-memory", {
          error: sanitizeErrorMessage(err),
        });
      }
    }

    const entry = this.local.get(keyHash);
    if (!entry) return null;
    this.local.delete(keyHash);
    if (entry.expiresAtMs <= Date.now()) return null;
    return { userId: entry.userId, sessionId: entry.sessionId };
  }

  resetLocal(): void {
    this.local.clear();
  }
}

export const wsTicketStore = new WsTicketStore();
