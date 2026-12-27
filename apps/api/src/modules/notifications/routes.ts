import { Elysia } from "elysia";
import { paginationQuerySchema, uuidSchema } from "@homestock/shared";
import { AppError } from "../../lib/errors";
import { ok, okPaged } from "../../lib/response";
import { requireAuth } from "../../middleware/auth";
import { notificationService } from "./service";

function parseUuid(value: string, label: string): string {
  const parsed = uuidSchema.safeParse(value);
  if (!parsed.success) throw AppError.validation(`Invalid ${label}`);
  return parsed.data;
}

export const notificationRoutes = new Elysia({
  prefix: "/api/households/:householdId/notifications",
  tags: ["Notifications"],
})
  .get("/", async ({ params, query, request }) => {
    const auth = await requireAuth(request);
    const householdId = parseUuid(params.householdId, "householdId");
    const parsedQuery = paginationQuerySchema.safeParse(query);
    if (!parsedQuery.success) {
      throw AppError.validation("Invalid pagination parameters");
    }
    const { page, pageSize } = parsedQuery.data;
    const result = await notificationService.list(
      householdId,
      auth.user.id,
      page,
      pageSize
    );
    return okPaged(result.items, page, pageSize, result.total);
  })
  .post("/:notificationId/read", async ({ params, request }) => {
    const auth = await requireAuth(request);
    const householdId = parseUuid(params.householdId, "householdId");
    const notificationId = parseUuid(params.notificationId, "notificationId");
    const updated = await notificationService.markRead(
      householdId,
      notificationId,
      auth.user.id
    );
    return ok(updated);
  })
  .post("/read-all", async ({ params, request }) => {
    const auth = await requireAuth(request);
    const householdId = parseUuid(params.householdId, "householdId");
    const count = await notificationService.markAllRead(
      householdId,
      auth.user.id
    );
    return ok({ markedCount: count });
  });
