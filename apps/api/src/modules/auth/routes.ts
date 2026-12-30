import { Elysia } from "elysia";
import {
  forgotPasswordSchema,
  loginSchema,
  registerSchema,
  resetPasswordSchema,
  verifyEmailSchema,
} from "@homestock/shared";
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
import { wsTicketStore } from "../../websocket/tickets";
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
      `auth:login:ip:${clientIp}:email:${parsed.data.email}`,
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
  })
  .post("/ws-ticket", async ({ request, server }) => {
    // SA-05: Issues a short-lived, single-use opaque ticket for cross-origin WebSocket auth
    const auth = await requireAuth(request);
    const clientIp = getClientIp(request, server);
    const [userLimit, ipLimit] = await Promise.all([
      distributedRateLimiter.check(`ws:ticket:user:${auth.user.id}`, 30, 60),
      distributedRateLimiter.check(`ws:ticket:ip:${clientIp}`, 60, 60),
    ]);
    if (!userLimit.allowed || !ipLimit.allowed) {
      throw AppError.rateLimited();
    }
    const issued = await wsTicketStore.issue({
      userId: auth.user.id,
      sessionId: auth.sessionId,
    });
    return ok(issued);
  })
  .post("/forgot-password", async ({ body, request, server }) => {
    const meta = getRequestMeta(request, server);
    const clientIp = getClientIp(request, server);
    const parsed = forgotPasswordSchema.safeParse(body);
    if (!parsed.success) {
      throw AppError.validation("Invalid email address");
    }

    const ipLimit = await distributedRateLimiter.check(
      `auth:forgot:${clientIp}`,
      config.authRateLimitMax,
      config.rateLimitWindowSeconds
    );
    const emailLimit = await distributedRateLimiter.check(
      `auth:forgot:ip:${clientIp}:email:${parsed.data.email}`,
      config.authRateLimitMax,
      config.rateLimitWindowSeconds
    );
    if (!ipLimit.allowed || !emailLimit.allowed) {
      throw AppError.rateLimited();
    }

    await authService.requestPasswordReset(parsed.data.email, meta);
    // Always return the same generic message to prevent account enumeration
    return ok({
      requested: true,
      message: "If an account exists for that email, a reset link has been sent.",
    });
  })
  .post("/reset-password", async ({ body, request, set, server }) => {
    const meta = getRequestMeta(request, server);
    const clientIp = getClientIp(request, server);
    const limit = await distributedRateLimiter.check(
      `auth:reset:${clientIp}`,
      config.authRateLimitMax,
      config.rateLimitWindowSeconds
    );
    if (!limit.allowed) {
      throw AppError.rateLimited();
    }

    const parsed = resetPasswordSchema.safeParse(body);
    if (!parsed.success) {
      throw AppError.validation(
        "Invalid password reset payload",
        parsed.error.issues.map((i) => ({
          field: i.path.join("."),
          message: i.message,
        }))
      );
    }

    await authService.resetPassword(parsed.data.token, parsed.data.newPassword, meta);
    set.headers["Set-Cookie"] = buildClearSessionCookie();
    return ok({ reset: true });
  })
  .post("/verify-email/request", async ({ request, server }) => {
    const auth = await requireAuth(request);
    const meta = getRequestMeta(request, server);
    const clientIp = getClientIp(request, server);
    const [userLimit, ipLimit] = await Promise.all([
      distributedRateLimiter.check(
        `auth:verify-email:user:${auth.user.id}`,
        config.authRateLimitMax,
        config.rateLimitWindowSeconds
      ),
      distributedRateLimiter.check(
        `auth:verify-email:ip:${clientIp}`,
        config.authRateLimitMax,
        config.rateLimitWindowSeconds
      ),
    ]);
    if (!userLimit.allowed || !ipLimit.allowed) {
      throw AppError.rateLimited();
    }
    await authService.requestEmailVerification(auth.user.id, meta);
    return ok({
      requested: true,
      message: "If your email is not yet verified, a verification link has been sent.",
    });
  })
  .post("/verify-email", async ({ body, request, server }) => {
    const meta = getRequestMeta(request, server);
    const clientIp = getClientIp(request, server);
    const limit = await distributedRateLimiter.check(
      `auth:verify-email-confirm:${clientIp}`,
      config.authRateLimitMax,
      config.rateLimitWindowSeconds
    );
    if (!limit.allowed) {
      throw AppError.rateLimited();
    }
    const parsed = verifyEmailSchema.safeParse(body);
    if (!parsed.success) {
      throw AppError.validation("Invalid email verification token");
    }
    const user = await authService.verifyEmail(parsed.data.token, meta);
    return ok({ verified: true, user });
  });
