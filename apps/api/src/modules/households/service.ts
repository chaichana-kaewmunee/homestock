import { and, count, eq, sql } from "drizzle-orm";
import type {
  HouseholdDTO,
  HouseholdMemberDTO,
  HouseholdRole,
} from "@homestock/shared";
import { db } from "../../db/client";
import {
  householdMembers,
  households,
  idempotencyKeys,
  users,
} from "../../db/schema/index";
import { AppError } from "../../lib/errors";
import {
  assertCanManageTargetMember,
  authorizationService,
  hasPermission,
} from "../../security/authorization";
import { wsHub } from "../../websocket/hub";
import { auditLogService } from "../audit-logs/service";

interface RequestMeta {
  ipAddress: string | null;
  userAgent: string | null;
}

/**
 * Masks peer email addresses for member-role viewers (data minimization, SA-19).
 * Example: "mali@example.com" -> "m***@example.com".
 */
export function maskEmail(email: string): string {
  const atIndex = email.indexOf("@");
  if (atIndex <= 0) return "***";
  const local = email.slice(0, atIndex);
  const domain = email.slice(atIndex + 1);
  if (local.length <= 1) return `*@${domain}`;
  return `${local[0]}***@${domain}`;
}

export const householdService = {
  async listForUser(userId: string): Promise<HouseholdDTO[]> {
    const rows = await db
      .select({
        id: households.id,
        name: households.name,
        timezone: households.timezone,
        expiringSoonDays: households.expiringSoonDays,
        role: householdMembers.role,
        version: households.version,
        createdAt: households.createdAt,
        updatedAt: households.updatedAt,
      })
      .from(householdMembers)
      .innerJoin(households, eq(householdMembers.householdId, households.id))
      .where(eq(householdMembers.userId, userId));

    return rows.map((r) => ({
      id: r.id,
      name: r.name,
      timezone: r.timezone,
      expiringSoonDays: r.expiringSoonDays,
      role: r.role,
      version: r.version,
      createdAt: r.createdAt.toISOString(),
      updatedAt: r.updatedAt.toISOString(),
    }));
  },

  async getById(householdId: string, userId: string): Promise<HouseholdDTO> {
    const membership = await authorizationService.requirePermission(
      householdId,
      userId,
      "household:view"
    );
    const [row] = await db
      .select()
      .from(households)
      .where(eq(households.id, householdId))
      .limit(1);

    if (!row) {
      throw AppError.notFound("Household not found");
    }

    return {
      id: row.id,
      name: row.name,
      timezone: row.timezone,
      expiringSoonDays: row.expiringSoonDays,
      role: membership.role,
      version: row.version,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    };
  },

  async create(
    userId: string,
    input: { name: string; timezone: string; expiringSoonDays: number },
    meta: RequestMeta
  ): Promise<HouseholdDTO> {
    const created = await db.transaction(async (tx) => {
      const [household] = await tx
        .insert(households)
        .values({
          name: input.name.trim(),
          timezone: input.timezone,
          expiringSoonDays: input.expiringSoonDays,
          createdBy: userId,
        })
        .returning();

      if (!household) {
        throw AppError.internal("Failed to create household");
      }

      await tx.insert(householdMembers).values({
        householdId: household.id,
        userId,
        role: "owner",
      });

      return household;
    });

    await auditLogService.record({
      householdId: created.id,
      actorUserId: userId,
      action: "household.created",
      resourceType: "household",
      resourceId: created.id,
      metadata: { name: created.name, timezone: created.timezone },
      ipAddress: meta.ipAddress,
      userAgent: meta.userAgent,
    });

    return {
      id: created.id,
      name: created.name,
      timezone: created.timezone,
      expiringSoonDays: created.expiringSoonDays,
      role: "owner",
      createdAt: created.createdAt.toISOString(),
      updatedAt: created.updatedAt.toISOString(),
    };
  },

  async update(
    householdId: string,
    userId: string,
    input: {
      name?: string;
      timezone?: string;
      expiringSoonDays?: number;
      version?: number;
    },
    meta: RequestMeta
  ): Promise<HouseholdDTO> {
    const result = await db.transaction(async (tx) => {
      // HS-12: Serialize household updates with membership mutations and re-verify role
      const [lockedHousehold] = await tx
        .select({ id: households.id })
        .from(households)
        .where(eq(households.id, householdId))
        .for("update")
        .limit(1);

      if (!lockedHousehold) {
        throw AppError.notFound("Household not found");
      }

      const [freshActor] = await tx
        .select({ role: householdMembers.role })
        .from(householdMembers)
        .innerJoin(users, eq(householdMembers.userId, users.id))
        .where(
          and(
            eq(householdMembers.householdId, householdId),
            eq(householdMembers.userId, userId),
            eq(users.isActive, true)
          )
        )
        .limit(1);

      if (!freshActor) {
        throw AppError.notFound("Household not found");
      }
      if (!hasPermission(freshActor.role, "household:update")) {
        throw AppError.forbidden();
      }

      const [row] = await tx
        .update(households)
        .set({
          ...(input.name !== undefined ? { name: input.name.trim() } : {}),
          ...(input.timezone !== undefined ? { timezone: input.timezone } : {}),
          ...(input.expiringSoonDays !== undefined
            ? { expiringSoonDays: input.expiringSoonDays }
            : {}),
          version: sql`${households.version} + 1`,
          updatedAt: new Date(),
        })
        .where(
          input.version !== undefined
            ? and(
                eq(households.id, householdId),
                eq(households.version, input.version)
              )
            : eq(households.id, householdId)
        )
        .returning();

      if (!row) {
        if (input.version !== undefined) {
          const [exists] = await tx
            .select({ id: households.id })
            .from(households)
            .where(eq(households.id, householdId))
            .limit(1);
          if (exists) {
            throw AppError.conflict(
              "Household was modified by another user; please refresh and retry"
            );
          }
        }
        throw AppError.notFound("Household not found");
      }

      await auditLogService.record(
        {
          householdId,
          actorUserId: userId,
          action: "household.updated",
          resourceType: "household",
          resourceId: householdId,
          metadata: input,
          ipAddress: meta.ipAddress,
          userAgent: meta.userAgent,
        },
        tx
      );

      return { row, role: freshActor.role };
    });

    return {
      id: result.row.id,
      name: result.row.name,
      timezone: result.row.timezone,
      expiringSoonDays: result.row.expiringSoonDays,
      role: result.role,
      version: result.row.version,
      createdAt: result.row.createdAt.toISOString(),
      updatedAt: result.row.updatedAt.toISOString(),
    };
  },

  async remove(
    householdId: string,
    userId: string,
    meta: RequestMeta
  ): Promise<void> {
    await db.transaction(async (tx) => {
      // Serialize delete with concurrent membership mutations and re-verify owner role (CW-04)
      const [lockedHousehold] = await tx
        .select({ id: households.id })
        .from(households)
        .where(eq(households.id, householdId))
        .for("update")
        .limit(1);

      if (!lockedHousehold) {
        throw AppError.notFound("Household not found");
      }

      const [freshActor] = await tx
        .select({ role: householdMembers.role })
        .from(householdMembers)
        .innerJoin(users, eq(householdMembers.userId, users.id))
        .where(
          and(
            eq(householdMembers.householdId, householdId),
            eq(householdMembers.userId, userId),
            eq(users.isActive, true)
          )
        )
        .limit(1);

      if (!freshActor) {
        throw AppError.notFound("Household not found");
      }
      if (!hasPermission(freshActor.role, "household:delete")) {
        throw AppError.forbidden();
      }

      // Record audit log transactionally with householdId=null so FK ON DELETE SET NULL
      // doesn't mutate it post-insert; resourceId retains the deleted household ID (CW-04, CW-05).
      await auditLogService.record(
        {
          householdId: null,
          actorUserId: userId,
          action: "household.deleted",
          resourceType: "household",
          resourceId: householdId,
          metadata: { deletedHouseholdId: householdId },
          ipAddress: meta.ipAddress,
          userAgent: meta.userAgent,
        },
        tx
      );

      await tx.delete(households).where(eq(households.id, householdId));
    });

    // Evict all WebSocket subscribers from the deleted household across replicas (CW-04)
    wsHub.evictHousehold(householdId);
  },

  async listMembers(
    householdId: string,
    userId: string
  ): Promise<HouseholdMemberDTO[]> {
    const membership = await authorizationService.requirePermission(
      householdId,
      userId,
      "members:view"
    );
    const canViewFullEmail =
      membership.role === "owner" || membership.role === "admin";

    const rows = await db
      .select({
        userId: users.id,
        name: users.name,
        email: users.email,
        role: householdMembers.role,
        joinedAt: householdMembers.createdAt,
      })
      .from(householdMembers)
      .innerJoin(users, eq(householdMembers.userId, users.id))
      .where(eq(householdMembers.householdId, householdId));

    return rows.map((r) => ({
      userId: r.userId,
      name: r.name,
      email:
        canViewFullEmail || r.userId === userId ? r.email : maskEmail(r.email),
      role: r.role,
      joinedAt: r.joinedAt.toISOString(),
    }));
  },

  async updateMemberRole(
    householdId: string,
    actorUserId: string,
    targetUserId: string,
    newRole: HouseholdRole,
    meta: RequestMeta
  ): Promise<HouseholdMemberDTO> {
    const updated = await db.transaction(async (tx) => {
      // Serialize membership role mutations per household to prevent write-skew
      // and TOCTOU races where an actor is concurrently removed or demoted.
      const [lockedHousehold] = await tx
        .select({ id: households.id })
        .from(households)
        .where(eq(households.id, householdId))
        .for("update")
        .limit(1);

      if (!lockedHousehold) {
        throw AppError.notFound("Household not found");
      }

      const [freshActor] = await tx
        .select({
          role: householdMembers.role,
        })
        .from(householdMembers)
        .innerJoin(users, eq(householdMembers.userId, users.id))
        .where(
          and(
            eq(householdMembers.householdId, householdId),
            eq(householdMembers.userId, actorUserId),
            eq(users.isActive, true)
          )
        )
        .limit(1);

      if (!freshActor) {
        throw AppError.notFound("Household not found");
      }
      if (!hasPermission(freshActor.role, "members:change_role")) {
        throw AppError.forbidden();
      }

      const [target] = await tx
        .select()
        .from(householdMembers)
        .where(
          and(
            eq(householdMembers.householdId, householdId),
            eq(householdMembers.userId, targetUserId)
          )
        )
        .limit(1);

      if (!target) {
        throw AppError.notFound("Member not found in household");
      }

      assertCanManageTargetMember(freshActor.role, target.role, newRole);

      if (target.role === "owner" && newRole !== "owner") {
        const [ownerCount] = await tx
          .select({ total: count() })
          .from(householdMembers)
          .where(
            and(
              eq(householdMembers.householdId, householdId),
              eq(householdMembers.role, "owner")
            )
          );
        if (Number(ownerCount?.total ?? 0) <= 1) {
          throw AppError.conflict("Cannot demote the last owner of the household");
        }
      }

      await tx
        .update(householdMembers)
        .set({ role: newRole, updatedAt: new Date() })
        .where(
          and(
            eq(householdMembers.householdId, householdId),
            eq(householdMembers.userId, targetUserId)
          )
        );

      const [memberRow] = await tx
        .select({
          userId: users.id,
          name: users.name,
          email: users.email,
          role: householdMembers.role,
          joinedAt: householdMembers.createdAt,
        })
        .from(householdMembers)
        .innerJoin(users, eq(householdMembers.userId, users.id))
        .where(
          and(
            eq(householdMembers.householdId, householdId),
            eq(householdMembers.userId, targetUserId)
          )
        )
        .limit(1);

      if (!memberRow) {
        throw AppError.notFound("Member not found");
      }

      await auditLogService.record(
        {
          householdId,
          actorUserId,
          action: "household.member_role_changed",
          resourceType: "household_member",
          resourceId: targetUserId,
          metadata: { previousRole: target.role, newRole },
          ipAddress: meta.ipAddress,
          userAgent: meta.userAgent,
        },
        tx
      );

      return { previousRole: target.role, member: memberRow };
    });

    wsHub.publishToHousehold(householdId, "household.member.updated", {
      userId: targetUserId,
      role: newRole,
    });

    return {
      userId: updated.member.userId,
      name: updated.member.name,
      email: updated.member.email,
      role: updated.member.role,
      joinedAt: updated.member.joinedAt.toISOString(),
    };
  },

  async removeMember(
    householdId: string,
    actorUserId: string,
    targetUserId: string,
    meta: RequestMeta
  ): Promise<void> {
    const isSelfLeave = actorUserId === targetUserId;

    await db.transaction(async (tx) => {
      // Serialize membership removal per household to prevent write-skew
      // and TOCTOU races where an actor is concurrently removed or demoted.
      const [lockedHousehold] = await tx
        .select({ id: households.id })
        .from(households)
        .where(eq(households.id, householdId))
        .for("update")
        .limit(1);

      if (!lockedHousehold) {
        throw AppError.notFound("Household not found");
      }

      const [freshActor] = await tx
        .select({
          role: householdMembers.role,
        })
        .from(householdMembers)
        .innerJoin(users, eq(householdMembers.userId, users.id))
        .where(
          and(
            eq(householdMembers.householdId, householdId),
            eq(householdMembers.userId, actorUserId),
            eq(users.isActive, true)
          )
        )
        .limit(1);

      if (!freshActor) {
        throw AppError.notFound("Household not found");
      }

      if (!isSelfLeave && !hasPermission(freshActor.role, "members:remove")) {
        throw AppError.forbidden();
      }

      const [target] = await tx
        .select()
        .from(householdMembers)
        .where(
          and(
            eq(householdMembers.householdId, householdId),
            eq(householdMembers.userId, targetUserId)
          )
        )
        .limit(1);

      if (!target) {
        throw AppError.notFound("Member not found in household");
      }

      if (!isSelfLeave) {
        assertCanManageTargetMember(freshActor.role, target.role);
      }

      if (target.role === "owner") {
        const [ownerCount] = await tx
          .select({ total: count() })
          .from(householdMembers)
          .where(
            and(
              eq(householdMembers.householdId, householdId),
              eq(householdMembers.role, "owner")
            )
          );
        if (Number(ownerCount?.total ?? 0) <= 1) {
          throw AppError.conflict("Cannot remove the last owner of the household");
        }
      }

      await tx
        .delete(householdMembers)
        .where(
          and(
            eq(householdMembers.householdId, householdId),
            eq(householdMembers.userId, targetUserId)
          )
        );

      // Remove cached idempotent response payloads scoped to the departed member
      await tx
        .delete(idempotencyKeys)
        .where(
          and(
            eq(idempotencyKeys.householdId, householdId),
            eq(idempotencyKeys.userId, targetUserId)
          )
        );

      await auditLogService.record(
        {
          householdId,
          actorUserId,
          action: isSelfLeave ? "household.member_left" : "household.member_removed",
          resourceType: "household_member",
          resourceId: targetUserId,
          ipAddress: meta.ipAddress,
          userAgent: meta.userAgent,
        },
        tx
      );
    });

    // Deliver targeted removal event atomically with unsubscribe on the same control
    // channel so remote API replicas always notify before removing the socket (DR-04).
    wsHub.unsubscribeUserFromHousehold(targetUserId, householdId, {
      event: "household.member.updated",
      payload: { userId: targetUserId, removed: true },
    });

    wsHub.publishToHousehold(householdId, "household.member.updated", {
      userId: targetUserId,
      removed: true,
    });
  },
};
