import { and, count, desc, eq } from "drizzle-orm";
import type { InventoryMovementDTO } from "@homestock/shared";
import { db } from "../../db/client";
import { inventoryItems, inventoryMovements, users } from "../../db/schema/index";
import { authorizationService } from "../../security/authorization";

export const inventoryMovementService = {
  async listByHousehold(
    householdId: string,
    userId: string,
    options: { page: number; pageSize: number; inventoryItemId?: string }
  ): Promise<{ items: InventoryMovementDTO[]; total: number }> {
    await authorizationService.requirePermission(
      householdId,
      userId,
      "inventory_history:view"
    );

    const conditions = [eq(inventoryMovements.householdId, householdId)];
    if (options.inventoryItemId) {
      conditions.push(eq(inventoryMovements.inventoryItemId, options.inventoryItemId));
    }

    const offset = (options.page - 1) * options.pageSize;

    const [totalRow] = await db
      .select({ total: count() })
      .from(inventoryMovements)
      .where(and(...conditions));

    const rows = await db
      .select({
        id: inventoryMovements.id,
        householdId: inventoryMovements.householdId,
        inventoryItemId: inventoryMovements.inventoryItemId,
        itemName: inventoryItems.name,
        actorUserId: inventoryMovements.actorUserId,
        actorName: users.name,
        movementType: inventoryMovements.movementType,
        quantityBefore: inventoryMovements.quantityBefore,
        quantityChange: inventoryMovements.quantityChange,
        quantityAfter: inventoryMovements.quantityAfter,
        reason: inventoryMovements.reason,
        createdAt: inventoryMovements.createdAt,
      })
      .from(inventoryMovements)
      .innerJoin(
        inventoryItems,
        and(
          eq(inventoryMovements.inventoryItemId, inventoryItems.id),
          eq(inventoryItems.householdId, householdId)
        )
      )
      .leftJoin(users, eq(inventoryMovements.actorUserId, users.id))
      .where(and(...conditions))
      .orderBy(desc(inventoryMovements.createdAt))
      .limit(options.pageSize)
      .offset(offset);

    return {
      total: Number(totalRow?.total ?? 0),
      items: rows.map((r) => ({
        id: r.id,
        householdId: r.householdId,
        inventoryItemId: r.inventoryItemId,
        itemName: r.itemName,
        actorUserId: r.actorUserId,
        actorName: r.actorName,
        movementType: r.movementType,
        quantityBefore: Number(r.quantityBefore),
        quantityChange: Number(r.quantityChange),
        quantityAfter: Number(r.quantityAfter),
        reason: r.reason,
        createdAt: r.createdAt.toISOString(),
      })),
    };
  },
};
