import { describe, expect, it } from "bun:test";
import {
  inventoryListQuerySchema,
  uuidSchema,
  type HouseholdRole,
} from "@homestock/shared";
import {
  assertCanManageTargetMember,
  hasPermission,
  type PermissionAction,
} from "../../src/security/authorization";
import { assertCsrfOrigin, validateOrigin } from "../../src/security/csrf";
import { redactSecrets } from "../../src/security/crypto";
import { HouseholdWsHub } from "../../src/websocket/hub";

const ALL_ACTIONS: PermissionAction[] = [
  "household:view",
  "household:update",
  "household:delete",
  "members:view",
  "members:invite",
  "members:change_role",
  "members:remove",
  "categories:manage",
  "inventory:view",
  "inventory:create",
  "inventory:update",
  "inventory:delete",
  "inventory_history:view",
  "shopping:manage",
  "notifications:view",
  "notifications:preferences",
  "audit_logs:view",
];

describe("OWASP A01 — Complete Permission Matrix", () => {
  it("owner has every permission", () => {
    for (const action of ALL_ACTIONS) {
      expect(hasPermission("owner", action)).toBe(true);
    }
  });

  it("admin has all permissions except household:delete", () => {
    for (const action of ALL_ACTIONS) {
      const expected = action !== "household:delete";
      expect(hasPermission("admin", action)).toBe(expected);
    }
  });

  it("member is explicitly denied privileged actions", () => {
    const deniedForMember: PermissionAction[] = [
      "household:update",
      "household:delete",
      "members:invite",
      "members:change_role",
      "members:remove",
      "categories:manage",
      "audit_logs:view",
    ];
    for (const action of deniedForMember) {
      expect(hasPermission("member", action)).toBe(false);
    }
  });

  it("enforces role hierarchy against privilege escalation", () => {
    const cases: Array<[HouseholdRole, HouseholdRole, HouseholdRole | undefined, boolean]> = [
      ["member", "member", "admin", false],
      ["member", "owner", "member", false],
      ["admin", "owner", "admin", false],
      ["admin", "member", "owner", false],
      ["admin", "member", "admin", true],
      ["admin", "admin", "member", true],
      ["owner", "admin", "owner", true],
      ["owner", "owner", "admin", true],
    ];
    for (const [actor, target, nextRole, allowed] of cases) {
      if (allowed) {
        expect(() => assertCanManageTargetMember(actor, target, nextRole)).not.toThrow();
      } else {
        expect(() => assertCanManageTargetMember(actor, target, nextRole)).toThrow();
      }
    }
  });
});

describe("OWASP A03 — Injection & Invalid Identifiers", () => {
  it("rejects SQL injection attempts in UUID parameters and sorting allowlist", () => {
    const sqliPayloads = [
      "' OR '1'='1",
      "1; DROP TABLE inventory_items;--",
      "00000000-0000-0000-0000-000000000000' UNION SELECT * FROM users--",
      "../../etc/passwd",
      "<script>alert(1)</script>",
    ];
    for (const payload of sqliPayloads) {
      expect(uuidSchema.safeParse(payload).success).toBe(false);
      expect(inventoryListQuerySchema.safeParse({ sortBy: payload }).success).toBe(false);
      expect(inventoryListQuerySchema.safeParse({ sortDir: payload }).success).toBe(false);
    }
  });
});

describe("OWASP A05 & CSRF — Origin validation", () => {
  it("blocks cross-origin state-changing requests", () => {
    const evilPost = new Request("http://localhost:3001/api/households", {
      method: "POST",
      headers: { Origin: "https://evil.example.com" },
    });
    expect(() => assertCsrfOrigin(evilPost)).toThrow();

    const allowedPost = new Request("http://localhost:3001/api/households", {
      method: "POST",
      headers: { Origin: "http://localhost:5173" },
    });
    expect(() => assertCsrfOrigin(allowedPost)).not.toThrow();

    const safeGet = new Request("http://localhost:3001/api/households", {
      method: "GET",
      headers: { Origin: "https://evil.example.com" },
    });
    expect(() => assertCsrfOrigin(safeGet)).not.toThrow();

    expect(validateOrigin("http://localhost:5173")).toBe(true);
    expect(validateOrigin("https://evil.example.com")).toBe(false);
  });
});

describe("OWASP A09 — Secret Redaction in Logs", () => {
  it("redacts secrets in arrays and deeply nested objects", () => {
    const redacted = redactSecrets({
      headers: {
        cookie: "homestock_session=rawtoken",
        authorization: "Bearer jwt",
        "x-api-key": "secret-key",
      },
      events: [{ passwordHash: "$argon2id$...", action: "login" }],
    }) as {
      headers: Record<string, string>;
      events: Array<Record<string, string>>;
    };
    expect(redacted.headers.cookie).toBe("[REDACTED]");
    expect(redacted.headers.authorization).toBe("[REDACTED]");
    expect(redacted.headers["x-api-key"]).toBe("[REDACTED]");
    expect(redacted.events[0]?.passwordHash).toBe("[REDACTED]");
    expect(redacted.events[0]?.action).toBe("login");
  });
});

describe("WebSocket Connection Limit & Isolation", () => {
  it("enforces per-user max connection limit", () => {
    const hub = new HouseholdWsHub();
    let accepted = 0;
    for (let i = 0; i < 15; i += 1) {
      const ok = hub.register({
        id: `c-${i}`,
        userId: "user-flood",
        subscribedHouseholds: new Set(),
        send: () => {},
        close: () => {},
      });
      if (ok) accepted += 1;
    }
    expect(accepted).toBe(10);
  });
});
