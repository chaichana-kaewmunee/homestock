import { Elysia } from "elysia";
import {
  adjustInventoryQuantitySchema,
  consumeInventoryQuantitySchema,
  createInventoryItemSchema,
  inventoryListQuerySchema,
  updateInventoryItemSchema,
  uuidSchema,
} from "@homestock/shared";
import { AppError } from "../../lib/errors";
import { buildCsv } from "../../lib/csv";
import { withIdempotency } from "../../lib/idempotency";
import { ok, okPaged } from "../../lib/response";
import { getRequestMeta, requireAuth } from "../../middleware/auth";
import { inventoryService } from "./service";

function parseUuid(value: string, label: string): string {
  const parsed = uuidSchema.safeParse(value);
  if (!parsed.success) throw AppError.validation(`Invalid ${label}`);
  return parsed.data;
}

export const inventoryRoutes = new Elysia({
  prefix: "/api/households/:householdId/inventory",
  tags: ["Inventory"],
})
  .get("/", async ({ params, query, request }) => {
    const auth = await requireAuth(request);
    const householdId = parseUuid(params.householdId, "householdId");
    const parsedQuery = inventoryListQuerySchema.safeParse(query);
    if (!parsedQuery.success) {
      throw AppError.validation(
        "Invalid query parameters",
        parsedQuery.error.issues.map((i) => ({
          field: i.path.join("."),
          message: i.message,
        }))
      );
    }
    const result = await inventoryService.list(
      householdId,
      auth.user.id,
      parsedQuery.data
    );
    return okPaged(
      result.items,
      parsedQuery.data.page,
      parsedQuery.data.pageSize,
      result.total
    );
  })
  .get("/locations", async ({ params, request }) => {
    const auth = await requireAuth(request);
    const householdId = parseUuid(params.householdId, "householdId");
    const locations = await inventoryService.listLocations(
      householdId,
      auth.user.id
    );
    return ok(locations);
  })
  .get("/export", async ({ params, query, request }) => {
    const auth = await requireAuth(request);
    const householdId = parseUuid(params.householdId, "householdId");
    const parsedQuery = inventoryListQuerySchema.safeParse({
      ...(query as Record<string, unknown>),
      page: 1,
      pageSize: 100,
    });
    if (!parsedQuery.success) {
      throw AppError.validation("Invalid export query parameters");
    }
    const items: Awaited<ReturnType<typeof inventoryService.list>>["items"] = [];
    for (let page = 1; page <= 50; page += 1) {
      const res = await inventoryService.list(householdId, auth.user.id, {
        ...parsedQuery.data,
        page,
        pageSize: 100,
      });
      items.push(...res.items);
      if (items.length >= res.total || res.items.length < 100) break;
    }
    const csv = buildCsv(
      [
        "Name",
        "Category",
        "Location",
        "Quantity",
        "Unit",
        "Low Stock Threshold",
        "Unit Price",
        "Total Value",
        "Barcode",
        "Purchase Date",
        "Expiry Date",
        "Expiry Status",
        "Notes",
        "Archived At",
      ],
      items.map((item) => [
        item.name,
        item.categoryName ?? "",
        item.location,
        item.quantity,
        item.unit,
        item.lowStockThreshold,
        item.unitPrice ?? "",
        item.unitPrice !== null && item.unitPrice !== undefined
          ? (item.quantity * item.unitPrice).toFixed(2)
          : "",
        item.barcode ?? "",
        item.purchaseDate ?? "",
        item.expiryDate ?? "",
        item.expiryStatus,
        item.notes ?? "",
        item.archivedAt ?? "",
      ])
    );
    return new Response(csv, {
      status: 200,
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": 'attachment; filename="homestock-inventory.csv"',
      },
    });
  })
  .post("/", async ({ params, body, request, set, server }) => {
    const auth = await requireAuth(request);
    const householdId = parseUuid(params.householdId, "householdId");
    const parsed = createInventoryItemSchema.safeParse(body);
    if (!parsed.success) {
      throw AppError.validation(
        "Invalid inventory item data",
        parsed.error.issues.map((i) => ({
          field: i.path.join("."),
          message: i.message,
        }))
      );
    }
    const result = await withIdempotency({
      request,
      householdId,
      userId: auth.user.id,
      payload: parsed.data,
      statusCode: 201,
      execute: async () =>
        ok(
          await inventoryService.create(
            householdId,
            auth.user.id,
            parsed.data,
            getRequestMeta(request, server)
          )
        ),
    });
    set.status = result.statusCode;
    if (result.replayed) set.headers["X-Idempotent-Replay"] = "true";
    return result.body;
  })
  .get("/:itemId", async ({ params, request }) => {
    const auth = await requireAuth(request);
    const householdId = parseUuid(params.householdId, "householdId");
    const itemId = parseUuid(params.itemId, "itemId");
    const item = await inventoryService.getById(
      householdId,
      itemId,
      auth.user.id
    );
    return ok(item);
  })
  .patch("/:itemId", async ({ params, body, request, server }) => {
    const auth = await requireAuth(request);
    const householdId = parseUuid(params.householdId, "householdId");
    const itemId = parseUuid(params.itemId, "itemId");
    const parsed = updateInventoryItemSchema.safeParse(body);
    if (!parsed.success) {
      throw AppError.validation(
        "Invalid inventory update",
        parsed.error.issues.map((i) => ({
          field: i.path.join("."),
          message: i.message,
        }))
      );
    }
    const item = await inventoryService.update(
      householdId,
      itemId,
      auth.user.id,
      parsed.data,
      getRequestMeta(request, server)
    );
    return ok(item);
  })
  .post("/:itemId/adjust", async ({ params, body, request, set, server }) => {
    const auth = await requireAuth(request);
    const householdId = parseUuid(params.householdId, "householdId");
    const itemId = parseUuid(params.itemId, "itemId");
    const parsed = adjustInventoryQuantitySchema.safeParse(body);
    if (!parsed.success) {
      throw AppError.validation(
        "Invalid quantity adjustment",
        parsed.error.issues.map((i) => ({
          field: i.path.join("."),
          message: i.message,
        }))
      );
    }
    const result = await withIdempotency({
      request,
      householdId,
      userId: auth.user.id,
      payload: parsed.data,
      statusCode: 200,
      execute: async () =>
        ok(
          await inventoryService.adjustQuantity(
            householdId,
            itemId,
            auth.user.id,
            {
              movementType: parsed.data.movementType as Exclude<
                typeof parsed.data.movementType,
                "initial_stock"
              >,
              quantityChange: parsed.data.quantityChange,
              reason: parsed.data.reason,
            },
            getRequestMeta(request, server)
          )
        ),
    });
    if (result.replayed) set.headers["X-Idempotent-Replay"] = "true";
    return result.body;
  })
  .post("/:itemId/consume", async ({ params, body, request, set, server }) => {
    const auth = await requireAuth(request);
    const householdId = parseUuid(params.householdId, "householdId");
    const itemId = parseUuid(params.itemId, "itemId");
    const parsed = consumeInventoryQuantitySchema.safeParse(body);
    if (!parsed.success) {
      throw AppError.validation(
        "Invalid consume payload",
        parsed.error.issues.map((i) => ({
          field: i.path.join("."),
          message: i.message,
        }))
      );
    }
    const result = await withIdempotency({
      request,
      householdId,
      userId: auth.user.id,
      payload: parsed.data,
      statusCode: 200,
      execute: async () =>
        ok(
          await inventoryService.adjustQuantity(
            householdId,
            itemId,
            auth.user.id,
            {
              movementType: "consumption",
              quantityChange: -parsed.data.quantity,
              reason: parsed.data.reason ?? "Consumed",
            },
            getRequestMeta(request, server)
          )
        ),
    });
    if (result.replayed) set.headers["X-Idempotent-Replay"] = "true";
    return result.body;
  })
  .delete("/:itemId", async ({ params, request, server }) => {
    const auth = await requireAuth(request);
    const householdId = parseUuid(params.householdId, "householdId");
    const itemId = parseUuid(params.itemId, "itemId");
    await inventoryService.archive(
      householdId,
      itemId,
      auth.user.id,
      getRequestMeta(request, server)
    );
    return ok({ archived: true });
  })
  .post("/:itemId/restore", async ({ params, request, server }) => {
    const auth = await requireAuth(request);
    const householdId = parseUuid(params.householdId, "householdId");
    const itemId = parseUuid(params.itemId, "itemId");
    const item = await inventoryService.restore(
      householdId,
      itemId,
      auth.user.id,
      getRequestMeta(request, server)
    );
    return ok(item);
  });
