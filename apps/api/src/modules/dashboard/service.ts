import { and, count, desc, eq, isNull } from "drizzle-orm";
import {
  calculateExpiryStatus,
  getLocalDateString,
  type DashboardSummaryDTO,
} from "@homestock/shared";
import { db } from "../../db/client";
import {
  households,
  inventoryItems,
  inventoryMovements,
  notifications,
  shoppingListItems,
  users,
} from "../../db/schema/index";
import { AppError } from "../../lib/errors";
import { authorizationService } from "../../security/authorization";

export const dashboardService = {
  async getSummary(
    householdId: string,
    userId: string
  ): Promise<DashboardSummaryDTO> {
    await authorizationService.requirePermission(
      householdId,
      userId,
      "inventory:view"
    );

    const [household] = await db
      .select({
        timezone: households.timezone,
        expiringSoonDays: households.expiringSoonDays,
      })
      .from(households)
      .where(eq(households.id, householdId))
      .limit(1);

    if (!household) throw AppError.notFound("Household not found");

    const items = await db
      .select({
        quantity: inventoryItems.quantity,
        lowStockThreshold: inventoryItems.lowStockThreshold,
        expiryDate: inventoryItems.expiryDate,
      })
      .from(inventoryItems)
      .where(
        and(
          eq(inventoryItems.householdId, householdId),
          isNull(inventoryItems.archivedAt)
        )
      );

    let expiringSoon = 0;
    let expiredItems = 0;
    let lowStock = 0;

    for (const item of items) {
      const qty = Number(item.quantity);
      const threshold = Number(item.lowStockThreshold);
      if (threshold > 0 && qty <= threshold) {
        lowStock += 1;
      }
      const status = calculateExpiryStatus(
        item.expiryDate,
        household.timezone,
        household.expiringSoonDays
      ).status;
      if (status === "expired") expiredItems += 1;
      else if (status === "expiring_soon") expiringSoon += 1;
    }

    const [pendingShopping] = await db
      .select({ total: count() })
      .from(shoppingListItems)
      .where(
        and(
          eq(shoppingListItems.householdId, householdId),
          eq(shoppingListItems.status, "pending")
        )
      );

    const [unreadNotifs] = await db
      .select({ total: count() })
      .from(notifications)
      .where(
        and(
          eq(notifications.householdId, householdId),
          eq(notifications.isRead, false)
        )
      );

    const recentRows = await db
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
        eq(inventoryMovements.inventoryItemId, inventoryItems.id)
      )
      .leftJoin(users, eq(inventoryMovements.actorUserId, users.id))
      .where(eq(inventoryMovements.householdId, householdId))
      .orderBy(desc(inventoryMovements.createdAt))
      .limit(8);

    return {
      totalInventory: items.length,
      expiringSoon,
      expiredItems,
      lowStock,
      shoppingListPending: Number(pendingShopping?.total ?? 0),
      unreadNotifications: Number(unreadNotifs?.total ?? 0),
      recentActivity: recentRows.map((r) => ({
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
      timezone: household.timezone,
      todayLocal: getLocalDateString(household.timezone),
    };
  },
};
