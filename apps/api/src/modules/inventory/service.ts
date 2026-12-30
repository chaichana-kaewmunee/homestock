import {
  and,
  asc,
  count,
  desc,
  eq,
  gt,
  isNotNull,
  isNull,
  lt,
  lte,
  sql,
} from "drizzle-orm";
import {
  calculateExpiryStatus,
  getLocalDateString,
  MAX_QUANTITY,
  MIN_QUANTITY,
  roundQuantity,
  type ExpiryStatus,
  type InventoryItemDTO,
  type InventorySortField,
  type MovementType,
  type SortDirection,
} from "@homestock/shared";
import { db } from "../../db/client";
import {
  categories,
  households,
  inventoryItems,
  inventoryMovements,
} from "../../db/schema/index";
import { AppError, isPgErrorCode } from "../../lib/errors";
import { authorizationService } from "../../security/authorization";
import { wsHub } from "../../websocket/hub";
import { auditLogService } from "../audit-logs/service";

interface RequestMeta {
  ipAddress: string | null;
  userAgent: string | null;
}

interface ItemRow {
  item: typeof inventoryItems.$inferSelect;
  categoryName: string | null;
  categoryColor: string | null;
}

function toNumericString(value: number): string {
  return roundQuantity(value).toFixed(3);
}

function toInventoryDTO(
  row: ItemRow,
  timezone: string,
  expiringSoonDays: number
): InventoryItemDTO {
  const quantity = Number(row.item.quantity);
  const lowStockThreshold = Number(row.item.lowStockThreshold);
  const expiry = calculateExpiryStatus(
    row.item.expiryDate,
    timezone,
    expiringSoonDays
  );

  return {
    id: row.item.id,
    householdId: row.item.householdId,
    categoryId: row.item.categoryId,
    categoryName: row.categoryName,
    categoryColor: row.categoryColor,
    name: row.item.name,
    location: row.item.location,
    quantity,
    unit: row.item.unit,
    lowStockThreshold,
    isLowStock: lowStockThreshold > 0 && quantity <= lowStockThreshold,
    purchaseDate: row.item.purchaseDate,
    expiryDate: row.item.expiryDate,
    expiryStatus: expiry.status,
    daysUntilExpiry: expiry.daysUntilExpiry,
    barcode: row.item.barcode ?? null,
    unitPrice:
      row.item.unitPrice !== null && row.item.unitPrice !== undefined
        ? Number(row.item.unitPrice)
        : null,
    notes: row.item.notes,
    version: row.item.version,
    archivedAt: row.item.archivedAt ? row.item.archivedAt.toISOString() : null,
    createdAt: row.item.createdAt.toISOString(),
    updatedAt: row.item.updatedAt.toISOString(),
  };
}

function getOrderColumn(sortBy: InventorySortField) {
  switch (sortBy) {
    case "name":
      return inventoryItems.name;
    case "quantity":
      return inventoryItems.quantity;
    case "createdAt":
      return inventoryItems.createdAt;
    case "updatedAt":
      return inventoryItems.updatedAt;
    default:
      return inventoryItems.expiryDate;
  }
}

async function getHouseholdSettings(householdId: string): Promise<{
  timezone: string;
  expiringSoonDays: number;
}> {
  const [row] = await db
    .select({
      timezone: households.timezone,
      expiringSoonDays: households.expiringSoonDays,
    })
    .from(households)
    .where(eq(households.id, householdId))
    .limit(1);

  if (!row) throw AppError.notFound("Household not found");
  return row;
}

export function escapeLikePattern(value: string): string {
  return value.replace(/[\\%_]/g, "\\$&");
}

export const inventoryService = {
  async list(
    householdId: string,
    userId: string,
    query: {
      page: number;
      pageSize: number;
      search?: string;
      barcode?: string;
      categoryId?: string;
      location?: string;
      expiryStatus?: ExpiryStatus;
      expiryFrom?: string;
      expiryTo?: string;
      lowStockOnly?: boolean;
      includeArchived?: boolean;
      sortBy: InventorySortField;
      sortDir: SortDirection;
    }
  ): Promise<{ items: InventoryItemDTO[]; total: number }> {
    await authorizationService.requirePermission(
      householdId,
      userId,
      "inventory:view"
    );
    const settings = await getHouseholdSettings(householdId);

    const conditions = [eq(inventoryItems.householdId, householdId)];
    if (!query.includeArchived) {
      conditions.push(isNull(inventoryItems.archivedAt));
    }
    if (query.categoryId) {
      conditions.push(eq(inventoryItems.categoryId, query.categoryId));
    }
    if (query.barcode) {
      conditions.push(eq(inventoryItems.barcode, query.barcode.trim()));
    }
    if (query.location) {
      const escapedLocation = escapeLikePattern(query.location);
      conditions.push(
        sql`${inventoryItems.location} ILIKE ${escapedLocation} ESCAPE '\\'`
      );
    }
    if (query.search) {
      const escapedSearch = `%${escapeLikePattern(query.search)}%`;
      conditions.push(
        sql`${inventoryItems.name} ILIKE ${escapedSearch} ESCAPE '\\'`
      );
    }

    // Push expiryStatus and lowStockOnly filters into PostgreSQL SQL (fixes BUG-01)
    if (query.expiryStatus) {
      const todayLocal = getLocalDateString(settings.timezone);
      const soonDate = new Date(`${todayLocal}T00:00:00Z`);
      soonDate.setUTCDate(soonDate.getUTCDate() + settings.expiringSoonDays);
      const soonLocal = soonDate.toISOString().slice(0, 10);

      if (query.expiryStatus === "no_expiry") {
        conditions.push(isNull(inventoryItems.expiryDate));
      } else if (query.expiryStatus === "expired") {
        conditions.push(
          and(
            isNotNull(inventoryItems.expiryDate),
            lt(inventoryItems.expiryDate, todayLocal)
          )!
        );
      } else if (query.expiryStatus === "expiring_soon") {
        conditions.push(
          and(
            isNotNull(inventoryItems.expiryDate),
            sql`${inventoryItems.expiryDate} >= ${todayLocal}`,
            lte(inventoryItems.expiryDate, soonLocal)
          )!
        );
      } else if (query.expiryStatus === "normal") {
        conditions.push(
          and(
            isNotNull(inventoryItems.expiryDate),
            gt(inventoryItems.expiryDate, soonLocal)
          )!
        );
      }
    }

    if (query.lowStockOnly) {
      conditions.push(
        and(
          sql`${inventoryItems.lowStockThreshold} > 0`,
          sql`${inventoryItems.quantity} <= ${inventoryItems.lowStockThreshold}`
        )!
      );
    }

    if (query.expiryFrom) {
      conditions.push(
        and(
          isNotNull(inventoryItems.expiryDate),
          sql`${inventoryItems.expiryDate} >= ${query.expiryFrom}`
        )!
      );
    }
    if (query.expiryTo) {
      conditions.push(
        and(
          isNotNull(inventoryItems.expiryDate),
          lte(inventoryItems.expiryDate, query.expiryTo)
        )!
      );
    }

    const orderCol = getOrderColumn(query.sortBy);
    const orderExpr = query.sortDir === "desc" ? desc(orderCol) : asc(orderCol);
    const offset = (query.page - 1) * query.pageSize;

    const [totalRow] = await db
      .select({ total: count() })
      .from(inventoryItems)
      .where(and(...conditions));

    const rows = await db
      .select({
        item: inventoryItems,
        categoryName: categories.name,
        categoryColor: categories.color,
      })
      .from(inventoryItems)
      .leftJoin(
        categories,
        and(
          eq(inventoryItems.categoryId, categories.id),
          eq(categories.householdId, householdId)
        )
      )
      .where(and(...conditions))
      .orderBy(orderExpr, asc(inventoryItems.name))
      .limit(query.pageSize)
      .offset(offset);

    const items = rows.map((r) =>
      toInventoryDTO(r, settings.timezone, settings.expiringSoonDays)
    );

    return { items, total: Number(totalRow?.total ?? 0) };
  },

  async getById(
    householdId: string,
    itemId: string,
    userId: string
  ): Promise<InventoryItemDTO> {
    await authorizationService.requirePermission(
      householdId,
      userId,
      "inventory:view"
    );
    const settings = await getHouseholdSettings(householdId);

    const [row] = await db
      .select({
        item: inventoryItems,
        categoryName: categories.name,
        categoryColor: categories.color,
      })
      .from(inventoryItems)
      .leftJoin(
        categories,
        and(
          eq(inventoryItems.categoryId, categories.id),
          eq(categories.householdId, householdId)
        )
      )
      .where(
        and(
          eq(inventoryItems.id, itemId),
          eq(inventoryItems.householdId, householdId)
        )
      )
      .limit(1);

    if (!row) throw AppError.notFound("Inventory item not found");
    return toInventoryDTO(row, settings.timezone, settings.expiringSoonDays);
  },

  async create(
    householdId: string,
    userId: string,
    input: {
      name: string;
      categoryId?: string | null;
      location: string;
      quantity: number;
      unit: string;
      lowStockThreshold: number;
      purchaseDate?: string | null;
      expiryDate?: string | null;
      barcode?: string | null;
      unitPrice?: number | null;
      notes?: string | null;
      version?: number;
    },
    meta: RequestMeta
  ): Promise<InventoryItemDTO> {
    const initialQty = roundQuantity(input.quantity);
    if (initialQty < MIN_QUANTITY || initialQty > MAX_QUANTITY) {
      throw AppError.validation(
        `Quantity must be between ${MIN_QUANTITY} and ${MAX_QUANTITY}`
      );
    }

    try {
      const created = await db.transaction(async (tx) => {
        await authorizationService.requirePermissionTx(
          tx,
          householdId,
          userId,
          "inventory:create"
        );
        const [item] = await tx
          .insert(inventoryItems)
          .values({
            householdId,
            categoryId: input.categoryId ?? null,
            name: input.name.trim(),
            location: input.location.trim(),
            quantity: toNumericString(initialQty),
            unit: input.unit.trim(),
            lowStockThreshold: toNumericString(input.lowStockThreshold),
            purchaseDate: input.purchaseDate ?? null,
            expiryDate: input.expiryDate ?? null,
            barcode: input.barcode ? input.barcode.trim() : null,
            unitPrice:
              input.unitPrice !== null && input.unitPrice !== undefined
                ? input.unitPrice.toFixed(2)
                : null,
            notes: input.notes ?? null,
            createdBy: userId,
          })
          .returning();

        if (!item) throw AppError.internal("Failed to create inventory item");

        await tx.insert(inventoryMovements).values({
          householdId,
          inventoryItemId: item.id,
          actorUserId: userId,
          movementType: "initial_stock",
          quantityBefore: "0.000",
          quantityChange: toNumericString(initialQty),
          quantityAfter: toNumericString(initialQty),
          reason: "Initial stock created",
        });

        await auditLogService.record(
          {
            householdId,
            actorUserId: userId,
            action: "inventory.created",
            resourceType: "inventory_item",
            resourceId: item.id,
            metadata: { name: item.name, quantity: Number(item.quantity) },
            ipAddress: meta.ipAddress,
            userAgent: meta.userAgent,
          },
          tx
        );

        return item;
      });

      wsHub.publishToHousehold(householdId, "inventory.item.created", {
        itemId: created.id,
        name: created.name,
      });

      return this.getById(householdId, created.id, userId);
    } catch (err: unknown) {
      if (isPgErrorCode(err, "23503")) {
        throw AppError.validation("Selected category does not belong to this household");
      }
      if (isPgErrorCode(err, "23514") || isPgErrorCode(err, "22003")) {
        throw AppError.validation("Invalid inventory item field values");
      }
      throw err;
    }
  },

  async update(
    householdId: string,
    itemId: string,
    userId: string,
    input: {
      name?: string;
      categoryId?: string | null;
      location?: string;
      unit?: string;
      lowStockThreshold?: number;
      purchaseDate?: string | null;
      expiryDate?: string | null;
      barcode?: string | null;
      unitPrice?: number | null;
      notes?: string | null;
      version?: number;
    },
    meta: RequestMeta
  ): Promise<InventoryItemDTO> {
    try {
      await db.transaction(async (tx) => {
        await authorizationService.requirePermissionTx(
          tx,
          householdId,
          userId,
          "inventory:update"
        );
        const [existing] = await tx
          .select()
          .from(inventoryItems)
          .where(
            and(
              eq(inventoryItems.id, itemId),
              eq(inventoryItems.householdId, householdId),
              isNull(inventoryItems.archivedAt)
            )
          )
          .for("update")
          .limit(1);

        if (!existing) throw AppError.notFound("Active inventory item not found");

        if (input.version !== undefined && existing.version !== input.version) {
          throw AppError.conflict(
            "Inventory item was modified by another user; please refresh and retry"
          );
        }

        const effectivePurchaseDate =
          input.purchaseDate !== undefined
            ? input.purchaseDate
            : existing.purchaseDate;
        const effectiveExpiryDate =
          input.expiryDate !== undefined ? input.expiryDate : existing.expiryDate;

        if (
          effectivePurchaseDate &&
          effectiveExpiryDate &&
          effectivePurchaseDate > effectiveExpiryDate
        ) {
          throw AppError.validation("purchaseDate must not be after expiryDate");
        }

        await tx
          .update(inventoryItems)
          .set({
            ...(input.name !== undefined ? { name: input.name.trim() } : {}),
            ...(input.categoryId !== undefined
              ? { categoryId: input.categoryId }
              : {}),
            ...(input.location !== undefined
              ? { location: input.location.trim() }
              : {}),
            ...(input.unit !== undefined ? { unit: input.unit.trim() } : {}),
            ...(input.lowStockThreshold !== undefined
              ? { lowStockThreshold: toNumericString(input.lowStockThreshold) }
              : {}),
            ...(input.purchaseDate !== undefined
              ? { purchaseDate: input.purchaseDate }
              : {}),
            ...(input.expiryDate !== undefined
              ? { expiryDate: input.expiryDate }
              : {}),
            ...(input.barcode !== undefined
              ? { barcode: input.barcode ? input.barcode.trim() : null }
              : {}),
            ...(input.unitPrice !== undefined
              ? {
                  unitPrice:
                    input.unitPrice !== null
                      ? input.unitPrice.toFixed(2)
                      : null,
                }
              : {}),
            ...(input.notes !== undefined ? { notes: input.notes } : {}),
            version: sql`${inventoryItems.version} + 1`,
            updatedAt: new Date(),
          })
          .where(
            and(
              eq(inventoryItems.id, itemId),
              eq(inventoryItems.householdId, householdId)
            )
          );

        await auditLogService.record(
          {
            householdId,
            actorUserId: userId,
            action: "inventory.updated",
            resourceType: "inventory_item",
            resourceId: itemId,
            metadata: input,
            ipAddress: meta.ipAddress,
            userAgent: meta.userAgent,
          },
          tx
        );
      });

      wsHub.publishToHousehold(householdId, "inventory.item.updated", { itemId });

      return this.getById(householdId, itemId, userId);
    } catch (err: unknown) {
      if (isPgErrorCode(err, "23503")) {
        throw AppError.validation("Selected category does not belong to this household");
      }
      if (isPgErrorCode(err, "23514") || isPgErrorCode(err, "22003")) {
        throw AppError.validation("Invalid inventory item update constraints");
      }
      throw err;
    }
  },

  async adjustQuantity(
    householdId: string,
    itemId: string,
    userId: string,
    input: {
      movementType: Exclude<MovementType, "initial_stock">;
      quantityChange: number;
      reason?: string | null;
    },
    meta: RequestMeta
  ): Promise<InventoryItemDTO> {
    const change = roundQuantity(input.quantityChange);
    if (Math.abs(change) < MIN_QUANTITY) {
      throw AppError.validation("quantityChange magnitude must be at least 0.001");
    }
    if (input.movementType === "increase" && change <= 0) {
      throw AppError.validation("increase movementType requires a positive quantityChange");
    }
    if (
      (input.movementType === "decrease" ||
        input.movementType === "consumption") &&
      change >= 0
    ) {
      throw AppError.validation(
        `${input.movementType} movementType requires a negative quantityChange`
      );
    }

    const result = await db.transaction(async (tx) => {
      await authorizationService.requirePermissionTx(
        tx,
        householdId,
        userId,
        "inventory:update"
      );
      // Row-level lock prevents concurrent lost updates / negative stock
      const [locked] = await tx
        .select()
        .from(inventoryItems)
        .where(
          and(
            eq(inventoryItems.id, itemId),
            eq(inventoryItems.householdId, householdId),
            isNull(inventoryItems.archivedAt)
          )
        )
        .for("update")
        .limit(1);

      if (!locked) {
        throw AppError.notFound("Active inventory item not found");
      }

      const before = roundQuantity(Number(locked.quantity));
      const after = roundQuantity(before + change);

      if (after < 0) {
        throw new AppError(
          "INSUFFICIENT_QUANTITY",
          `Cannot reduce quantity below 0 (current: ${before}, change: ${change})`,
          409
        );
      }
      if (after > MAX_QUANTITY) {
        throw AppError.validation(
          `Resulting quantity exceeds maximum allowed limit (${MAX_QUANTITY})`
        );
      }

      await tx
        .update(inventoryItems)
        .set({
          quantity: toNumericString(after),
          version: sql`${inventoryItems.version} + 1`,
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(inventoryItems.id, itemId),
            eq(inventoryItems.householdId, householdId)
          )
        );

      const [movement] = await tx
        .insert(inventoryMovements)
        .values({
          householdId,
          inventoryItemId: itemId,
          actorUserId: userId,
          movementType: input.movementType,
          quantityBefore: toNumericString(before),
          quantityChange: toNumericString(change),
          quantityAfter: toNumericString(after),
          reason: input.reason ?? null,
        })
        .returning({ id: inventoryMovements.id });

      await auditLogService.record(
        {
          householdId,
          actorUserId: userId,
          action: "inventory.quantity_adjusted",
          resourceType: "inventory_item",
          resourceId: itemId,
          metadata: {
            movementType: input.movementType,
            quantityBefore: before,
            quantityChange: change,
            quantityAfter: after,
          },
          ipAddress: meta.ipAddress,
          userAgent: meta.userAgent,
        },
        tx
      );

      return { before, after, change, movementId: movement?.id ?? null };
    });

    wsHub.publishToHousehold(householdId, "inventory.movement.created", {
      itemId,
      movementId: result.movementId,
      quantityAfter: result.after,
    });

    return this.getById(householdId, itemId, userId);
  },

  async archive(
    householdId: string,
    itemId: string,
    userId: string,
    meta: RequestMeta
  ): Promise<void> {
    await db.transaction(async (tx) => {
      await authorizationService.requirePermissionTx(
        tx,
        householdId,
        userId,
        "inventory:delete"
      );

      const [updated] = await tx
        .update(inventoryItems)
        .set({ archivedAt: new Date(), updatedAt: new Date() })
        .where(
          and(
            eq(inventoryItems.id, itemId),
            eq(inventoryItems.householdId, householdId),
            isNull(inventoryItems.archivedAt)
          )
        )
        .returning({ id: inventoryItems.id });

      if (!updated) throw AppError.notFound("Active inventory item not found");

      await auditLogService.record(
        {
          householdId,
          actorUserId: userId,
          action: "inventory.archived",
          resourceType: "inventory_item",
          resourceId: itemId,
          ipAddress: meta.ipAddress,
          userAgent: meta.userAgent,
        },
        tx
      );
    });

    wsHub.publishToHousehold(householdId, "inventory.item.archived", { itemId });
  },

  async restore(
    householdId: string,
    itemId: string,
    userId: string,
    meta: RequestMeta
  ): Promise<InventoryItemDTO> {
    await db.transaction(async (tx) => {
      await authorizationService.requirePermissionTx(
        tx,
        householdId,
        userId,
        "inventory:update"
      );

      const [updated] = await tx
        .update(inventoryItems)
        .set({ archivedAt: null, updatedAt: new Date() })
        .where(
          and(
            eq(inventoryItems.id, itemId),
            eq(inventoryItems.householdId, householdId),
            isNotNull(inventoryItems.archivedAt)
          )
        )
        .returning({ id: inventoryItems.id });

      if (!updated) throw AppError.notFound("Archived inventory item not found");

      await auditLogService.record(
        {
          householdId,
          actorUserId: userId,
          action: "inventory.restored",
          resourceType: "inventory_item",
          resourceId: itemId,
          ipAddress: meta.ipAddress,
          userAgent: meta.userAgent,
        },
        tx
      );
    });

    wsHub.publishToHousehold(householdId, "inventory.item.restored", { itemId });
    return this.getById(householdId, itemId, userId);
  },

  async listLocations(householdId: string, userId: string): Promise<string[]> {
    await authorizationService.requirePermission(
      householdId,
      userId,
      "inventory:view"
    );
    const rows = await db
      .selectDistinct({ location: inventoryItems.location })
      .from(inventoryItems)
      .where(
        and(
          eq(inventoryItems.householdId, householdId),
          isNull(inventoryItems.archivedAt),
          sql`btrim(${inventoryItems.location}) <> ''`
        )
      )
      .orderBy(asc(inventoryItems.location));
    return rows.map((r) => r.location);
  },
};
