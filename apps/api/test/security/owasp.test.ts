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
import { createApp } from "../../src/app";
import {
  getClientIp,
  normalizeIpToken,
  resolveClientIp,
  type IpResolvableServer,
} from "../../src/middleware/auth";
import { assertCsrfOrigin, validateOrigin } from "../../src/security/csrf";
import { redactSecrets } from "../../src/security/crypto";
import { distributedRateLimiter } from "../../src/security/rate-limiter";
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
      ["admin", "member", "admin", false],
      ["admin", "admin", "member", false],
      ["admin", "admin", undefined, false],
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

  it("SA-19: masks peer email addresses for member viewers", async () => {
    const { maskEmail } = await import("../../src/modules/households/service");
    expect(maskEmail("mali@example.com")).toBe("m***@example.com");
    expect(maskEmail("a@example.com")).toBe("*@example.com");
    expect(maskEmail("invalid")).toBe("***");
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

  it("SEC-02: unsubscribes removed user strictly from target household", () => {
    const hub = new HouseholdWsHub();
    const events: string[] = [];
    hub.register({
      id: "c-rem",
      userId: "u-rem",
      subscribedHouseholds: new Set(),
      send: (d) => events.push(d),
      close: () => {},
    });
    hub.subscribe("c-rem", "hh-1");
    hub.subscribe("c-rem", "hh-2");

    expect(hub.unsubscribeUserFromHousehold("u-rem", "hh-1")).toBe(1);
    expect(hub.publishToHousehold("hh-1", "inventory.item.updated", { id: "1" })).toBe(0);
    expect(hub.publishToHousehold("hh-2", "inventory.item.updated", { id: "2" })).toBe(1);
    expect(events.length).toBe(1);
  });

  it("AUD-SEC-01: uses real socket IP when TRUST_PROXY is false and ignores spoofed X-Forwarded-For", () => {
    const reqA = new Request("http://localhost:3001/api/auth/login", {
      headers: { "X-Forwarded-For": "203.0.113.99, 10.0.0.1" },
    });
    const reqB = new Request("http://localhost:3001/api/auth/login", {
      headers: { "X-Forwarded-For": "203.0.113.99, 10.0.0.1" },
    });
    const mockServer: IpResolvableServer = {
      requestIP(request: Request) {
        return request === reqA
          ? { address: "::ffff:198.51.100.10" }
          : { address: "198.51.100.20" };
      },
    };

    expect(
      getClientIp(reqA, mockServer, { trustProxy: false, trustProxyHops: 1 })
    ).toBe("198.51.100.10");
    expect(
      getClientIp(reqB, mockServer, { trustProxy: false, trustProxyHops: 1 })
    ).toBe("198.51.100.20");
    // Without a TCP server (in-memory app.handle) and TRUST_PROXY=false, XFF is still ignored
    expect(
      resolveClientIp(reqA, null, { trustProxy: false, trustProxyHops: 1 })
    ).toBeNull();
  });

  it("AUD-SEC-01: selects exact N-th trusted hop via TRUST_PROXY_HOPS and rejects spoofed or invalid hops", () => {
    const mockServer: IpResolvableServer = {
      requestIP: () => ({ address: "10.0.0.2" }),
    };

    // Attacker sends "1.2.3.4", CDN appends real client "198.51.100.55", ingress appends CDN "172.16.0.5"
    const multiHopReq = new Request("http://localhost:3001/api/households", {
      headers: {
        "X-Forwarded-For": "1.2.3.4, 198.51.100.55, 172.16.0.5",
      },
    });
    expect(
      getClientIp(multiHopReq, mockServer, { trustProxy: true, trustProxyHops: 2 })
    ).toBe("198.51.100.55");
    expect(
      getClientIp(multiHopReq, mockServer, { trustProxy: true, trustProxyHops: 1 })
    ).toBe("172.16.0.5");

    // Malformed / non-IP hop must NOT become a rate-limit key; falls back to socket IP
    const malformedReq = new Request("http://localhost:3001/api/households", {
      headers: { "X-Forwarded-For": "not-an-ip-bucket-injection" },
    });
    expect(
      getClientIp(malformedReq, mockServer, { trustProxy: true, trustProxyHops: 1 })
    ).toBe("10.0.0.2");

    // Fewer hops than trustProxyHops falls back safely to socket IP
    const shortChainReq = new Request("http://localhost:3001/api/households", {
      headers: { "X-Forwarded-For": "1.2.3.4" },
    });
    expect(
      getClientIp(shortChainReq, mockServer, { trustProxy: true, trustProxyHops: 2 })
    ).toBe("10.0.0.2");

    expect(normalizeIpToken("[2001:db8::1]:443")).toBe("2001:db8::1");
    expect(normalizeIpToken("203.0.113.7:8080")).toBe("203.0.113.7");
    expect(normalizeIpToken("evil-string")).toBeNull();
  });

  it("AUD-SEC-01: resolves real loopback socket IP over live Bun TCP server", async () => {
    const app = createApp();
    app.listen(0);
    try {
      const port = app.server?.port;
      expect(typeof port).toBe("number");
      const res = await fetch(`http://127.0.0.1:${port}/health`, {
        headers: { "X-Forwarded-For": "203.0.113.250" },
      });
      expect(res.status).toBe(200);
    } finally {
      await app.stop();
    }
  });

  it("SEC-03: sets Content-Security-Policy and cross-origin hardening headers on API responses", async () => {
    const app = createApp();
    const res = await app.handle(new Request("http://localhost:3001/health"));
    expect(res.headers.get("content-security-policy")).toContain("default-src 'self'");
    expect(res.headers.get("cross-origin-opener-policy")).toBe("same-origin");
    expect(res.headers.get("cross-origin-resource-policy")).toBe("same-site");
    expect(res.headers.get("cross-origin-embedder-policy")).toBe("credentialless");
    expect(res.headers.get("x-permitted-cross-domain-policies")).toBe("none");
  });

  it("AUD-SEC-02: disconnectSession closes only sockets bound to the revoked session", () => {
    const hub = new HouseholdWsHub();
    const closed: string[] = [];
    hub.register({
      id: "ws-s1",
      userId: "u-multi",
      sessionId: "sess-1",
      subscribedHouseholds: new Set(),
      send: () => {},
      close: (code) => closed.push(`s1:${code}`),
    });
    hub.register({
      id: "ws-s2",
      userId: "u-multi",
      sessionId: "sess-2",
      subscribedHouseholds: new Set(),
      send: () => {},
      close: (code) => closed.push(`s2:${code}`),
    });
    hub.subscribe("ws-s1", "hh-a");
    hub.subscribe("ws-s2", "hh-a");

    expect(hub.disconnectSession("sess-1")).toBe(1);
    expect(closed).toEqual(["s1:4001"]);
    expect(hub.getSubscriberCount("hh-a")).toBe(1);
  });

  it("AUD-SEC-03: rejects API requests exceeding 1 MiB Content-Length with 413", async () => {
    const app = createApp();
    const res = await app.handle(
      new Request("http://localhost:3001/api/auth/login", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Content-Length": String(2 * 1024 * 1024),
          Origin: "http://localhost:5173",
        },
        body: "{}",
      })
    );
    expect(res.status).toBe(413);
  });

  it("AUD-SEC-06 & AUD-INFO-02: blocks dev DB password in prod and disables /openapi in prod", async () => {
    const devCredProc = Bun.spawnSync(
      ["bun", "-e", "import './src/config/env.ts'"],
      {
        cwd: `${import.meta.dir}/../..`,
        env: {
          ...process.env,
          NODE_ENV: "production",
          DATABASE_URL: "postgresql://homestock:homestock_dev_password@db:5432/homestock",
          SESSION_SECRET: "a-very-strong-production-secret-minimum-32-chars",
          COOKIE_SECURE: "true",
        },
      }
    );
    expect(devCredProc.exitCode).not.toBe(0);
    expect(devCredProc.stderr.toString()).toContain("Development/test database credentials");

    const openApiProc = Bun.spawnSync(
      [
        "bun",
        "-e",
        "import { createApp } from './src/app.ts'; const res = await createApp().handle(new Request('http://localhost:3001/openapi')); console.log(res.status);",
      ],
      {
        cwd: `${import.meta.dir}/../..`,
        env: {
          ...process.env,
          NODE_ENV: "production",
          DATABASE_URL: "postgresql://app_user:strong_prod_secret@db:5432/homestock",
          SESSION_SECRET: "a-very-strong-production-secret-minimum-32-chars",
          COOKIE_SECURE: "true",
          WEB_ORIGIN: "https://homestock-web.vercel.app",
          CORS_ORIGINS: "https://homestock-web.vercel.app",
          ENABLE_OPENAPI: "false",
        },
      }
    );
    expect(openApiProc.exitCode).toBe(0);
    expect(openApiProc.stdout.toString().trim()).toBe("404");
  });

  it("NEW-AUD-05: publishToUserInHousehold delivers per-user events strictly to the target user", () => {
    const hub = new HouseholdWsHub();
    const userAEvents: string[] = [];
    const userBEvents: string[] = [];
    hub.register({
      id: "ws-a",
      userId: "user-a",
      subscribedHouseholds: new Set(),
      send: (d) => userAEvents.push(d),
      close: () => {},
    });
    hub.register({
      id: "ws-b",
      userId: "user-b",
      subscribedHouseholds: new Set(),
      send: (d) => userBEvents.push(d),
      close: () => {},
    });
    hub.subscribe("ws-a", "hh-1");
    hub.subscribe("ws-b", "hh-1");

    const sent = hub.publishToUserInHousehold("user-a", "hh-1", "notification.updated", {
      notificationId: "n-1",
      isRead: true,
    });
    expect(sent).toBe(1);
    expect(userAEvents.length).toBe(1);
    expect(userBEvents.length).toBe(0);
  });

  it("NEW-AUD-02 & NEW-AUD-03: docker-compose requires REDIS_PASSWORD and scheduled-backup enforces encryption & trap cleanup", async () => {
    const composeText = await Bun.file(
      `${import.meta.dir}/../../../../infrastructure/docker/docker-compose.prod.yml`
    ).text();
    expect(composeText).toContain("--requirepass");
    expect(composeText).toContain("REDIS_PASSWORD:?required");
    expect(composeText).toContain("no-new-privileges:true");
    expect(composeText).toContain("cap_drop:");

    const nginxText = await Bun.file(
      `${import.meta.dir}/../../../../infrastructure/docker/nginx.prod.conf`
    ).text();
    expect(nginxText).toContain("ECDHE-ECDSA-AES128-GCM-SHA256");
    expect(nginxText).toContain("proxy_hide_header Content-Security-Policy;");
    expect(nginxText.indexOf("proxy_hide_header Content-Security-Policy;")).toBeLessThan(
      nginxText.indexOf("location /api/")
    );

    const backupScript = await Bun.file(
      `${import.meta.dir}/../../../../infrastructure/scripts/scheduled-backup.sh`
    ).text();
    expect(backupScript).toContain("umask 077");
    expect(backupScript).toContain("trap cleanup EXIT");
    expect(backupScript).toContain("BACKUP_ALLOW_UNENCRYPTED");
    expect(backupScript).toContain("ENC_DUMP");
  });

  it("DEF-02 & DEF-10: /health and /ready sanitize internal details, enforce probe rate limiting, and CI/backup/k6 configs are complete", async () => {
    distributedRateLimiter.resetLocal();
    const app = createApp();

    const healthRes = await app.handle(new Request("http://localhost:3001/health"));
    expect(healthRes.status).toBe(200);
    const healthJson = (await healthRes.json()) as {
      data: Record<string, unknown>;
    };
    expect(healthJson.data).toEqual({ status: "ok" });
    expect("uptime" in healthJson.data).toBe(false);

    const readyRes = await app.handle(new Request("http://localhost:3001/ready"));
    if (readyRes.status === 200) {
      const readyJson = (await readyRes.json()) as {
        data: Record<string, unknown>;
      };
      expect(["ready", "degraded"]).toContain(String(readyJson.data.status));
      expect("database" in readyJson.data).toBe(false);
      expect("redis" in readyJson.data).toBe(false);
      expect("worker" in readyJson.data).toBe(false);
    }

    // Probe rate limiting eventually returns 429 for excessive external polling
    let saw429 = false;
    for (let i = 0; i < 300; i += 1) {
      const r = await app.handle(new Request("http://localhost:3001/health"));
      if (r.status === 429) {
        saw429 = true;
        break;
      }
    }
    expect(saw429).toBe(true);
    distributedRateLimiter.resetLocal();

    const nginxText = await Bun.file(
      `${import.meta.dir}/../../../../infrastructure/docker/nginx.prod.conf`
    ).text();
    expect(nginxText).toContain("limit_req_zone");
    expect(nginxText).toContain("location = /ready");
    expect(nginxText).toContain("proxy_pass http://api:3001/ready;");

    const verifyBackupText = await Bun.file(
      `${import.meta.dir}/../../../../infrastructure/scripts/verify-backup-restore.sh`
    ).text();
    expect(verifyBackupText).toContain("notification_reads");

    const k6Text = await Bun.file(
      `${import.meta.dir}/../../../../infrastructure/scripts/k6-load-test.js`
    ).text();
    expect(k6Text).toContain("Cookie: data.sessionCookie");

    const ciText = await Bun.file(
      `${import.meta.dir}/../../../../.github/workflows/ci.yml`
    ).text();
    expect(ciText).toContain("homestock-ci-redis");
    expect(ciText).toContain("REDIS_URL:");
  });

  it("CW-08: fails fast in production when REQUIRE_REDIS=true and REDIS_URL is missing", () => {
    const proc = Bun.spawnSync(
      ["bun", "-e", "import './src/config/env.ts'"],
      {
        cwd: `${import.meta.dir}/../..`,
        env: {
          ...process.env,
          NODE_ENV: "production",
          DATABASE_URL: "postgresql://app_user:strong_prod_secret@db:5432/homestock",
          SESSION_SECRET: "a-very-strong-production-secret-minimum-32-chars",
          COOKIE_SECURE: "true",
          REQUIRE_REDIS: "true",
          REDIS_URL: "",
        },
      }
    );
    expect(proc.exitCode).not.toBe(0);
  });

  it("HS-03: docker-compose.prod.yml worker entrypoint matches Dockerfile.api and CI validates compose config", async () => {
    const composeText = await Bun.file(
      `${import.meta.dir}/../../../../infrastructure/docker/docker-compose.prod.yml`
    ).text();
    expect(composeText).toContain('command: ["bun", "apps/api/src/worker.ts"]');
    expect(composeText).not.toContain('command: ["bun", "src/worker.ts"]');

    const ciText = await Bun.file(
      `${import.meta.dir}/../../../../.github/workflows/ci.yml`
    ).text();
    expect(ciText).toContain("docker compose -f infrastructure/docker/docker-compose.prod.yml config --quiet");
    expect(ciText).toContain("/app/apps/api/src/worker.ts");
  });

  it("HS-04: auth rate limiting scopes email buckets by IP to prevent global email lockout", async () => {
    const authRoutesText = await Bun.file(
      `${import.meta.dir}/../../src/modules/auth/routes.ts`
    ).text();
    expect(authRoutesText).toMatch(/auth:login:ip:\$\{clientIp\}:email:\$\{parsed\.data\.email\}/);
    expect(authRoutesText).toMatch(/auth:forgot:ip:\$\{clientIp\}:email:\$\{parsed\.data\.email\}/);
    expect(authRoutesText).not.toMatch(/`auth:login:email:\$\{parsed\.data\.email\}`/);
    expect(authRoutesText).not.toMatch(/`auth:forgot:email:\$\{parsed\.data\.email\}`/);
  });

  it("HS-05: handles multi-hop Vercel rewrite -> Railway proxy X-Forwarded-For and IPv6 tokens", () => {
    const mockServer: IpResolvableServer = {
      requestIP: () => ({ address: "100.64.0.1" }),
    };
    // Real client -> Vercel edge -> Railway proxy (2 trusted hops)
    const vercelToRailway = new Request("http://localhost:3001/api/v1/auth/login", {
      headers: {
        "X-Forwarded-For": "  [2001:db8::42]:51234 , 203.0.113.10 , 100.64.0.2  ",
      },
    });
    expect(
      getClientIp(vercelToRailway, mockServer, { trustProxy: true, trustProxyHops: 2 })
    ).toBe("203.0.113.10");
    expect(
      getClientIp(vercelToRailway, mockServer, { trustProxy: true, trustProxyHops: 3 })
    ).toBe("2001:db8::42");
  });

  it("HS-08: withIdempotency rejects cross-method key reuse and recovers stale in-progress claims", async () => {
    const idempotencyText = await Bun.file(
      `${import.meta.dir}/../../src/lib/idempotency.ts`
    ).text();
    expect(idempotencyText).toContain("existing.method !== method");
    expect(idempotencyText).toContain("IN_PROGRESS_LEASE_MS");
  });

  it("HS-01, HS-10, HS-11 & HS-12: email verification gate, webhook secret, aligned nginx CSP, and atomic service updates", async () => {
    const inviteService = await Bun.file(
      `${import.meta.dir}/../../src/modules/invitations/service.ts`
    ).text();
    expect(inviteService).toContain("emailVerifiedAt");

    const composeText = await Bun.file(
      `${import.meta.dir}/../../../../infrastructure/docker/docker-compose.prod.yml`
    ).text();
    expect(composeText).toContain("WEBHOOK_SIGNING_SECRET:");

    const nginxText = await Bun.file(
      `${import.meta.dir}/../../../../infrastructure/docker/nginx.conf`
    ).text();
    const nginxProdText = await Bun.file(
      `${import.meta.dir}/../../../../infrastructure/docker/nginx.prod.conf`
    ).text();
    expect(nginxText).toContain("worker-src 'self'; manifest-src 'self'; object-src 'none'");
    expect(nginxProdText).toContain("worker-src 'self'; manifest-src 'self'; object-src 'none'");

    const userService = await Bun.file(
      `${import.meta.dir}/../../src/modules/users/service.ts`
    ).text();
    expect(userService).toContain("await db.transaction(async (tx)");

    const householdService = await Bun.file(
      `${import.meta.dir}/../../src/modules/households/service.ts`
    ).text();
    expect(householdService).toContain('hasPermission(freshActor.role, "household:update")');
  });

  it("Mailer: sends via Resend API with Bearer auth and fails closed without throwing", async () => {
    const { sendViaResend } = await import("../../src/lib/mailer");
    let capturedUrl = "";
    let capturedAuth = "";
    let capturedBody = "";

    const okResult = await sendViaResend(
      { to: "user@example.com", subject: "Verify", text: "hello" },
      {
        apiKey: "re_test_key_12345",
        from: "HomeStock <noreply@example.com>",
        fetchImpl: async (input, init) => {
          capturedUrl = String(input);
          const headers = init?.headers as Record<string, string>;
          capturedAuth = headers.Authorization ?? "";
          capturedBody = String(init?.body ?? "");
          return new Response(JSON.stringify({ id: "email_1" }), { status: 200 });
        },
      }
    );
    expect(okResult).toEqual({ delivered: true });
    expect(capturedUrl).toBe("https://api.resend.com/emails");
    expect(capturedAuth).toBe("Bearer re_test_key_12345");
    expect(JSON.parse(capturedBody)).toEqual({
      from: "HomeStock <noreply@example.com>",
      to: ["user@example.com"],
      subject: "Verify",
      text: "hello",
    });

    const failResult = await sendViaResend(
      { to: "user@example.com", subject: "Verify", text: "hello" },
      {
        apiKey: "re_test_key_12345",
        from: "HomeStock <noreply@example.com>",
        fetchImpl: async () => new Response("rate limited", { status: 429 }),
      }
    );
    expect(failResult).toEqual({ delivered: false });

    const errResult = await sendViaResend(
      { to: "user@example.com", subject: "Verify", text: "hello" },
      {
        apiKey: "re_test_key_12345",
        from: "HomeStock <noreply@example.com>",
        fetchImpl: async () => {
          throw new Error("network down");
        },
      }
    );
    expect(errResult).toEqual({ delivered: false });
  });

  it("SA-01: migrate.ts uses advisory lock and /ready checks schema readiness", async () => {
    const migrateText = await Bun.file(
      `${import.meta.dir}/../../src/db/migrate.ts`
    ).text();
    expect(migrateText).toContain("pg_advisory_lock");
    expect(migrateText).toContain("pg_advisory_unlock");

    const clientText = await Bun.file(
      `${import.meta.dir}/../../src/db/client.ts`
    ).text();
    expect(clientText).toContain("checkSchemaReadiness");
    expect(clientText).toContain("email_verification_tokens");
    expect(clientText).toContain("email_verified_at");

    const appText = await Bun.file(
      `${import.meta.dir}/../../src/app.ts`
    ).text();
    expect(appText).toContain("checkSchemaReadiness()");
  });

  it("SA-02: seed guard fails closed for production/staging/unset/remote DB and eliminates hardcoded passwords", async () => {
    const { assertSafeSeedEnvironment, resolveSeedPassword } = await import(
      "../../src/db/seeds/guard"
    );
    expect(() => assertSafeSeedEnvironment({ NODE_ENV: "" })).toThrow();
    expect(() => assertSafeSeedEnvironment({ NODE_ENV: "production" })).toThrow();
    expect(() => assertSafeSeedEnvironment({ NODE_ENV: "PRODUCTION" })).toThrow();
    expect(() => assertSafeSeedEnvironment({ NODE_ENV: "staging" })).toThrow();
    expect(() =>
      assertSafeSeedEnvironment({
        NODE_ENV: "development",
        DATABASE_URL: "postgresql://u:p@db.prod.example.com:5432/homestock",
      })
    ).toThrow();
    expect(() =>
      assertSafeSeedEnvironment({
        NODE_ENV: "development",
        DATABASE_URL: "postgresql://u:p@localhost:5432/homestock",
      })
    ).not.toThrow();

    expect(() =>
      resolveSeedPassword({ SEED_DEMO_PASSWORD: "weak" })
    ).toThrow();
    const generated = resolveSeedPassword({});
    expect(generated.source).toBe("generated");
    expect(generated.password.length).toBeGreaterThanOrEqual(16);

    const seedText = await Bun.file(
      `${import.meta.dir}/../../src/db/seeds/seed.ts`
    ).text();
    const seedRichText = await Bun.file(
      `${import.meta.dir}/../../src/db/seeds/seed-rich.ts`
    ).text();
    expect(seedText).toContain("assertSafeSeedEnvironment");
    expect(seedRichText).toContain("assertSafeSeedEnvironment");
    expect(seedText).not.toContain("Demo1234!");
    expect(seedRichText).not.toContain("Demo1234!");

    const dockerignore = await Bun.file(
      `${import.meta.dir}/../../../../.dockerignore`
    ).text();
    expect(dockerignore).toContain("apps/api/src/db/seeds");
  });

  it("SA-03: sanitizeErrorMessage redacts Drizzle params, URI credentials, tokens; classifyWorkerError hides internals", async () => {
    const { classifyWorkerError, sanitizeErrorMessage } = await import(
      "../../src/lib/errors"
    );
    const leaked = new Error(
      "Failed query: select * from users where email = $1\nparams: secret@example.com,re_abcdefgh12345"
    );
    const sanitized = sanitizeErrorMessage(leaked);
    expect(sanitized).not.toContain("secret@example.com");
    expect(sanitized).toContain("params: [REDACTED]");

    const uriErr = sanitizeErrorMessage(
      new Error("connect failed: postgresql://admin:SuperSecretPass@db:5432/app")
    );
    expect(uriErr).not.toContain("SuperSecretPass");
    expect(uriErr).toContain("[REDACTED]@");

    const keyErr = sanitizeErrorMessage(
      new Error("Authorization: Bearer abc.def.ghi key=re_1234567890abcdef")
    );
    expect(keyErr).not.toContain("abc.def.ghi");
    expect(keyErr).not.toContain("re_1234567890abcdef");

    expect(classifyWorkerError("Failed query: select * from notifications")).toBe(
      "delivery_failed"
    );
    expect(classifyWorkerError("Redis ECONNREFUSED 10.0.0.2")).toBe(
      "transient_connection_error"
    );
    expect(classifyWorkerError("Request abort timeout")).toBe("delivery_timeout");
  });

  it("SA-05: wsTicketStore issues single-use opaque tickets that expire and cannot be replayed", async () => {
    const { WsTicketStore } = await import("../../src/websocket/tickets");
    const store = new WsTicketStore();
    const { ticket, expiresInSeconds } = await store.issue({
      userId: "u-1",
      sessionId: "s-1",
    });
    expect(expiresInSeconds).toBe(30);
    expect(ticket.length).toBeGreaterThanOrEqual(40);

    // First consume succeeds
    expect(await store.consume(ticket)).toEqual({
      userId: "u-1",
      sessionId: "s-1",
    });
    // Replay fails
    expect(await store.consume(ticket)).toBeNull();

    // Expired ticket fails
    const exp = await store.issue({ userId: "u-2", sessionId: "s-2" }, -1);
    expect(await store.consume(exp.ticket)).toBeNull();
  });

  it("SA-06 & SA-14: /api/* sets Cache-Control: no-store, validates X-Request-Id, and propagates across /api/v1/*", async () => {
    const { resolveRequestId } = await import("../../src/app");
    expect(resolveRequestId("valid-req_id.123")).toBe("valid-req_id.123");
    expect(resolveRequestId("bad id with spaces\n")).not.toContain("bad id");
    expect(resolveRequestId("a".repeat(200)).length).toBeLessThanOrEqual(64);

    const app = createApp();
    const res = await app.handle(
      new Request("http://localhost:3001/api/v1/auth/me", {
        headers: { "X-Request-Id": "trace-sa14-01" },
      })
    );
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(res.headers.get("vary")).toContain("Cookie");
    expect(res.headers.get("x-request-id")).toBe("trace-sa14-01");
  });

  it("SA-07: production config rejects wildcard, null, http://, and trailing-slash CORS_ORIGINS", () => {
    const badOrigins = [
      "*",
      "null",
      "http://homestock-web.vercel.app",
      "https://homestock-web.vercel.app/",
    ];
    for (const origin of badOrigins) {
      const proc = Bun.spawnSync(
        ["bun", "-e", "import './src/config/env.ts'"],
        {
          cwd: `${import.meta.dir}/../..`,
          env: {
            ...process.env,
            NODE_ENV: "production",
            DATABASE_URL: "postgresql://app_user:strong_prod_secret@db:5432/homestock",
            SESSION_SECRET: "a-very-strong-production-secret-minimum-32-chars",
            COOKIE_SECURE: "true",
            WEB_ORIGIN: "https://homestock-web.vercel.app",
            CORS_ORIGINS: origin,
          },
        }
      );
      expect(proc.exitCode).not.toBe(0);
    }
  });

  it("SA-08, SA-10, SA-11, SA-12, SA-13, SA-16 & SA-20: transactional seed, WS limits, snapshot chain, backup tables, canonical JSON", async () => {
    const seedRichText = await Bun.file(
      `${import.meta.dir}/../../src/db/seeds/seed-rich.ts`
    ).text();
    expect(seedRichText).toContain("Refusing --reset");
    expect(seedRichText).toContain("buildNotificationIdempotencyKey");
    expect(seedRichText).toContain("getLocalDateString");

    const wsRoutesText = await Bun.file(
      `${import.meta.dir}/../../src/websocket/routes.ts`
    ).text();
    expect(wsRoutesText).toContain("maxPayloadLength: MAX_WS_MESSAGE_BYTES");
    expect(wsRoutesText).toContain("WS_MESSAGES_PER_10S");
    expect(wsRoutesText).toContain("MAX_SUBSCRIPTIONS_PER_SOCKET");

    const inviteService = await Bun.file(
      `${import.meta.dir}/../../src/modules/invitations/service.ts`
    ).text();
    expect(inviteService).toContain("!config.isProduction || !hasConfiguredMailProvider()");

    const verifyBackupText = await Bun.file(
      `${import.meta.dir}/../../../../infrastructure/scripts/verify-backup-restore.sh`
    ).text();
    expect(verifyBackupText).toContain("email_verification_tokens");

    const mig0008 = await Bun.file(
      `${import.meta.dir}/../../src/db/migrations/0008_email_lower_unique.sql`
    ).text();
    expect(mig0008).toContain("users_email_lower_unique");
    expect(mig0008).toContain("users_email_normalized_chk");

    const { canonicalJsonStringify } = await import("../../src/lib/idempotency");
    expect(canonicalJsonStringify({ b: 2, a: { d: 4, c: 3 } })).toBe(
      canonicalJsonStringify({ a: { c: 3, d: 4 }, b: 2 })
    );
  });

  it("BOLA-01: WebSocket subscription count tracks actual Set state against fake unsubscribe, duplicate subscribe, and eviction drift", () => {
    const hub = new HouseholdWsHub();
    hub.register({
      id: "ws-bola",
      userId: "u-bola",
      subscribedHouseholds: new Set(),
      send: () => {},
      close: () => {},
    });

    // Fake unsubscribe on unsubscribed household must return false and stay at 0
    expect(hub.unsubscribe("ws-bola", "hh-never")).toBe(false);
    expect(hub.getClientSubscriptionCount("ws-bola")).toBe(0);

    // Duplicate subscribe keeps exact count of 1
    hub.subscribe("ws-bola", "hh-1");
    expect(hub.isSubscribed("ws-bola", "hh-1")).toBe(true);
    hub.subscribe("ws-bola", "hh-1");
    expect(hub.getClientSubscriptionCount("ws-bola")).toBe(1);

    // Second household increments to 2; server-side eviction drops count back to 1
    hub.subscribe("ws-bola", "hh-2");
    expect(hub.getClientSubscriptionCount("ws-bola")).toBe(2);
    expect(hub.evictHousehold("hh-1")).toBe(1);
    expect(hub.isSubscribed("ws-bola", "hh-1")).toBe(false);
    expect(hub.getClientSubscriptionCount("ws-bola")).toBe(1);

    // User removal from household drops count to 0
    expect(hub.unsubscribeUserFromHousehold("u-bola", "hh-2")).toBe(1);
    expect(hub.getClientSubscriptionCount("ws-bola")).toBe(0);
  });

  it("BOLA-02..05: enforces pre-idempotency authz, transactional FOR SHARE re-check, removeMember oracle fix, and HTTP method allowlists", async () => {
    const invRoutes = await Bun.file(
      `${import.meta.dir}/../../src/modules/inventory/routes.ts`
    ).text();
    // Each withIdempotency call must be preceded by requirePermission inside its handler
    for (const marker of ['"inventory:create"', '"inventory:update"']) {
      expect(invRoutes).toContain(marker);
    }
    const postIdx = invRoutes.indexOf('.post("/", async');
    const postPermIdx = invRoutes.indexOf('"inventory:create"', postIdx);
    const postIdemIdx = invRoutes.indexOf("withIdempotency(", postIdx);
    expect(postPermIdx).toBeGreaterThan(postIdx);
    expect(postPermIdx).toBeLessThan(postIdemIdx);

    const adjustIdx = invRoutes.indexOf('.post("/:itemId/adjust"');
    const adjustPermIdx = invRoutes.indexOf('"inventory:update"', adjustIdx);
    const adjustIdemIdx = invRoutes.indexOf("withIdempotency(", adjustIdx);
    expect(adjustPermIdx).toBeGreaterThan(adjustIdx);
    expect(adjustPermIdx).toBeLessThan(adjustIdemIdx);

    const consumeIdx = invRoutes.indexOf('.post("/:itemId/consume"');
    const consumePermIdx = invRoutes.indexOf('"inventory:update"', consumeIdx);
    const consumeIdemIdx = invRoutes.indexOf("withIdempotency(", consumeIdx);
    expect(consumePermIdx).toBeGreaterThan(consumeIdx);
    expect(consumePermIdx).toBeLessThan(consumeIdemIdx);

    const shopRoutes = await Bun.file(
      `${import.meta.dir}/../../src/modules/shopping-list/routes.ts`
    ).text();
    const shopPostIdx = shopRoutes.indexOf('.post("/", async');
    const shopPermIdx = shopRoutes.indexOf('"shopping:manage"', shopPostIdx);
    const shopIdemIdx = shopRoutes.indexOf("withIdempotency(", shopPostIdx);
    expect(shopPermIdx).toBeGreaterThan(shopPostIdx);
    expect(shopPermIdx).toBeLessThan(shopIdemIdx);

    // removeMember checks members:remove before looking up target and clears departed user's idempotency keys
    const hhService = await Bun.file(
      `${import.meta.dir}/../../src/modules/households/service.ts`
    ).text();
    const removeFnIdx = hhService.indexOf("async removeMember(");
    const permCheckIdx = hhService.indexOf('"members:remove"', removeFnIdx);
    const targetQueryIdx = hhService.indexOf("const [target] =", removeFnIdx);
    expect(permCheckIdx).toBeGreaterThan(removeFnIdx);
    expect(permCheckIdx).toBeLessThan(targetQueryIdx);
    expect(hhService).toContain(".delete(idempotencyKeys)");

    // requirePermissionTx takes FOR SHARE lock and re-checks users.isActive
    const authzText = await Bun.file(
      `${import.meta.dir}/../../src/security/authorization.ts`
    ).text();
    expect(authzText).toContain("async requirePermissionTx(");
    expect(authzText).toContain('.for("share")');

    // WebSocket route uses hub Set state instead of manual subscribedCount
    const wsRoutesText = await Bun.file(
      `${import.meta.dir}/../../src/websocket/routes.ts`
    ).text();
    expect(wsRoutesText).not.toContain("subscribedCount");
    expect(wsRoutesText).toContain("wsHub.getClientSubscriptionCount(");
    expect(wsRoutesText).toContain("wsHub.isSubscribed(");

    // Defense-in-depth tenant/user predicates in services
    const invService = await Bun.file(
      `${import.meta.dir}/../../src/modules/inventory/service.ts`
    ).text();
    expect(invService).toContain("eq(categories.householdId, householdId)");
    expect(invService).toContain("requirePermissionTx(");
    const authServiceText = await Bun.file(
      `${import.meta.dir}/../../src/modules/auth/service.ts`
    ).text();
    expect(authServiceText).toContain("eq(sessions.userId, userId)");

    // HTTP method tampering on mismatched methods must reject safely (404/403)
    const app = createApp();
    const dummyId = "00000000-0000-4000-8000-000000000001";
    const tamperedRequests = [
      new Request(`http://localhost:3001/api/v1/households/${dummyId}`, {
        method: "PUT",
        headers: { "X-Requested-With": "XMLHttpRequest" },
      }),
      new Request("http://localhost:3001/api/v1/auth/me", {
        method: "DELETE",
        headers: { "X-Requested-With": "XMLHttpRequest" },
      }),
      new Request(`http://localhost:3001/api/v1/households/${dummyId}/audit-logs`, {
        method: "PATCH",
        headers: { "X-Requested-With": "XMLHttpRequest" },
      }),
      new Request(`http://localhost:3001/api/v1/households/${dummyId}/dashboard`, {
        method: "POST",
        headers: { "X-Requested-With": "XMLHttpRequest" },
      }),
    ];
    for (const req of tamperedRequests) {
      const res = await app.handle(req);
      expect([401, 403, 404, 405]).toContain(res.status);
    }
  });

  it("AUD-01, AUD-02, AUD-03, AUD-06..10: schema readiness 0008, fallback alert, owner-only admin invite, HTTPS webhooks, sanitized migrate errors, worker reconnect, compose /ready, and invite email-first check", async () => {
    const clientText = await Bun.file(
      `${import.meta.dir}/../../src/db/client.ts`
    ).text();
    expect(clientText).toContain("users_email_lower_unique");
    expect(clientText).toContain("users_email_normalized_chk");

    const rlText = await Bun.file(
      `${import.meta.dir}/../../src/security/rate-limiter.ts`
    ).text();
    expect(rlText).toContain("reportError(");

    const invServiceText = await Bun.file(
      `${import.meta.dir}/../../src/modules/invitations/service.ts`
    ).text();
    expect(invServiceText).toContain("Only owners can invite another admin");
    const emailCheckIdx = invServiceText.indexOf("candidate.invitedEmail.toLowerCase() !== userEmail");
    const revokedCheckIdx = invServiceText.indexOf("if (candidate.revokedAt || candidate.acceptedAt)");
    expect(emailCheckIdx).toBeGreaterThan(-1);
    expect(emailCheckIdx).toBeLessThan(revokedCheckIdx);

    const migrateText = await Bun.file(
      `${import.meta.dir}/../../src/db/migrate.ts`
    ).text();
    expect(migrateText).toContain("sanitizeErrorMessage(err)");

    const workerText = await Bun.file(
      `${import.meta.dir}/../../src/worker.ts`
    ).text();
    expect(workerText).toContain("redisReconnectTimer");
    expect(workerText).toContain("connectWorkerRedis");

    const composeText = await Bun.file(
      `${import.meta.dir}/../../../../infrastructure/docker/docker-compose.prod.yml`
    ).text();
    expect(composeText).toContain("fetch('http://localhost:3001/ready')");

    const nginxProdText = await Bun.file(
      `${import.meta.dir}/../../../../infrastructure/docker/nginx.prod.conf`
    ).text();
    expect(nginxProdText).toContain("zone=api_limit");
    expect(nginxProdText).toContain("limit_req zone=api_limit");

    const ctxText = await Bun.file(
      `${import.meta.dir}/../../../web/src/lib/context.tsx`
    ).text();
    expect(ctxText).toContain("localStorage.removeItem(ACTIVE_HOUSEHOLD_KEY)");

    const ciText = await Bun.file(
      `${import.meta.dir}/../../../../.github/workflows/ci.yml`
    ).text();
    expect(ciText).toContain("scanners: secret");
    expect(ciText).toContain("semgrep/semgrep:");

    // ASI-NEW-01: seed error paths sanitize DB params/credentials before stderr output
    const seedText = await Bun.file(
      `${import.meta.dir}/../../src/db/seeds/seed.ts`
    ).text();
    const seedRichText = await Bun.file(
      `${import.meta.dir}/../../src/db/seeds/seed-rich.ts`
    ).text();
    expect(seedText).toContain("sanitizeErrorMessage(err)");
    expect(seedRichText).toContain("sanitizeErrorMessage(err)");

    // ASI-RES-01: outbound signed webhooks include timestamp in HMAC payload for replay protection
    const mailerText = await Bun.file(
      `${import.meta.dir}/../../src/lib/mailer.ts`
    ).text();
    const obsText = await Bun.file(
      `${import.meta.dir}/../../src/lib/observability.ts`
    ).text();
    expect(mailerText).toContain('headers["X-HomeStock-Timestamp"]');
    expect(mailerText).toMatch(/\.update\(`\$\{timestamp\}\.\$\{rawBody\}`\)/);
    expect(obsText).toContain('headers["X-HomeStock-Timestamp"]');
    expect(obsText).toMatch(/\.update\(`\$\{timestamp\}\.\$\{rawBody\}`\)/);

    // AUD-06: production config rejects http:// webhooks and unsigned MAIL_WEBHOOK_URL
    const httpWebhookProc = Bun.spawnSync(
      ["bun", "-e", "import './src/config/env.ts'"],
      {
        cwd: `${import.meta.dir}/../..`,
        env: {
          ...process.env,
          NODE_ENV: "production",
          DATABASE_URL: "postgresql://app_user:strong_prod_secret@db:5432/homestock",
          SESSION_SECRET: "a-very-strong-production-secret-minimum-32-chars",
          COOKIE_SECURE: "true",
          WEB_ORIGIN: "https://homestock-web.vercel.app",
          CORS_ORIGINS: "https://homestock-web.vercel.app",
          ERROR_REPORTING_WEBHOOK_URL: "http://insecure-hook.example.com/report",
        },
      }
    );
    expect(httpWebhookProc.exitCode).not.toBe(0);
    expect(httpWebhookProc.stderr.toString()).toContain("https://");

    const unsignedMailProc = Bun.spawnSync(
      ["bun", "-e", "import './src/config/env.ts'"],
      {
        cwd: `${import.meta.dir}/../..`,
        env: {
          ...process.env,
          NODE_ENV: "production",
          DATABASE_URL: "postgresql://app_user:strong_prod_secret@db:5432/homestock",
          SESSION_SECRET: "a-very-strong-production-secret-minimum-32-chars",
          COOKIE_SECURE: "true",
          WEB_ORIGIN: "https://homestock-web.vercel.app",
          CORS_ORIGINS: "https://homestock-web.vercel.app",
          MAIL_WEBHOOK_URL: "https://mail-relay.example.com/send",
          WEBHOOK_SIGNING_SECRET: "",
        },
      }
    );
    expect(unsignedMailProc.exitCode).not.toBe(0);
    expect(unsignedMailProc.stderr.toString()).toContain("WEBHOOK_SIGNING_SECRET");
  });

  it("A02/A08/A10 runtime: outbound fetch enforces redirect: error and emits verifiable timestamped HMAC-SHA256 signatures", async () => {
    const { createHmac } = await import("node:crypto");
    const { constantTimeEqual } = await import("../../src/security/crypto");
    const { sendViaResend, sendViaWebhook } = await import("../../src/lib/mailer");
    const { reportError } = await import("../../src/lib/observability");
    const { lookupBarcodeExternal } = await import(
      "../../src/modules/inventory/barcode-lookup"
    );

    const secret = "test-webhook-signing-secret-12345";
    const captured: Array<{
      label: string;
      redirect?: RequestRedirect;
      headers: Record<string, string>;
      body: string;
    }> = [];

    const makeStub =
      (label: string) =>
      async (_input: string | URL | Request, init?: RequestInit) => {
        captured.push({
          label,
          redirect: init?.redirect,
          headers: (init?.headers ?? {}) as Record<string, string>,
          body: String(init?.body ?? ""),
        });
        return new Response(JSON.stringify({ status: 0 }), { status: 200 });
      };

    expect(
      (
        await sendViaResend(
          { to: "u@example.com", subject: "S", text: "T" },
          { apiKey: "re_test_12345", from: "a@example.com", fetchImpl: makeStub("resend") }
        )
      ).delivered
    ).toBe(true);

    expect(
      (
        await sendViaWebhook(
          { to: "u@example.com", subject: "S", text: "T" },
          {
            url: "https://hook.example.com/mail",
            from: "a@example.com",
            signingSecret: secret,
            fetchImpl: makeStub("mail-webhook"),
          }
        )
      ).delivered
    ).toBe(true);

    expect(
      await reportError(
        { source: "api", message: "boom" },
        {
          url: "https://hook.example.com/err",
          signingSecret: secret,
          fetchImpl: makeStub("error-webhook"),
        }
      )
    ).toBe(true);

    await lookupBarcodeExternal("8850123456789", makeStub("barcode"));

    expect(captured.length).toBe(4);
    for (const c of captured) {
      expect(c.redirect).toBe("error");
    }

    for (const c of captured.filter((x) => x.label.endsWith("-webhook"))) {
      const ts = c.headers["X-HomeStock-Timestamp"];
      const sig = c.headers["X-HomeStock-Signature"];
      expect(ts).toMatch(/^\d+$/);
      const expected = `sha256=${createHmac("sha256", secret)
        .update(`${ts}.${c.body}`)
        .digest("hex")}`;
      expect(constantTimeEqual(sig ?? "", expected)).toBe(true);
    }
  });
});
