import { randomUUID } from "node:crypto";
import { cors } from "@elysiajs/cors";
import { openapi } from "@elysiajs/openapi";
import { Elysia } from "elysia";
import { config } from "./config/env";
import { checkDatabaseHealth, checkSchemaReadiness } from "./db/client";
import { AppError, sanitizeErrorMessage } from "./lib/errors";
import { logger } from "./lib/logger";
import { reportError } from "./lib/observability";
import { fail, ok } from "./lib/response";
import { auditLogRoutes } from "./modules/audit-logs/routes";
import { authRoutes } from "./modules/auth/routes";
import { categoryRoutes } from "./modules/categories/routes";
import { dashboardRoutes } from "./modules/dashboard/routes";
import { householdRoutes } from "./modules/households/routes";
import { inventoryMovementRoutes } from "./modules/inventory-movements/routes";
import { inventoryRoutes } from "./modules/inventory/routes";
import { invitationRoutes } from "./modules/invitations/routes";
import { notificationPreferencesRoutes } from "./modules/notification-preferences/routes";
import { notificationRoutes } from "./modules/notifications/routes";
import { shoppingListRoutes } from "./modules/shopping-list/routes";
import { userRoutes } from "./modules/users/routes";
import { getClientIp } from "./middleware/auth";
import { assertCsrfOrigin } from "./security/csrf";
import { distributedRateLimiter } from "./security/rate-limiter";
import { websocketRoutes } from "./websocket/routes";

export const MAX_REQUEST_BODY_BYTES = 1024 * 1024; // 1 MiB
const REQUEST_ID_PATTERN = /^[A-Za-z0-9._-]{1,64}$/;
const requestIds = new WeakMap<Request, string>();
const v1ForwardedRequests = new WeakSet<Request>();

export function resolveRequestId(rawHeader: string | null): string {
  const trimmed = rawHeader?.trim();
  if (trimmed && REQUEST_ID_PATTERN.test(trimmed)) {
    return trimmed;
  }
  return randomUUID();
}

export function createApp() {
  const baseApp = new Elysia({
    serve: { maxRequestBodySize: MAX_REQUEST_BODY_BYTES },
  }).use(
    cors({
      origin: config.corsOrigins,
      credentials: true,
      allowedHeaders: ["Content-Type", "X-Requested-With", "Idempotency-Key"],
      methods: ["GET", "POST", "PATCH", "PUT", "DELETE", "OPTIONS"],
    })
  );

  const appWithDocs = config.enableOpenapi
    ? baseApp.use(
        openapi({
          path: "/openapi",
          documentation: {
            info: {
              title: "HomeStock API",
              version: "1.0.0",
              description:
                "Household inventory, expiration tracking, notifications, and shopping list REST API.",
            },
          },
        })
      )
    : baseApp;

  const configuredApp = appWithDocs
    .onRequest(async ({ request, set, server }) => {
      const requestId = resolveRequestId(request.headers.get("x-request-id"));
      requestIds.set(request, requestId);
      set.headers["X-Request-Id"] = requestId;
      set.headers["X-Content-Type-Options"] = "nosniff";
      set.headers["X-Frame-Options"] = "DENY";
      set.headers["Referrer-Policy"] = "strict-origin-when-cross-origin";
      set.headers["Permissions-Policy"] = "camera=(), microphone=(), geolocation=()";
      set.headers["Cross-Origin-Opener-Policy"] = "same-origin";
      set.headers["Cross-Origin-Resource-Policy"] = "same-site";
      set.headers["Cross-Origin-Embedder-Policy"] = "credentialless";
      set.headers["X-Permitted-Cross-Domain-Policies"] = "none";
      set.headers["Content-Security-Policy"] =
        "default-src 'self'; frame-ancestors 'none'; base-uri 'self'";
      if (config.isProduction) {
        set.headers["Strict-Transport-Security"] =
          "max-age=31536000; includeSubDomains";
      }

      // Skip CSRF origin check for health/readiness endpoints and WS upgrade,
      // while still rate-limiting external monitoring probes (DEF-02).
      const url = new URL(request.url);
      // Skip duplicate CSRF/body/rate-limit checks on internal /api/v1 -> /api rewrite (CW-10)
      if (v1ForwardedRequests.has(request)) {
        return;
      }
      if (url.pathname === "/health" || url.pathname === "/ready") {
        const ip = getClientIp(request, server);
        const probeMax = Math.max(30, Math.floor(config.rateLimitMax / 2));
        const probeLimit = await distributedRateLimiter.check(
          `probe:${ip}`,
          probeMax,
          config.rateLimitWindowSeconds
        );
        if (!probeLimit.allowed) {
          throw AppError.rateLimited();
        }
      } else if (url.pathname.startsWith("/api/")) {
        // SA-06: Prevent browser/proxy caching of authenticated API JSON responses
        set.headers["Cache-Control"] = "no-store";
        const currentVary = String(set.headers.Vary ?? set.headers.vary ?? "");
        if (!currentVary.toLowerCase().includes("cookie")) {
          set.headers.Vary = currentVary ? `${currentVary}, Cookie` : "Cookie, Origin";
        }
        // Soft-deprecate unversioned /api/* transition alias (CW-10 Phase 1).
        // Requests rewritten from /api/v1/* return early above.
        if (!url.pathname.startsWith("/api/v1/")) {
          set.headers.Deprecation = "true";
          set.headers.Link = `</api/v1${url.pathname.slice(4)}>; rel="successor-version"`;
        }
        const contentLengthHeader = request.headers.get("content-length");
        if (contentLengthHeader) {
          const parsedLength = Number(contentLengthHeader);
          if (Number.isFinite(parsedLength) && parsedLength > MAX_REQUEST_BODY_BYTES) {
            throw new AppError(
              "VALIDATION_ERROR",
              "Request body exceeds maximum allowed size (1 MiB)",
              413
            );
          }
        }

        assertCsrfOrigin(request);

        const ip = getClientIp(request, server);
        const globalLimit = await distributedRateLimiter.check(
          `global:${ip}`,
          config.rateLimitMax,
          config.rateLimitWindowSeconds
        );
        if (!globalLimit.allowed) {
          throw AppError.rateLimited();
        }
      }
    })
    .onError(({ code, error, set, request }) => {
      const requestId =
        requestIds.get(request) ?? request.headers.get("x-request-id") ?? "unknown";
      if (error instanceof AppError) {
        set.status = error.statusCode;
        return fail(error.code, error.message, error.details);
      }

      if (code === "NOT_FOUND") {
        set.status = 404;
        return fail("RESOURCE_NOT_FOUND", "Resource not found");
      }

      if (code === "VALIDATION") {
        set.status = 400;
        return fail("VALIDATION_ERROR", "Invalid request payload or parameters");
      }

      const reqPath = new URL(request.url).pathname;
      // SA-03: Centralized redaction strips Drizzle params, URI credentials, and tokens
      const errMsg = sanitizeErrorMessage(error, 1000);
      logger.error("Unhandled API error", {
        requestId,
        path: reqPath,
        method: request.method,
        error: errMsg,
      });
      void reportError({
        source: "api",
        message: errMsg,
        requestId,
        method: request.method,
        path: reqPath,
      });

      set.status = 500;
      return fail(
        "INTERNAL_SERVER_ERROR",
        config.isProduction
          ? "An unexpected error occurred"
          : error instanceof Error
            ? error.message
            : "Internal server error"
      );
    })
    .get("/health", () => ok({ status: "ok" }))
    .get("/ready", async ({ set }) => {
      const dbOk = await checkDatabaseHealth();
      if (!dbOk) {
        set.status = 503;
        return fail("INTERNAL_SERVER_ERROR", "Service unavailable");
      }
      // SA-01: Fail closed if required schema migrations have not been applied yet
      const schemaOk = await checkSchemaReadiness();
      if (!schemaOk) {
        logger.error("Readiness check failed: database schema is behind application version");
        set.status = 503;
        return fail("INTERNAL_SERVER_ERROR", "Service unavailable");
      }
      const redisOk = config.redisUrl
        ? await distributedRateLimiter.isHealthy()
        : true;
      if (!redisOk) {
        logger.warn("Readiness check degraded: Redis is unhealthy");
      }
      return ok({ status: redisOk ? "ready" : "degraded" });
    })
    .use(authRoutes)
    .use(userRoutes)
    .use(householdRoutes)
    .use(invitationRoutes)
    .use(categoryRoutes)
    .use(inventoryRoutes)
    .use(inventoryMovementRoutes)
    .use(notificationRoutes)
    .use(notificationPreferencesRoutes)
    .use(shoppingListRoutes)
    .use(dashboardRoutes)
    .use(auditLogRoutes)
    .use(websocketRoutes);

  return configuredApp.all("/api/v1/*", async ({ request }) => {
    // Versioned API entrypoint (/api/v1/*) reusing the canonical /api/* handlers (CW-10).
    // Note: /api/* remains mounted as a backward-compatible transition alias.
    const url = new URL(request.url);
    url.pathname = url.pathname.replace(/^\/api\/v1(?=\/|$)/, "/api");
    const method = request.method.toUpperCase();
    const hasBody = method !== "GET" && method !== "HEAD";
    // SA-14: Propagate validated outer X-Request-Id so inner logs match client response header
    const forwardedHeaders = new Headers(request.headers);
    const outerRequestId =
      requestIds.get(request) ?? resolveRequestId(request.headers.get("x-request-id"));
    forwardedHeaders.set("x-request-id", outerRequestId);
    const forwarded = new Request(url.toString(), {
      method,
      headers: forwardedHeaders,
      body: hasBody ? request.body : undefined,
      ...(hasBody ? { duplex: "half" as const } : {}),
    });
    v1ForwardedRequests.add(forwarded);
    const response = await configuredApp.handle(forwarded);
    const headers = new Headers(response.headers);
    headers.set("X-API-Version", "v1");
    headers.set("Cache-Control", "no-store");
    const varyVal = headers.get("vary") ?? "";
    const varyParts = varyVal
      .split(",")
      .map((p) => p.trim())
      .filter(Boolean);
    if (!varyParts.some((p) => p.toLowerCase() === "cookie")) varyParts.push("Cookie");
    if (!varyParts.some((p) => p.toLowerCase() === "origin")) varyParts.push("Origin");
    headers.set("Vary", varyParts.join(", "));
    return new Response(response.body, {
      status: response.status,
      statusText: response.statusText,
      headers,
    });
  });
}
