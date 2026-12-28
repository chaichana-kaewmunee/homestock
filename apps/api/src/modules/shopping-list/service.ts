import { and, count, desc, eq, sql } from "drizzle-orm";
import {
  MAX_QUANTITY,
  MIN_QUANTITY,
  roundQuantity,
  type ShoppingItemDTO,
  type ShoppingItemStatus,
} from "@homestock/shared";
import { db } from "../../db/client";
import { inventoryItems, shoppingListItems } from "../../db/schema/index";
import { AppError, isPgErrorCode } from "../../lib/errors";
import { authorizationService } from "../../security/authorization";
import { wsHub } from "../../websocket/hub";

function toDTO(
  row: typeof shoppingListItems.$inferSelect,
  inventoryItemName: string | null
): ShoppingItemDTO {
  return {
    id: row.id,
    householdId: row.householdId,
    inventoryItemId: row.inventoryItemId,
    inventoryItemName,
    name: row.name,
    quantity: Number(row.quantity),
    unit: row.unit,
    status: row.status,
    notes: row.notes,
    version: row.version,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export const shoppingListService = {
  async list(
    householdId: string,
    userId: string,
    status?: ShoppingItemStatus,
    page = 1,
    pageSize = 100
  ): Promise<{ items: ShoppingItemDTO[]; total: number }> {
    await authorizationService.requirePermission(
      householdId,
      userId,
      "shopping:manage"
    );

    const conditions = [eq(shoppingListItems.householdId, householdId)];
    if (status) {
      conditions.push(eq(shoppingListItems.status, status));
    }

    const offset = (page - 1) * pageSize;

    const [totalRow] = await db
      .select({ total: count() })
      .from(shoppingListItems)
      .where(and(...conditions));

    const rows = await db
      .select({
        item: shoppingListItems,
        inventoryItemName: inventoryItems.name,
      })
      .from(shoppingListItems)
      .leftJoin(
        inventoryItems,
        eq(shoppingListItems.inventoryItemId, inventoryItems.id)
      )
      .where(and(...conditions))
      .orderBy(desc(shoppingListItems.createdAt))
      .limit(pageSize)
      .offset(offset);

    return {
      total: Number(totalRow?.total ?? 0),
      items: rows.map((r) => toDTO(r.item, r.inventoryItemName)),
    };
  },

  async create(
    householdId: string,
    userId: string,
    input: {
      name: string;
      inventoryItemId?: string | null;
      quantity: number;
      unit: string;
      notes?: string | null;
    }
  ): Promise<ShoppingItemDTO> {
    await authorizationService.requirePermission(
      householdId,
      userId,
      "shopping:manage"
    );

    const roundedQty = roundQuantity(input.quantity);
    if (roundedQty < MIN_QUANTITY || roundedQty > MAX_QUANTITY) {
      throw AppError.validation(
        `Quantity must be between ${MIN_QUANTITY} and ${MAX_QUANTITY}`
      );
    }

    try {
      const [created] = await db
        .insert(shoppingListItems)
        .values({
          householdId,
          inventoryItemId: input.inventoryItemId ?? null,
          name: input.name.trim(),
          quantity: roundedQty.toFixed(3),
          unit: input.unit.trim(),
          status: "pending",
          notes: input.notes ?? null,
          createdBy: userId,
        })
        .returning();

      if (!created) throw AppError.internal("Failed to create shopping item");

      let linkedName: string | null = null;
      if (created.inventoryItemId) {
        const [inv] = await db
          .select({ name: inventoryItems.name })
          .from(inventoryItems)
          .where(
            and(
              eq(inventoryItems.id, created.inventoryItemId),
              eq(inventoryItems.householdId, householdId)
            )
          )
          .limit(1);
        linkedName = inv?.name ?? null;
      }

      wsHub.publishToHousehold(householdId, "shopping.item.created", {
        shoppingItemId: created.id,
      });

      return toDTO(created, linkedName);
    } catch (err: unknown) {
      if (isPgErrorCode(err, "23503")) {
        throw AppError.validation(
          "Linked inventory item does not belong to this household"
        );
      }
      if (isPgErrorCode(err, "23514") || isPgErrorCode(err, "22003")) {
        throw AppError.validation("Invalid shopping item field values");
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
      quantity?: number;
      unit?: string;
      status?: ShoppingItemStatus;
      notes?: string | null;
      version?: number;
    }
  ): Promise<ShoppingItemDTO> {
    await authorizationService.requirePermission(
      householdId,
      userId,
      "shopping:manage"
    );

    let roundedQty: number | undefined;
    if (input.quantity !== undefined) {
      roundedQty = roundQuantity(input.quantity);
      if (roundedQty < MIN_QUANTITY || roundedQty > MAX_QUANTITY) {
        throw AppError.validation(
          `Quantity must be between ${MIN_QUANTITY} and ${MAX_QUANTITY}`
        );
      }
    }

    const [updated] = await db
      .update(shoppingListItems)
      .set({
        ...(input.name !== undefined ? { name: input.name.trim() } : {}),
        ...(roundedQty !== undefined
          ? { quantity: roundedQty.toFixed(3) }
          : {}),
        ...(input.unit !== undefined ? { unit: input.unit.trim() } : {}),
        ...(input.status !== undefined ? { status: input.status } : {}),
        ...(input.notes !== undefined ? { notes: input.notes } : {}),
        version: sql`${shoppingListItems.version} + 1`,
        updatedAt: new Date(),
      })
      .where(
        input.version !== undefined
          ? and(
              eq(shoppingListItems.id, itemId),
              eq(shoppingListItems.householdId, householdId),
              eq(shoppingListItems.version, input.version)
            )
          : and(
              eq(shoppingListItems.id, itemId),
              eq(shoppingListItems.householdId, householdId)
            )
      )
      .returning();

    if (!updated) {
      if (input.version !== undefined) {
        const [exists] = await db
          .select({ id: shoppingListItems.id })
          .from(shoppingListItems)
          .where(
            and(
              eq(shoppingListItems.id, itemId),
              eq(shoppingListItems.householdId, householdId)
            )
          )
          .limit(1);
        if (exists) {
          throw AppError.conflict(
            "Shopping item was modified by another user; please refresh and retry"
          );
        }
      }
      throw AppError.notFound("Shopping list item not found");
    }

    let linkedName: string | null = null;
    if (updated.inventoryItemId) {
      const [inv] = await db
        .select({ name: inventoryItems.name })
        .from(inventoryItems)
        .where(
          and(
            eq(inventoryItems.id, updated.inventoryItemId),
            eq(inventoryItems.householdId, householdId)
          )
        )
        .limit(1);
      linkedName = inv?.name ?? null;
    }

    wsHub.publishToHousehold(householdId, "shopping.item.updated", {
      shoppingItemId: updated.id,
      status: updated.status,
    });

    return toDTO(updated, linkedName);
  },

  async remove(
    householdId: string,
    itemId: string,
    userId: string
  ): Promise<void> {
    await authorizationService.requirePermission(
      householdId,
      userId,
      "shopping:manage"
    );

    const [deleted] = await db
      .delete(shoppingListItems)
      .where(
        and(
          eq(shoppingListItems.id, itemId),
          eq(shoppingListItems.householdId, householdId)
        )
      )
      .returning({ id: shoppingListItems.id });

    if (!deleted) throw AppError.notFound("Shopping list item not found");

    wsHub.publishToHousehold(householdId, "shopping.item.deleted", {
      shoppingItemId: itemId,
    });
  },
};
