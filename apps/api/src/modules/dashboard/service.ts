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
        and(
          eq(inventoryMovements.inventoryItemId, inventoryItems.id),
          eq(inventoryItems.householdId, householdId)
        )
      )
      .leftJoin(users, eq(inventoryMovements.actorUserId, users.id))
      .where(eq(inventoryMovements.householdId, householdId))
      .orderBy(desc(inventoryMovements.createdAt))
      .limit(8);

    // 6-month value trends (added value from restock movements & waste value from expired items)
    const months: string[] = [];
    const baseYear = Number(todayLocal.slice(0, 4));
    const baseMonth = Number(todayLocal.slice(5, 7)) - 1;
    for (let i = 5; i >= 0; i -= 1) {
      const d = new Date(Date.UTC(baseYear, baseMonth - i, 1));
      months.push(
        `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`
      );
    }
    const oldestMonthStart = `${months[0]}-01`;

    const [addedRows, wasteRows] = await Promise.all([
      db
        .select({
          month: sql<string>`to_char(${inventoryMovements.createdAt} AT TIME ZONE ${household.timezone}, 'YYYY-MM')`,
          total: sql<string>`COALESCE(SUM(${inventoryMovements.quantityChange} * ${inventoryItems.unitPrice}), 0)::text`,
        })
        .from(inventoryMovements)
        .innerJoin(
          inventoryItems,
          and(
            eq(inventoryMovements.inventoryItemId, inventoryItems.id),
            eq(inventoryItems.householdId, householdId)
          )
        )
        .where(
          and(
            eq(inventoryMovements.householdId, householdId),
            sql`${inventoryMovements.movementType} IN ('initial_stock', 'increase')`,
            sql`${inventoryMovements.quantityChange} > 0`,
            sql`${inventoryItems.unitPrice} IS NOT NULL`,
            sql`${inventoryMovements.createdAt} >= ${oldestMonthStart}::date`
          )
        )
        .groupBy(sql`1`),
      db
        .select({
          month: sql<string>`to_char(${inventoryItems.expiryDate}, 'YYYY-MM')`,
          total: sql<string>`COALESCE(SUM(${inventoryItems.quantity} * ${inventoryItems.unitPrice}), 0)::text`,
        })
        .from(inventoryItems)
        .where(
          and(
            eq(inventoryItems.householdId, householdId),
            isNull(inventoryItems.archivedAt),
            sql`${inventoryItems.unitPrice} IS NOT NULL`,
            sql`${inventoryItems.expiryDate} IS NOT NULL`,
            sql`${inventoryItems.expiryDate} >= ${oldestMonthStart}::date`,
            sql`${inventoryItems.expiryDate} < ${todayLocal}::date`
          )
        )
        .groupBy(sql`1`),
    ]);

    const addedMap = new Map(
      addedRows.map((r) => [r.month, Number(Number(r.total).toFixed(2))])
    );
    const wasteMap = new Map(
      wasteRows.map((r) => [r.month, Number(Number(r.total).toFixed(2))])
    );
    const monthlyTrends = months.map((month) => ({
      month,
      addedValue: addedMap.get(month) ?? 0,
      wasteValue: wasteMap.get(month) ?? 0,
    }));

    return {
      totalInventory: Number(inventoryAgg?.totalInventory ?? 0),
      expiringSoon: Number(inventoryAgg?.expiringSoon ?? 0),
      expiredItems: Number(inventoryAgg?.expiredItems ?? 0),
      lowStock: Number(inventoryAgg?.lowStock ?? 0),
      shoppingListPending: Number(pendingShopping?.total ?? 0),
      unreadNotifications: Number(unreadNotifs?.total ?? 0),
      totalStockValue: Number(Number(inventoryAgg?.totalStockValue ?? 0).toFixed(2)),
      expiredStockValue: Number(Number(inventoryAgg?.expiredStockValue ?? 0).toFixed(2)),
      monthlyTrends,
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
