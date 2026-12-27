import { and, desc, eq } from "drizzle-orm";
import type { ShoppingItemDTO, ShoppingItemStatus } from "@homestock/shared";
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
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export const shoppingListService = {
  async list(
    householdId: string,
    userId: string,
    status?: ShoppingItemStatus
  ): Promise<ShoppingItemDTO[]> {
    await authorizationService.requirePermission(
      householdId,
      userId,
      "shopping:manage"
    );

    const conditions = [eq(shoppingListItems.householdId, householdId)];
    if (status) {
      conditions.push(eq(shoppingListItems.status, status));
    }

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
      .orderBy(desc(shoppingListItems.createdAt));

    return rows.map((r) => toDTO(r.item, r.inventoryItemName));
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

    try {
      const [created] = await db
        .insert(shoppingListItems)
        .values({
          householdId,
          inventoryItemId: input.inventoryItemId ?? null,
          name: input.name.trim(),
          quantity: input.quantity.toFixed(3),
          unit: input.unit.trim(),
          status: "pending",
          notes: input.notes ?? null,
          createdBy: userId,
        })
        .returning();

      if (!created) throw AppError.internal("Failed to create shopping item");

      wsHub.publishToHousehold(householdId, "shopping.item.created", {
        shoppingItemId: created.id,
      });

      return toDTO(created, null);
    } catch (err: unknown) {
      if (isPgErrorCode(err, "23503")) {
        throw AppError.validation(
          "Linked inventory item does not belong to this household"
        );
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
    }
  ): Promise<ShoppingItemDTO> {
    await authorizationService.requirePermission(
      householdId,
      userId,
      "shopping:manage"
    );

    const [updated] = await db
      .update(shoppingListItems)
      .set({
        ...(input.name !== undefined ? { name: input.name.trim() } : {}),
        ...(input.quantity !== undefined
          ? { quantity: input.quantity.toFixed(3) }
          : {}),
        ...(input.unit !== undefined ? { unit: input.unit.trim() } : {}),
        ...(input.status !== undefined ? { status: input.status } : {}),
        ...(input.notes !== undefined ? { notes: input.notes } : {}),
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(shoppingListItems.id, itemId),
          eq(shoppingListItems.householdId, householdId)
        )
      )
      .returning();

    if (!updated) throw AppError.notFound("Shopping list item not found");

    wsHub.publishToHousehold(householdId, "shopping.item.updated", {
      shoppingItemId: updated.id,
      status: updated.status,
    });

    return toDTO(updated, null);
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
