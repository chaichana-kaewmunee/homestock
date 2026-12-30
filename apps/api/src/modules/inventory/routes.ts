import { and, eq, isNull, lte, gt, or, lt, sql } from "drizzle-orm";
import { Elysia } from "elysia";
import {
  adjustInventoryQuantitySchema,
  consumeInventoryQuantitySchema,
  createInventoryItemSchema,
  getLocalDateString,
  inventoryListQuerySchema,
  updateInventoryItemSchema,
  uuidSchema,
} from "@homestock/shared";
import { db } from "../../db/client";
import {
  households,
  inventoryItems,
  shoppingListItems,
} from "../../db/schema/index";
import { AppError } from "../../lib/errors";
import { buildCsv } from "../../lib/csv";
import { withIdempotency } from "../../lib/idempotency";
import { ok, okPaged } from "../../lib/response";
import { getRequestMeta, requireAuth } from "../../middleware/auth";
import { authorizationService, hasPermission } from "../../security/authorization";
import { distributedRateLimiter } from "../../security/rate-limiter";
import { wsHub } from "../../websocket/hub";
import { auditLogService } from "../audit-logs/service";
import { lookupBarcodeExternal } from "./barcode-lookup";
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
  .get("/barcode-lookup/:code", async ({ params, request }) => {
    const auth = await requireAuth(request);
    const householdId = parseUuid(params.householdId, "householdId");
    await authorizationService.requirePermission(
      householdId,
      auth.user.id,
      "inventory:view"
    );
    if (typeof params.code !== "string" || params.code.trim().length === 0) {
      throw AppError.validation("Invalid barcode format");
    }
    let code: string;
    try {
      code = decodeURIComponent(params.code).trim();
    } catch {
      throw AppError.validation("Invalid barcode format");
    }
    if (!/^[0-9A-Za-z-]{4,64}$/.test(code)) {
      throw AppError.validation("Invalid barcode format");
    }

    const [localMatch] = await db
      .select({
        name: inventoryItems.name,
        unit: inventoryItems.unit,
      })
      .from(inventoryItems)
      .where(
        and(
          eq(inventoryItems.householdId, householdId),
          eq(inventoryItems.barcode, code),
          isNull(inventoryItems.archivedAt)
        )
      )
      .limit(1);

    if (localMatch) {
      return ok({
        found: true,
        barcode: code,
        name: localMatch.name,
        brand: null,
        quantityText: localMatch.unit,
        source: "local" as const,
      });
    }

    const externalLimit = await distributedRateLimiter.check(
      `barcode:lookup:${auth.user.id}`,
      20,
      60
    );
    if (!externalLimit.allowed) {
      throw AppError.rateLimited();
    }

    const external = await lookupBarcodeExternal(code);
    return ok(external);
  })
  .post("/restock-to-shopping-list", async ({ params, request, server }) => {
    const auth = await requireAuth(request);
    const householdId = parseUuid(params.householdId, "householdId");
    const meta = getRequestMeta(request, server);

    const result = await db.transaction(async (tx) => {
      // Lock household FOR SHARE and re-verify active membership inside the transaction
      // so removed/demoted users cannot race smart-restock writes.
      const membership = await authorizationService.requirePermissionTx(
        tx,
        householdId,
        auth.user.id,
        "shopping:manage"
      );
      if (!hasPermission(membership.role, "inventory:view")) {
        throw AppError.forbidden();
      }

      const [household] = await tx
        .select({ timezone: households.timezone })
        .from(households)
        .where(eq(households.id, householdId))
        .limit(1);
      if (!household) throw AppError.notFound("Household not found");

      const todayLocal = getLocalDateString(household.timezone);

      // Serialize concurrent restock requests per household to prevent duplicate pending items (SEC-AUD-03)
      await tx.execute(
        sql`SELECT pg_advisory_xact_lock(hashtext(${`restock:${householdId}`}))`
      );
      const candidates = await tx
        .select({
          id: inventoryItems.id,
          name: inventoryItems.name,
          quantity: inventoryItems.quantity,
          unit: inventoryItems.unit,
          lowStockThreshold: inventoryItems.lowStockThreshold,
        })
        .from(inventoryItems)
        .where(
          and(
            eq(inventoryItems.householdId, householdId),
            isNull(inventoryItems.archivedAt),
            or(
              and(
                gt(inventoryItems.lowStockThreshold, sql`0`),
                lte(inventoryItems.quantity, inventoryItems.lowStockThreshold)
              ),
              lt(inventoryItems.expiryDate, todayLocal)
            )
          )
        );

      if (candidates.length === 0) {
        return { addedCount: 0, skippedCount: 0 };
      }

      const existingPending = await tx
        .select({ inventoryItemId: shoppingListItems.inventoryItemId })
        .from(shoppingListItems)
        .where(
          and(
            eq(shoppingListItems.householdId, householdId),
            eq(shoppingListItems.status, "pending")
          )
        );

      const pendingSet = new Set(
        existingPending
          .map((r) => r.inventoryItemId)
          .filter((id): id is string => Boolean(id))
      );

      let addedCount = 0;
      let skippedCount = 0;
      for (const item of candidates) {
        if (pendingSet.has(item.id)) {
          skippedCount += 1;
          continue;
        }
        const needed = Math.max(
          1,
          Math.ceil(Number(item.lowStockThreshold) - Number(item.quantity))
        );
        await tx.insert(shoppingListItems).values({
          householdId,
          inventoryItemId: item.id,
          name: item.name,
          quantity: String(needed),
          unit: item.unit,
          status: "pending",
          notes: "Auto-added by Smart Restock",
          createdBy: auth.user.id,
        });
        pendingSet.add(item.id);
        addedCount += 1;
      }

      if (addedCount > 0) {
        await auditLogService.record(
          {
            householdId,
            actorUserId: auth.user.id,
            action: "shopping_list.smart_restock",
            resourceType: "household",
            resourceId: householdId,
            metadata: { addedCount, skippedCount },
            ipAddress: meta.ipAddress,
            userAgent: meta.userAgent,
          },
          tx
        );
      }

      return { addedCount, skippedCount };
    });

    if (result.addedCount > 0) {
      wsHub.publishToHousehold(householdId, "shopping.item.created", {
        addedCount: result.addedCount,
        source: "smart_restock",
      });
    }

    return ok(result);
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
        "Cache-Control": "no-store",
      },
    });
  })
  .post("/", async ({ params, body, request, set, server }) => {
    const auth = await requireAuth(request);
    const householdId = parseUuid(params.householdId, "householdId");
    // Enforce authorization before idempotency lookup/insert to block post-removal replay
    await authorizationService.requirePermission(
      householdId,
      auth.user.id,
      "inventory:create"
    );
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
    // Enforce authorization before idempotency lookup/insert to block post-removal replay
    await authorizationService.requirePermission(
      householdId,
      auth.user.id,
      "inventory:update"
    );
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
    // Enforce authorization before idempotency lookup/insert to block post-removal replay
    await authorizationService.requirePermission(
      householdId,
      auth.user.id,
      "inventory:update"
    );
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
