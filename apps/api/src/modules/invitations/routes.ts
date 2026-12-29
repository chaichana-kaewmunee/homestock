import { Elysia } from "elysia";
import {
  acceptInvitationSchema,
  createInvitationSchema,
  paginationQuerySchema,
  uuidSchema,
} from "@homestock/shared";
import { AppError } from "../../lib/errors";
import { ok, okPaged } from "../../lib/response";
import { getClientIp, getRequestMeta, requireAuth } from "../../middleware/auth";
import { distributedRateLimiter } from "../../security/rate-limiter";
import { invitationService } from "./service";

export const invitationRoutes = new Elysia({ tags: ["Invitations"] })
  .get(
    "/api/households/:householdId/invitations",
    async ({ params, query, request }) => {
      const auth = await requireAuth(request);
      const parsedId = uuidSchema.safeParse(params.householdId);
      if (!parsedId.success) {
        throw AppError.validation("Invalid householdId");
      }
      const q = query as Record<string, unknown>;
      const parsedPage = paginationQuerySchema.safeParse({
        page: q.page ?? 1,
        pageSize: q.pageSize ?? 50,
      });
      if (!parsedPage.success) {
        throw AppError.validation("Invalid pagination parameters");
      }
      const { page, pageSize } = parsedPage.data;
      const result = await invitationService.list(
        parsedId.data,
        auth.user.id,
        page,
        pageSize
      );
      return okPaged(result.items, page, pageSize, result.total);
    }
  )
  .post(
    "/api/households/:householdId/invitations",
    async ({ params, body, request, set, server }) => {
      const auth = await requireAuth(request);
      const parsedId = uuidSchema.safeParse(params.householdId);
      if (!parsedId.success) {
        throw AppError.validation("Invalid householdId");
      }
      const parsed = createInvitationSchema.safeParse(body);
      if (!parsed.success) {
        throw AppError.validation(
          "Invalid invitation payload",
          parsed.error.issues.map((i) => ({
            field: i.path.join("."),
            message: i.message,
          }))
        );
      }
      const result = await invitationService.create(
        parsedId.data,
        auth.user.id,
        parsed.data,
        getRequestMeta(request, server)
      );
      set.status = 201;
      return ok(result);
    }
  )
  .delete(
    "/api/households/:householdId/invitations/:invitationId",
    async ({ params, request, server }) => {
      const auth = await requireAuth(request);
      const parsedHouseholdId = uuidSchema.safeParse(params.householdId);
      const parsedInviteId = uuidSchema.safeParse(params.invitationId);
      if (!parsedHouseholdId.success || !parsedInviteId.success) {
        throw AppError.validation("Invalid identifier");
      }
      const revoked = await invitationService.revoke(
        parsedHouseholdId.data,
        parsedInviteId.data,
        auth.user.id,
        getRequestMeta(request, server)
      );
      return ok(revoked);
    }
  )
  .post("/api/invitations/accept", async ({ body, request, server }) => {
    const auth = await requireAuth(request);
    const clientIp = getClientIp(request, server);
    const [userLimit, ipLimit] = await Promise.all([
      distributedRateLimiter.check(`invite:accept:user:${auth.user.id}`, 20, 60),
      distributedRateLimiter.check(`invite:accept:ip:${clientIp}`, 30, 60),
    ]);
    if (!userLimit.allowed || !ipLimit.allowed) {
      throw AppError.rateLimited();
    }
    const parsed = acceptInvitationSchema.safeParse(body);
    if (!parsed.success) {
      throw AppError.validation("Invalid invitation token");
    }
    const result = await invitationService.accept(
      parsed.data.token,
      { id: auth.user.id, email: auth.user.email },
      getRequestMeta(request, server)
    );
    return ok(result);
  });
