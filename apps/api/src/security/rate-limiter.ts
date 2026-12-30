import { RedisClient } from "bun";
import { sanitizeErrorMessage } from "../lib/errors";
import { logger } from "../lib/logger";
import { reportError } from "../lib/observability";

export interface RateLimitResult {
  allowed: boolean;
  remaining: number;
  resetAtMs: number;
}

interface Bucket {
  count: number;
  resetAtMs: number;
}

// Atomic sliding-window increment + TTL initialization in Redis (prevents multi-replica races)
const REDIS_RATE_LIMIT_LUA = `
local current = redis.call("INCR", KEYS[1])
if current == 1 then
  redis.call("PEXPIRE", KEYS[1], ARGV[1])
end
local pttl = redis.call("PTTL", KEYS[1])
if pttl < 0 then
  redis.call("PEXPIRE", KEYS[1], ARGV[1])
  pttl = tonumber(ARGV[1])
end
return {current, pttl}
`;

export class SlidingWindowRateLimiter {
  private readonly buckets = new Map<string, Bucket>();
  private lastPruneAtMs = 0;

  constructor(private readonly maxBuckets = 10_000) {}

  check(key: string, maxRequests: number, windowSeconds: number): RateLimitResult {
    const now = Date.now();
    const windowMs = windowSeconds * 1000;
    const existing = this.buckets.get(key);

    if (!existing || existing.resetAtMs <= now) {
      if (existing) {
        this.buckets.delete(key);
      } else if (this.buckets.size >= this.maxBuckets) {
        if (now - this.lastPruneAtMs >= 1000) {
          this.lastPruneAtMs = now;
          this.prune(now);
        }
        if (this.buckets.size >= this.maxBuckets) {
          const oldestKey = this.buckets.keys().next().value;
          if (oldestKey !== undefined) {
            this.buckets.delete(oldestKey);
          }
        }
      }
      const resetAtMs = now + windowMs;
      this.buckets.set(key, { count: 1, resetAtMs });
      return { allowed: true, remaining: maxRequests - 1, resetAtMs };
    }

    if (existing.count >= maxRequests) {
      return { allowed: false, remaining: 0, resetAtMs: existing.resetAtMs };
    }

    existing.count += 1;
    return {
      allowed: true,
      remaining: Math.max(0, maxRequests - existing.count),
      resetAtMs: existing.resetAtMs,
    };
  }

  reset(): void {
    this.buckets.clear();
    this.lastPruneAtMs = 0;
  }

  getBucketCount(): number {
    return this.buckets.size;
  }

  private prune(now: number): void {
    for (const [k, v] of this.buckets.entries()) {
      if (v.resetAtMs <= now) {
        this.buckets.delete(k);
      }
    }
  }
}

export class DistributedRateLimiter {
  private readonly fallback = new SlidingWindowRateLimiter();
  private client: RedisClient | null = null;
  private warnedFallback = false;

  constructor(private readonly keyPrefix = "homestock:rl:") {}

  async connect(redisUrl: string): Promise<void> {
    await this.close();
    const client = new RedisClient(redisUrl);
    try {
      await client.connect();
      this.client = client;
      this.warnedFallback = false;
    } catch (err: unknown) {
      try {
        client.close();
      } catch {
        // Ignore close error on failed connection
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

  async isHealthy(): Promise<boolean> {
    if (!this.client) return false;
    try {
      const pong = await this.client.send("PING", []);
      return String(pong).toUpperCase() === "PONG";
    } catch {
      return false;
    }
  }

  async check(
    key: string,
    maxRequests: number,
    windowSeconds: number
  ): Promise<RateLimitResult> {
    if (!this.client) {
      return this.fallback.check(key, maxRequests, windowSeconds);
    }

    const windowMs = Math.max(1000, windowSeconds * 1000);
    const fullKey = `${this.keyPrefix}${key}`;

    try {
      const raw = await this.client.send("EVAL", [
        REDIS_RATE_LIMIT_LUA,
        "1",
        fullKey,
        String(windowMs),
      ]);
      if (this.warnedFallback) {
        this.warnedFallback = false;
        logger.info("Redis rate limiter recovered");
      }
      const pair = Array.isArray(raw) ? raw : [];
      const current = Number(pair[0] ?? 1);
      const pttl = Math.max(0, Number(pair[1] ?? windowMs));
      const allowed = current <= maxRequests;
      return {
        allowed,
        remaining: Math.max(0, maxRequests - current),
        resetAtMs: Date.now() + pttl,
      };
    } catch (err: unknown) {
      if (!this.warnedFallback) {
        this.warnedFallback = true;
        const message = sanitizeErrorMessage(err);
        logger.warn("Redis rate limiter unavailable; falling back to in-memory", {
          error: message,
        });
        void reportError({
          source: "api",
          message: `Redis rate limiter fallback active: ${message}`,
          context: { keyPrefix: this.keyPrefix },
        });
      }
      return this.fallback.check(key, maxRequests, windowSeconds);
    }
  }

  resetLocal(): void {
    this.fallback.reset();
  }
}

export const rateLimiter = new SlidingWindowRateLimiter();
export const distributedRateLimiter = new DistributedRateLimiter();
