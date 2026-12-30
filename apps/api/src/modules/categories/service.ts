import { and, asc, eq, sql } from "drizzle-orm";
import type { CategoryDTO } from "@homestock/shared";
import { db } from "../../db/client";
import { categories } from "../../db/schema/index";
import { AppError, isPgErrorCode } from "../../lib/errors";
import { authorizationService } from "../../security/authorization";
import { wsHub } from "../../websocket/hub";
import { auditLogService } from "../audit-logs/service";

interface RequestMeta {
  ipAddress: string | null;
  userAgent: string | null;
}

function toCategoryDTO(row: typeof categories.$inferSelect): CategoryDTO {
  return {
    id: row.id,
    householdId: row.householdId,
    name: row.name,
    color: row.color,
    icon: row.icon,
    version: row.version,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export const categoryService = {
  async list(householdId: string, userId: string): Promise<CategoryDTO[]> {
    await authorizationService.requirePermission(
      householdId,
      userId,
      "inventory:view"
    );
    const rows = await db
      .select()
      .from(categories)
      .where(eq(categories.householdId, householdId))
      .orderBy(asc(categories.name));

    return rows.map(toCategoryDTO);
  },

  async create(
    householdId: string,
    userId: string,
    input: { name: string; color: string; icon: string },
    meta: RequestMeta
  ): Promise<CategoryDTO> {
    try {
      const created = await db.transaction(async (tx) => {
        await authorizationService.requirePermissionTx(
          tx,
          householdId,
          userId,
          "categories:manage"
        );
        const [inserted] = await tx
          .insert(categories)
          .values({
            householdId,
            name: input.name.trim(),
            color: input.color,
            icon: input.icon.trim(),
          })
          .returning();

        if (!inserted) throw AppError.internal("Failed to create category");

        await auditLogService.record(
          {
            householdId,
            actorUserId: userId,
            action: "category.created",
            resourceType: "category",
            resourceId: inserted.id,
            metadata: { name: inserted.name },
            ipAddress: meta.ipAddress,
            userAgent: meta.userAgent,
          },
          tx
        );

        return inserted;
      });

      wsHub.publishToHousehold(householdId, "category.updated", {
        categoryId: created.id,
        action: "created",
      });

      return toCategoryDTO(created);
    } catch (err: unknown) {
      if (isPgErrorCode(err, "23505")) {
        throw AppError.conflict("A category with this name already exists");
      }
      throw err;
    }
  },

  async update(
    householdId: string,
    categoryId: string,
    userId: string,
    input: { name?: string; color?: string; icon?: string; version?: number },
    meta: RequestMeta
  ): Promise<CategoryDTO> {
    try {
      const updated = await db.transaction(async (tx) => {
        await authorizationService.requirePermissionTx(
          tx,
          householdId,
          userId,
          "categories:manage"
        );
        const [row] = await tx
          .update(categories)
          .set({
            ...(input.name !== undefined ? { name: input.name.trim() } : {}),
            ...(input.color !== undefined ? { color: input.color } : {}),
            ...(input.icon !== undefined ? { icon: input.icon.trim() } : {}),
            version: sql`${categories.version} + 1`,
            updatedAt: new Date(),
          })
          .where(
            input.version !== undefined
              ? and(
                  eq(categories.id, categoryId),
                  eq(categories.householdId, householdId),
                  eq(categories.version, input.version)
                )
              : and(
                  eq(categories.id, categoryId),
                  eq(categories.householdId, householdId)
                )
          )
          .returning();

        if (!row) {
          if (input.version !== undefined) {
            const [exists] = await tx
              .select({ id: categories.id })
              .from(categories)
              .where(
                and(
                  eq(categories.id, categoryId),
                  eq(categories.householdId, householdId)
                )
              )
              .limit(1);
            if (exists) {
              throw AppError.conflict(
                "Category was modified by another user; please refresh and retry"
              );
            }
          }
          throw AppError.notFound("Category not found");
        }

        await auditLogService.record(
          {
            householdId,
            actorUserId: userId,
            action: "category.updated",
            resourceType: "category",
            resourceId: categoryId,
            metadata: input,
            ipAddress: meta.ipAddress,
            userAgent: meta.userAgent,
          },
          tx
        );

        return row;
      });

      wsHub.publishToHousehold(householdId, "category.updated", {
        categoryId: updated.id,
        action: "updated",
      });

      return toCategoryDTO(updated);
    } catch (err: unknown) {
      if (isPgErrorCode(err, "23505")) {
        throw AppError.conflict("A category with this name already exists");
      }
      throw err;
    }
  },

  async remove(
    householdId: string,
    categoryId: string,
    userId: string,
    meta: RequestMeta
  ): Promise<void> {
    try {
      await db.transaction(async (tx) => {
        await authorizationService.requirePermissionTx(
          tx,
          householdId,
          userId,
          "categories:manage"
        );
        const [deleted] = await tx
          .delete(categories)
          .where(
            and(
              eq(categories.id, categoryId),
              eq(categories.householdId, householdId)
            )
          )
          .returning({ id: categories.id });

        if (!deleted) throw AppError.notFound("Category not found");

        await auditLogService.record(
          {
            householdId,
            actorUserId: userId,
            action: "category.deleted",
            resourceType: "category",
            resourceId: categoryId,
            ipAddress: meta.ipAddress,
            userAgent: meta.userAgent,
          },
          tx
        );
      });

      wsHub.publishToHousehold(householdId, "category.updated", {
        categoryId,
        action: "deleted",
      });
    } catch (err: unknown) {
      if (isPgErrorCode(err, "23503")) {
        throw AppError.conflict(
          "Cannot delete a category that is still assigned to inventory items"
        );
      }
      throw err;
    }
  },
};
