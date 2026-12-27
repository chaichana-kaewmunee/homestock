import { and, count, desc, eq, sql } from "drizzle-orm";
import type { NotificationDTO } from "@homestock/shared";
import { db } from "../../db/client";
import { notificationReads, notifications } from "../../db/schema/index";
import { AppError } from "../../lib/errors";
import { authorizationService } from "../../security/authorization";
import { wsHub } from "../../websocket/hub";

function toDTO(
  row: typeof notifications.$inferSelect,
  readAt: Date | null
): NotificationDTO {
  return {
    id: row.id,
    householdId: row.householdId,
    inventoryItemId: row.inventoryItemId,
    type: row.type,
    title: row.title,
    message: row.message,
    isRead: readAt !== null,
    readAt: readAt ? readAt.toISOString() : null,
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
      .select({
        notification: notifications,
        userReadAt: notificationReads.readAt,
      })
      .from(notifications)
      .leftJoin(
        notificationReads,
        and(
          eq(notificationReads.householdId, notifications.householdId),
          eq(notificationReads.notificationId, notifications.id),
          eq(notificationReads.userId, userId)
        )
      )
      .where(eq(notifications.householdId, householdId))
      .orderBy(desc(notifications.createdAt))
      .limit(pageSize)
      .offset(offset);

    return {
      total: Number(totalRow?.total ?? 0),
      items: rows.map((r) => toDTO(r.notification, r.userReadAt ?? null)),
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

    const [notif] = await db
      .select()
      .from(notifications)
      .where(
        and(
          eq(notifications.id, notificationId),
          eq(notifications.householdId, householdId)
        )
      )
      .limit(1);

    if (!notif) throw AppError.notFound("Notification not found");

    const now = new Date();
    await db
      .insert(notificationReads)
      .values({
        householdId,
        notificationId: notif.id,
        userId,
        readAt: now,
      })
      .onConflictDoNothing({
        target: [notificationReads.notificationId, notificationReads.userId],
      });

    const [readRow] = await db
      .select({ readAt: notificationReads.readAt })
      .from(notificationReads)
      .where(
        and(
          eq(notificationReads.notificationId, notif.id),
          eq(notificationReads.userId, userId)
        )
      )
      .limit(1);

    wsHub.publishToUserInHousehold(
      userId,
      householdId,
      "notification.updated",
      {
        notificationId: notif.id,
        isRead: true,
      }
    );

    return toDTO(notif, readRow?.readAt ?? now);
  },

  async markAllRead(householdId: string, userId: string): Promise<number> {
    await authorizationService.requirePermission(
      householdId,
      userId,
      "notifications:view"
    );

    const inserted = await db.execute<{ id: string }>(sql`
      INSERT INTO notification_reads (household_id, notification_id, user_id, read_at)
      SELECT n.household_id, n.id, ${userId}, NOW()
      FROM notifications n
      LEFT JOIN notification_reads nr
        ON nr.notification_id = n.id AND nr.user_id = ${userId}
      WHERE n.household_id = ${householdId}
        AND nr.id IS NULL
      ON CONFLICT (notification_id, user_id) DO NOTHING
      RETURNING id
    `);

    if (inserted.length > 0) {
      wsHub.publishToUserInHousehold(
        userId,
        householdId,
        "notification.updated",
        {
          allRead: true,
        }
      );
    }

    return inserted.length;
  },
};
