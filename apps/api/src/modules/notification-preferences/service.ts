import { and, eq } from "drizzle-orm";
import type { NotificationPreferencesDTO } from "@homestock/shared";
import { db } from "../../db/client";
import { notificationPreferences } from "../../db/schema/index";
import { authorizationService } from "../../security/authorization";

export const notificationPreferencesService = {
  async get(
    householdId: string,
    userId: string
  ): Promise<NotificationPreferencesDTO> {
    await authorizationService.requirePermission(
      householdId,
      userId,
      "notifications:preferences"
    );

    const [existing] = await db
      .select()
      .from(notificationPreferences)
      .where(
        and(
          eq(notificationPreferences.householdId, householdId),
          eq(notificationPreferences.userId, userId)
        )
      )
      .limit(1);

    if (existing) {
      return {
        id: existing.id,
        householdId: existing.householdId,
        userId: existing.userId,
        expiringSoonEnabled: existing.expiringSoonEnabled,
        expiredEnabled: existing.expiredEnabled,
        lowStockEnabled: existing.lowStockEnabled,
        updatedAt: existing.updatedAt.toISOString(),
      };
    }

    const [created] = await db
      .insert(notificationPreferences)
      .values({
        householdId,
        userId,
        expiringSoonEnabled: true,
        expiredEnabled: true,
        lowStockEnabled: true,
      })
      .onConflictDoNothing()
      .returning();

    const row =
      created ??
      (
        await db
          .select()
          .from(notificationPreferences)
          .where(
            and(
              eq(notificationPreferences.householdId, householdId),
              eq(notificationPreferences.userId, userId)
            )
          )
          .limit(1)
      )[0];

    if (!row) {
      throw new Error("Failed to load notification preferences");
    }

    return {
      id: row.id,
      householdId: row.householdId,
      userId: row.userId,
      expiringSoonEnabled: row.expiringSoonEnabled,
      expiredEnabled: row.expiredEnabled,
      lowStockEnabled: row.lowStockEnabled,
      updatedAt: row.updatedAt.toISOString(),
    };
  },

  async update(
    householdId: string,
    userId: string,
    input: {
      expiringSoonEnabled?: boolean;
      expiredEnabled?: boolean;
      lowStockEnabled?: boolean;
    }
  ): Promise<NotificationPreferencesDTO> {
    const updated = await db.transaction(async (tx) => {
      await authorizationService.requirePermissionTx(
        tx,
        householdId,
        userId,
        "notifications:preferences"
      );

      await tx
        .insert(notificationPreferences)
        .values({
          householdId,
          userId,
          expiringSoonEnabled: true,
          expiredEnabled: true,
          lowStockEnabled: true,
        })
        .onConflictDoNothing();

      const [row] = await tx
        .update(notificationPreferences)
        .set({
          ...(input.expiringSoonEnabled !== undefined
            ? { expiringSoonEnabled: input.expiringSoonEnabled }
            : {}),
          ...(input.expiredEnabled !== undefined
            ? { expiredEnabled: input.expiredEnabled }
            : {}),
          ...(input.lowStockEnabled !== undefined
            ? { lowStockEnabled: input.lowStockEnabled }
            : {}),
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(notificationPreferences.householdId, householdId),
            eq(notificationPreferences.userId, userId)
          )
        )
        .returning();

      if (!row) {
        throw new Error("Failed to update notification preferences");
      }
      return row;
    });

    return {
      id: updated.id,
      householdId: updated.householdId,
      userId: updated.userId,
      expiringSoonEnabled: updated.expiringSoonEnabled,
      expiredEnabled: updated.expiredEnabled,
      lowStockEnabled: updated.lowStockEnabled,
      updatedAt: updated.updatedAt.toISOString(),
    };
  },
};
