import { Elysia } from "elysia";
import { loginSchema, registerSchema } from "@homestock/shared";
import { config } from "../../config/env";
import { AppError } from "../../lib/errors";
import { ok } from "../../lib/response";
import {
  buildClearSessionCookie,
  buildSessionSetCookie,
  getClientIp,
  getRequestMeta,
  requireAuth,
} from "../../middleware/auth";
import { distributedRateLimiter } from "../../security/rate-limiter";
import { authService } from "./service";

export const authRoutes = new Elysia({ prefix: "/api/auth", tags: ["Auth"] })
  .post("/register", async ({ body, request, set, server }) => {
    const meta = getRequestMeta(request, server);
    const clientIp = getClientIp(request, server);
    const limit = await distributedRateLimiter.check(
      `auth:register:${clientIp}`,
      config.authRateLimitMax,
      config.rateLimitWindowSeconds
    );
    if (!limit.allowed) {
      throw AppError.rateLimited();
    }

    const parsed = registerSchema.safeParse(body);
    if (!parsed.success) {
      throw AppError.validation(
        "Invalid registration data",
        parsed.error.issues.map((i) => ({
          field: i.path.join("."),
          message: i.message,
        }))
      );
    }

    const result = await authService.register(parsed.data, meta);
    set.status = 201;
    set.headers["Set-Cookie"] = buildSessionSetCookie(result.sessionToken);
    return ok({ user: result.user });
  })
  .post("/login", async ({ body, request, set, server }) => {
    const meta = getRequestMeta(request, server);
    const clientIp = getClientIp(request, server);
    const parsed = loginSchema.safeParse(body);
    if (!parsed.success) {
      throw AppError.validation(
        "Invalid login data",
        parsed.error.issues.map((i) => ({
          field: i.path.join("."),
          message: i.message,
        }))
      );
    }

    const ipLimit = await distributedRateLimiter.check(
      `auth:login:ip:${clientIp}`,
      config.authRateLimitMax,
      config.rateLimitWindowSeconds
    );
    const emailLimit = await distributedRateLimiter.check(
      `auth:login:email:${parsed.data.email}`,
      config.authRateLimitMax,
      config.rateLimitWindowSeconds
    );
    if (!ipLimit.allowed || !emailLimit.allowed) {
      throw AppError.rateLimited();
    }

    const result = await authService.login(parsed.data, meta);
    set.headers["Set-Cookie"] = buildSessionSetCookie(result.sessionToken);
    return ok({ user: result.user });
  })
  .post("/logout", async ({ request, set, server }) => {
    const auth = await requireAuth(request);
    const meta = getRequestMeta(request, server);
    await authService.logout(auth.sessionId, auth.user.id, meta);
    set.headers["Set-Cookie"] = buildClearSessionCookie();
    return ok({ loggedOut: true });
  })
  .post("/logout-all", async ({ request, set, server }) => {
    const auth = await requireAuth(request);
    const meta = getRequestMeta(request, server);
    await authService.logoutAll(auth.user.id, meta);
    set.headers["Set-Cookie"] = buildClearSessionCookie();
    return ok({ loggedOutAll: true });
  })
  .get("/me", async ({ request }) => {
    const auth = await requireAuth(request);
    return ok({ user: auth.user });
  });
