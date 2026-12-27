import { and, count, desc, eq, isNull } from "drizzle-orm";
import type { NotificationDTO } from "@homestock/shared";
import { db } from "../../db/client";
import { notifications } from "../../db/schema/index";
import { AppError } from "../../lib/errors";
import { authorizationService } from "../../security/authorization";
import { wsHub } from "../../websocket/hub";

function toDTO(row: typeof notifications.$inferSelect): NotificationDTO {
  return {
    id: row.id,
    householdId: row.householdId,
    inventoryItemId: row.inventoryItemId,
    type: row.type,
    title: row.title,
    message: row.message,
    isRead: row.isRead,
    readAt: row.readAt ? row.readAt.toISOString() : null,
    createdAt: row.createdAt.toISOString(),
  };
}

export const notificationService = {
  async list(
    householdId: string,
    userId: string,
    page: number,
    pageSize: number
  ): Promise<{ items: NotificationDTO[]; total: number }> {
    await authorizationService.requirePermission(
      householdId,
      userId,
      "notifications:view"
    );

    const offset = (page - 1) * pageSize;

    const [totalRow] = await db
      .select({ total: count() })
      .from(notifications)
      .where(eq(notifications.householdId, householdId));

    const rows = await db
      .select()
      .from(notifications)
      .where(eq(notifications.householdId, householdId))
      .orderBy(desc(notifications.createdAt))
      .limit(pageSize)
      .offset(offset);

    return {
      total: Number(totalRow?.total ?? 0),
      items: rows.map(toDTO),
    };
  },

  async markRead(
    householdId: string,
    notificationId: string,
    userId: string
  ): Promise<NotificationDTO> {
    await authorizationService.requirePermission(
      householdId,
      userId,
      "notifications:view"
    );

    const [updated] = await db
      .update(notifications)
      .set({ isRead: true, readAt: new Date() })
      .where(
        and(
          eq(notifications.id, notificationId),
          eq(notifications.householdId, householdId)
        )
      )
      .returning();

    if (!updated) throw AppError.notFound("Notification not found");

    wsHub.publishToHousehold(householdId, "notification.updated", {
      notificationId: updated.id,
      isRead: true,
    });

    return toDTO(updated);
  },

  async markAllRead(householdId: string, userId: string): Promise<number> {
    await authorizationService.requirePermission(
      householdId,
      userId,
      "notifications:view"
    );

    const updated = await db
      .update(notifications)
      .set({ isRead: true, readAt: new Date() })
      .where(
        and(
          eq(notifications.householdId, householdId),
          eq(notifications.isRead, false),
          isNull(notifications.readAt)
        )
      )
      .returning({ id: notifications.id });

    if (updated.length > 0) {
      wsHub.publishToHousehold(householdId, "notification.updated", {
        allRead: true,
      });
    }

    return updated.length;
  },
};
