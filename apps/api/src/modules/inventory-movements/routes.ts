import { Elysia } from "elysia";
import { paginationQuerySchema, uuidSchema } from "@homestock/shared";
import { AppError } from "../../lib/errors";
import { buildCsv } from "../../lib/csv";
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
}).get("/export", async ({ params, query, request }) => {
  const auth = await requireAuth(request);
  const parsedHousehold = uuidSchema.safeParse(params.householdId);
  if (!parsedHousehold.success) {
    throw AppError.validation("Invalid householdId");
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

  const rows: Awaited<ReturnType<typeof inventoryMovementService.listByHousehold>>["items"] = [];
  for (let page = 1; page <= 50; page += 1) {
    const res = await inventoryMovementService.listByHousehold(
      parsedHousehold.data,
      auth.user.id,
      { page, pageSize: 100, inventoryItemId }
    );
    rows.push(...res.items);
    if (rows.length >= res.total || res.items.length < 100) break;
  }

  const csv = buildCsv(
    [
      "Timestamp",
      "Item",
      "Type",
      "Before",
      "Change",
      "After",
      "Actor",
      "Reason",
    ],
    rows.map((m) => [
      m.createdAt,
      m.itemName,
      m.movementType,
      m.quantityBefore,
      m.quantityChange,
      m.quantityAfter,
      m.actorName ?? "",
      m.reason ?? "",
    ])
  );

  return new Response(csv, {
    status: 200,
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": 'attachment; filename="homestock-movements.csv"',
      "Cache-Control": "no-store",
    },
  });
});
