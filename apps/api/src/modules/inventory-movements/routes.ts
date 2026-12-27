import { Elysia } from "elysia";
import { paginationQuerySchema, uuidSchema } from "@homestock/shared";
import { AppError } from "../../lib/errors";
import { okPaged } from "../../lib/response";
import { requireAuth } from "../../middleware/auth";
import { inventoryMovementService } from "./service";

export const inventoryMovementRoutes = new Elysia({
  prefix: "/api/households/:householdId/movements",
  tags: ["Inventory Movements"],
}).get("/", async ({ params, query, request }) => {
  const auth = await requireAuth(request);
  const parsedHousehold = uuidSchema.safeParse(params.householdId);
  if (!parsedHousehold.success) {
    throw AppError.validation("Invalid householdId");
  }
  const parsedQuery = paginationQuerySchema.safeParse(query);
  if (!parsedQuery.success) {
    throw AppError.validation("Invalid pagination parameters");
  }

  let inventoryItemId: string | undefined;
  const rawItemId = (query as Record<string, unknown>).inventoryItemId;
  if (typeof rawItemId === "string" && rawItemId.length > 0) {
    const parsedItem = uuidSchema.safeParse(rawItemId);
    if (!parsedItem.success) {
      throw AppError.validation("Invalid inventoryItemId");
    }
    inventoryItemId = parsedItem.data;
  }

  const { page, pageSize } = parsedQuery.data;
  const result = await inventoryMovementService.listByHousehold(
    parsedHousehold.data,
    auth.user.id,
    { page, pageSize, inventoryItemId }
  );
  return okPaged(result.items, page, pageSize, result.total);
});
