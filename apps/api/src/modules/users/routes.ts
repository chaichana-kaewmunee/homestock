import { Elysia } from "elysia";
import { changePasswordSchema, updateProfileSchema } from "@homestock/shared";
import { config } from "../../config/env";
import { AppError } from "../../lib/errors";
import { ok } from "../../lib/response";
import {
  buildSessionSetCookie,
  getClientIp,
  getRequestMeta,
  requireAuth,
} from "../../middleware/auth";
import { distributedRateLimiter } from "../../security/rate-limiter";
import { userService } from "./service";

export const userRoutes = new Elysia({ prefix: "/api/users", tags: ["Users"] })
  .get("/me", async ({ request }) => {
    const auth = await requireAuth(request);
    return ok({ user: auth.user });
  })
  .patch("/me", async ({ body, request, server }) => {
    const auth = await requireAuth(request);
    const parsed = updateProfileSchema.safeParse(body);
    if (!parsed.success) {
      throw AppError.validation(
        "Invalid profile update",
        parsed.error.issues.map((i) => ({
          field: i.path.join("."),
          message: i.message,
        }))
      );
    }
    const user = await userService.updateProfile(
      auth.user.id,
      parsed.data.name,
      getRequestMeta(request, server)
    );
    return ok({ user });
  })
  .post("/me/password", async ({ body, request, set, server }) => {
    const auth = await requireAuth(request);
    const clientIp = getClientIp(request, server);
    const [userLimit, ipLimit] = await Promise.all([
      distributedRateLimiter.check(
        `auth:password:user:${auth.user.id}`,
        config.authRateLimitMax,
        config.rateLimitWindowSeconds
      ),
      distributedRateLimiter.check(
        `auth:password:ip:${clientIp}`,
        config.authRateLimitMax,
        config.rateLimitWindowSeconds
      ),
    ]);
    if (!userLimit.allowed || !ipLimit.allowed) {
      throw AppError.rateLimited();
    }

    const parsed = changePasswordSchema.safeParse(body);
    if (!parsed.success) {
      throw AppError.validation(
        "Invalid password change payload",
        parsed.error.issues.map((i) => ({
          field: i.path.join("."),
          message: i.message,
        }))
      );
    }
    const newSessionToken = await userService.changePassword(
      auth.user.id,
      parsed.data.currentPassword,
      parsed.data.newPassword,
      getRequestMeta(request, server)
    );
    set.headers["Set-Cookie"] = buildSessionSetCookie(newSessionToken);
    return ok({ passwordChanged: true });
  });
