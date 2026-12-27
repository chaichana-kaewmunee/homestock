export interface RateLimitResult {
  allowed: boolean;
  remaining: number;
  resetAtMs: number;
}

interface Bucket {
  count: number;
  resetAtMs: number;
}

export class SlidingWindowRateLimiter {
  private readonly buckets = new Map<string, Bucket>();

  check(key: string, maxRequests: number, windowSeconds: number): RateLimitResult {
    const now = Date.now();
    const windowMs = windowSeconds * 1000;
    const existing = this.buckets.get(key);

    if (!existing || existing.resetAtMs <= now) {
      const resetAtMs = now + windowMs;
      this.buckets.set(key, { count: 1, resetAtMs });
      if (this.buckets.size > 10_000) {
        this.prune(now);
      }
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
  }

  private prune(now: number): void {
    for (const [k, v] of this.buckets.entries()) {
      if (v.resetAtMs <= now) {
        this.buckets.delete(k);
      }
    }
  }
}

export const rateLimiter = new SlidingWindowRateLimiter();
