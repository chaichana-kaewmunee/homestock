import { and, count, desc, eq, isNull, sql } from "drizzle-orm";
import {
  getLocalDateString,
  type DashboardSummaryDTO,
} from "@homestock/shared";
import { db } from "../../db/client";
import {
  households,
  inventoryItems,
  inventoryMovements,
  notificationReads,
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

    const todayLocal = getLocalDateString(household.timezone);
    const soonDate = new Date(`${todayLocal}T00:00:00Z`);
    soonDate.setUTCDate(soonDate.getUTCDate() + household.expiringSoonDays);
    const soonLocal = soonDate.toISOString().slice(0, 10);

    // Push inventory summary counts into PostgreSQL SQL (fixes AUD-BUG-03)
    const [inventoryAgg] = await db
      .select({
        totalInventory: sql<number>`count(*)::int`,
        lowStock: sql<number>`count(*) FILTER (WHERE ${inventoryItems.lowStockThreshold} > 0 AND ${inventoryItems.quantity} <= ${inventoryItems.lowStockThreshold})::int`,
        expiredItems: sql<number>`count(*) FILTER (WHERE ${inventoryItems.expiryDate} IS NOT NULL AND ${inventoryItems.expiryDate} < ${todayLocal})::int`,
        expiringSoon: sql<number>`count(*) FILTER (WHERE ${inventoryItems.expiryDate} IS NOT NULL AND ${inventoryItems.expiryDate} >= ${todayLocal} AND ${inventoryItems.expiryDate} <= ${soonLocal})::int`,
        totalStockValue: sql<string>`COALESCE(SUM(${inventoryItems.quantity} * ${inventoryItems.unitPrice}), 0)::text`,
        expiredStockValue: sql<string>`COALESCE(SUM(${inventoryItems.quantity} * ${inventoryItems.unitPrice}) FILTER (WHERE ${inventoryItems.expiryDate} IS NOT NULL AND ${inventoryItems.expiryDate} < ${todayLocal}), 0)::text`,
      })
      .from(inventoryItems)
      .where(
        and(
          eq(inventoryItems.householdId, householdId),
          isNull(inventoryItems.archivedAt)
        )
      );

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
      .leftJoin(
        notificationReads,
        and(
          eq(notificationReads.householdId, notifications.householdId),
          eq(notificationReads.notificationId, notifications.id),
          eq(notificationReads.userId, userId)
        )
      )
      .where(
        and(
          eq(notifications.householdId, householdId),
          isNull(notificationReads.id)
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
      totalInventory: Number(inventoryAgg?.totalInventory ?? 0),
      expiringSoon: Number(inventoryAgg?.expiringSoon ?? 0),
      expiredItems: Number(inventoryAgg?.expiredItems ?? 0),
      lowStock: Number(inventoryAgg?.lowStock ?? 0),
      shoppingListPending: Number(pendingShopping?.total ?? 0),
      unreadNotifications: Number(unreadNotifs?.total ?? 0),
      totalStockValue: Number(Number(inventoryAgg?.totalStockValue ?? 0).toFixed(2)),
      expiredStockValue: Number(Number(inventoryAgg?.expiredStockValue ?? 0).toFixed(2)),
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
      todayLocal,
    };
  },
};
