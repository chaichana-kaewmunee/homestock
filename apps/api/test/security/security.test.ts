import { describe, expect, it } from "bun:test";
import {
  assertCanManageTargetMember,
  hasPermission,
} from "../../src/security/authorization";
import {
  constantTimeEqual,
  generateOpaqueToken,
  redactSecrets,
  sha256Hex,
} from "../../src/security/crypto";
import { SlidingWindowRateLimiter } from "../../src/security/rate-limiter";
import { HouseholdWsHub } from "../../src/websocket/hub";
import {
  buildNotificationIdempotencyKey,
  resolveExpiringSoonMilestones,
} from "../../src/workers/notification-worker";

describe("RBAC Permission Matrix", () => {
  it("enforces owner, admin, and member permissions", () => {
    expect(hasPermission("owner", "household:delete")).toBe(true);
    expect(hasPermission("admin", "household:delete")).toBe(false);
    expect(hasPermission("member", "household:delete")).toBe(false);

    expect(hasPermission("owner", "categories:manage")).toBe(true);
    expect(hasPermission("admin", "categories:manage")).toBe(true);
    expect(hasPermission("member", "categories:manage")).toBe(false);

    expect(hasPermission("admin", "members:invite")).toBe(true);
    expect(hasPermission("member", "members:invite")).toBe(false);

    expect(hasPermission("member", "inventory:create")).toBe(true);
    expect(hasPermission("member", "shopping:manage")).toBe(true);
    expect(hasPermission("member", "audit_logs:view")).toBe(false);
  });

  it("prevents admins from modifying or promoting owners", () => {
    expect(() => assertCanManageTargetMember("admin", "owner")).toThrow();
    expect(() =>
      assertCanManageTargetMember("admin", "member", "owner")
    ).toThrow();
    expect(() => assertCanManageTargetMember("member", "member")).toThrow();
    expect(() =>
      assertCanManageTargetMember("admin", "member", "admin")
    ).not.toThrow();
    expect(() =>
      assertCanManageTargetMember("owner", "admin", "member")
    ).not.toThrow();
  });
});

describe("Cryptography & secret redaction", () => {
  it("generates unique opaque tokens and deterministic SHA-256 hashes", () => {
    const t1 = generateOpaqueToken(32);
    const t2 = generateOpaqueToken(32);
    expect(t1).not.toBe(t2);
    expect(t1.length).toBeGreaterThanOrEqual(40);
    expect(sha256Hex(t1)).toBe(sha256Hex(t1));
    expect(sha256Hex(t1)).not.toBe(sha256Hex(t2));
    expect(constantTimeEqual("abc", "abc")).toBe(true);
    expect(constantTimeEqual("abc", "abd")).toBe(false);
  });

  it("redacts sensitive keys recursively for audit & structured logs", () => {
    const clean = redactSecrets({
      email: "user@example.com",
      password: "secret",
      nested: { sessionToken: "tok", authorization: "Bearer x", ok: true },
    }) as Record<string, unknown>;
    expect(clean.email).toBe("user@example.com");
    expect(clean.password).toBe("[REDACTED]");
    const nested = clean.nested as Record<string, unknown>;
    expect(nested.sessionToken).toBe("[REDACTED]");
    expect(nested.authorization).toBe("[REDACTED]");
    expect(nested.ok).toBe(true);
  });
});

describe("Rate limiter & Notification idempotency", () => {
  it("blocks requests beyond the configured window threshold", () => {
    const limiter = new SlidingWindowRateLimiter();
    expect(limiter.check("ip:1", 2, 60).allowed).toBe(true);
    expect(limiter.check("ip:1", 2, 60).allowed).toBe(true);
    expect(limiter.check("ip:1", 2, 60).allowed).toBe(false);
    expect(limiter.check("ip:2", 2, 60).allowed).toBe(true);
  });

  it("DEF-09: caps in-memory bucket count with FIFO eviction under unexpired unique-key flood", () => {
    const limiter = new SlidingWindowRateLimiter(50);
    for (let i = 0; i < 200; i += 1) {
      expect(limiter.check(`email:user${i}@example.com`, 5, 60).allowed).toBe(true);
    }
    expect(limiter.getBucketCount()).toBeLessThanOrEqual(50);
  });

  it("DEF-04: generates deterministic milestone/expiry idempotency keys and deduplicates overlapping milestones", () => {
    const k1 = buildNotificationIdempotencyKey("h1", "i1", "expiring_soon", "milestone:3:2026-06-18");
    const k2 = buildNotificationIdempotencyKey("h1", "i1", "expiring_soon", "milestone:3:2026-06-18");
    const k3 = buildNotificationIdempotencyKey("h1", "i1", "expired", "exp:2026-06-14");
    expect(k1).toBe(k2);
    expect(k1).not.toBe(k3);

    expect(resolveExpiringSoonMilestones(14)).toEqual([0, 1, 3, 7, 14]);
    expect(resolveExpiringSoonMilestones(7)).toEqual([0, 1, 3, 7]);
    expect(resolveExpiringSoonMilestones(5)).toEqual([0, 1, 3, 5]);
    expect(resolveExpiringSoonMilestones(3)).toEqual([0, 1, 3]);
    expect(resolveExpiringSoonMilestones(0)).toEqual([0]);
  });
});

describe("WebSocket cross-household isolation", () => {
  it("broadcasts strictly to subscribers of the target household", () => {
    const hub = new HouseholdWsHub();
    const receivedA: string[] = [];
    const receivedB: string[] = [];

    hub.register({
      id: "c1",
      userId: "u1",
      subscribedHouseholds: new Set(),
      send: (d) => receivedA.push(d),
      close: () => {},
    });
    hub.register({
      id: "c2",
      userId: "u2",
      subscribedHouseholds: new Set(),
      send: (d) => receivedB.push(d),
      close: () => {},
    });

    hub.subscribe("c1", "household-a");
    hub.subscribe("c2", "household-b");

    const count = hub.publishToHousehold("household-a", "inventory.item.updated", {
      itemId: "item-1",
    });

    expect(count).toBe(1);
    expect(receivedA.length).toBe(1);
    expect(receivedB.length).toBe(0);

    hub.disconnectUser("u1");
    expect(hub.getSubscriberCount("household-a")).toBe(0);
  });
});
