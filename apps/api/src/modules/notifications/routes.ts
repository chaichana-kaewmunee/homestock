import { and, desc, eq, or, sql } from "drizzle-orm";
import { Elysia } from "elysia";
import { paginationQuerySchema, uuidSchema } from "@homestock/shared";
import { db } from "../../db/client";
import { notificationJobs } from "../../db/schema/index";
import { AppError, classifyWorkerError } from "../../lib/errors";
import { ok, okPaged } from "../../lib/response";
import { requireAuth } from "../../middleware/auth";
import { authorizationService } from "../../security/authorization";
import { notificationService } from "./service";

function parseUuid(value: string, label: string): string {
  const parsed = uuidSchema.safeParse(value);
  if (!parsed.success) throw AppError.validation(`Invalid ${label}`);
  return parsed.data;
}

export const notificationRoutes = new Elysia({
  prefix: "/api/households/:householdId/notifications",
  tags: ["Notifications"],
})
  .get("/", async ({ params, query, request }) => {
    const auth = await requireAuth(request);
    const householdId = parseUuid(params.householdId, "householdId");
    const parsedQuery = paginationQuerySchema.safeParse(query);
    if (!parsedQuery.success) {
      throw AppError.validation("Invalid pagination parameters");
    }
    const { page, pageSize } = parsedQuery.data;
    const result = await notificationService.list(
      householdId,
      auth.user.id,
      page,
      pageSize
    );
    return okPaged(result.items, page, pageSize, result.total);
  })
  .post("/:notificationId/read", async ({ params, request }) => {
    const auth = await requireAuth(request);
    const householdId = parseUuid(params.householdId, "householdId");
    const notificationId = parseUuid(params.notificationId, "notificationId");
    const updated = await notificationService.markRead(
      householdId,
      notificationId,
      auth.user.id
    );
    return ok(updated);
  })
  .post("/read-all", async ({ params, request }) => {
    const auth = await requireAuth(request);
    const householdId = parseUuid(params.householdId, "householdId");
    const count = await notificationService.markAllRead(
      householdId,
      auth.user.id
    );
    return ok({ markedCount: count });
  })
  .get("/worker-status", async ({ params, request }) => {
    const auth = await requireAuth(request);
    const householdId = parseUuid(params.householdId, "householdId");
    await authorizationService.requirePermission(
      householdId,
      auth.user.id,
      "audit_logs:view"
    );

    const statusRows = await db
      .select({
        status: notificationJobs.status,
        cnt: sql<number>`count(*)::int`,
      })
      .from(notificationJobs)
      .where(
        and(
          eq(notificationJobs.householdId, householdId),
          or(
            eq(notificationJobs.status, "pending"),
            eq(notificationJobs.status, "processing"),
            eq(notificationJobs.status, "failed")
          )
        )
      )
      .groupBy(notificationJobs.status);

    let pending = 0;
    let processing = 0;
    let failed = 0;
    for (const row of statusRows) {
      if (row.status === "pending") pending = row.cnt;
      if (row.status === "processing") processing = row.cnt;
      if (row.status === "failed") failed = row.cnt;
    }

    const recentFailures = await db
      .select({
        id: notificationJobs.id,
        jobType: notificationJobs.jobType,
        attempts: notificationJobs.attempts,
        maxAttempts: notificationJobs.maxAttempts,
        lastError: notificationJobs.lastError,
        updatedAt: notificationJobs.updatedAt,
      })
      .from(notificationJobs)
      .where(
        and(
          eq(notificationJobs.householdId, householdId),
          eq(notificationJobs.status, "failed")
        )
      )
      .orderBy(desc(notificationJobs.updatedAt))
      .limit(10);

    return ok({
      pending,
      processing,
      failed,
      recentFailures: recentFailures.map((f) => ({
        ...f,
        lastError: classifyWorkerError(f.lastError),
        updatedAt: f.updatedAt.toISOString(),
      })),
    });
  });
