import { and, count, desc, eq } from "drizzle-orm";
import type { AuditLogDTO } from "@homestock/shared";
import { db } from "../../db/client";
import { auditLogs, users } from "../../db/schema/index";
import { sanitizeErrorMessage } from "../../lib/errors";
import { logger } from "../../lib/logger";
import { authorizationService } from "../../security/authorization";
import { redactSecrets } from "../../security/crypto";

export interface AuditLogInput {
  householdId?: string | null;
  actorUserId?: string | null;
  action: string;
  resourceType: string;
  resourceId?: string | null;
  metadata?: Record<string, unknown>;
  ipAddress?: string | null;
  userAgent?: string | null;
}

type DbExecutor = Pick<typeof db, "insert">;

export const auditLogService = {
  async record(input: AuditLogInput, tx?: DbExecutor): Promise<void> {
    const sanitized = (redactSecrets(input.metadata ?? {}) ?? {}) as Record<
      string,
      unknown
    >;
    const row = {
      householdId: input.householdId ?? null,
      actorUserId: input.actorUserId ?? null,
      action: input.action,
      resourceType: input.resourceType,
      resourceId: input.resourceId ?? null,
      metadata: sanitized,
      ipAddress: input.ipAddress ?? null,
      userAgent: input.userAgent ?? null,
    };

    if (tx) {
      // Transactional mode (CW-05): propagate DB errors so the mutation rolls back cleanly.
      await tx.insert(auditLogs).values(row);
      return;
    }

    try {
      await db.insert(auditLogs).values(row);
    } catch (err: unknown) {
      logger.error("Failed to persist audit log", {
        action: input.action,
        error: sanitizeErrorMessage(err),
      });
    }
  },

  async listByHousehold(
    householdId: string,
    actorUserId: string,
    page: number,
    pageSize: number
  ): Promise<{ items: AuditLogDTO[]; total: number }> {
    await authorizationService.requirePermission(
      householdId,
      actorUserId,
      "audit_logs:view"
    );

    const offset = (page - 1) * pageSize;

    const [totalRow] = await db
      .select({ total: count() })
      .from(auditLogs)
      .where(eq(auditLogs.householdId, householdId));

    const rows = await db
      .select({
        id: auditLogs.id,
        householdId: auditLogs.householdId,
        actorUserId: auditLogs.actorUserId,
        actorName: users.name,
        action: auditLogs.action,
        resourceType: auditLogs.resourceType,
        resourceId: auditLogs.resourceId,
        metadata: auditLogs.metadata,
        createdAt: auditLogs.createdAt,
      })
      .from(auditLogs)
      .leftJoin(users, eq(auditLogs.actorUserId, users.id))
      .where(and(eq(auditLogs.householdId, householdId)))
      .orderBy(desc(auditLogs.createdAt))
      .limit(pageSize)
      .offset(offset);

    return {
      total: Number(totalRow?.total ?? 0),
      items: rows.map((r) => ({
        id: r.id,
        householdId: r.householdId,
        actorUserId: r.actorUserId,
        actorName: r.actorName,
        action: r.action,
        resourceType: r.resourceType,
        resourceId: r.resourceId,
        metadata: r.metadata,
        createdAt: r.createdAt.toISOString(),
      })),
    };
  },
};
