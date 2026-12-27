import { Elysia } from "elysia";
import { paginationQuerySchema, uuidSchema } from "@homestock/shared";
import { AppError } from "../../lib/errors";
import { okPaged } from "../../lib/response";
import { requireAuth } from "../../middleware/auth";
import { auditLogService } from "./service";

export const auditLogRoutes = new Elysia({
  prefix: "/api/households/:householdId/audit-logs",
  tags: ["Audit Logs"],
}).get("/", async ({ params, query, request }) => {
  const auth = await requireAuth(request);
  const parsedId = uuidSchema.safeParse(params.householdId);
  if (!parsedId.success) {
    throw AppError.validation("Invalid householdId");
  }
  const parsedQuery = paginationQuerySchema.safeParse(query);
  if (!parsedQuery.success) {
    throw AppError.validation("Invalid pagination parameters");
  }
  const { page, pageSize } = parsedQuery.data;
  const result = await auditLogService.listByHousehold(
    parsedId.data,
    auth.user.id,
    page,
    pageSize
  );
  return okPaged(result.items, page, pageSize, result.total);
});
