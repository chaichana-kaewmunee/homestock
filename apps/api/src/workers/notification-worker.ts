import { randomUUID } from "node:crypto";
import { and, asc, eq, inArray, isNull, lt, or, sql } from "drizzle-orm";
import {
  calculateExpiryStatus,
  EXPIRY_REMINDER_OFFSETS_DAYS,
  getLocalDateString,
  type NotificationType,
} from "@homestock/shared";
import { config } from "../config/env";
import { db, sqlClient } from "../db/client";
import { sanitizeErrorMessage } from "../lib/errors";
import {
  emailVerificationTokens,
  householdMembers,
  households,
  idempotencyKeys,
  inventoryItems,
  notificationJobs,
  notificationPreferences,
  notifications,
  passwordResetTokens,
  sessions,
  users,
} from "../db/schema/index";
import { logger } from "../lib/logger";
import { reportError } from "../lib/observability";
import { wsHub } from "../websocket/hub";

const WORKER_ID = `worker-${randomUUID().slice(0, 8)}`;

export function buildNotificationIdempotencyKey(
  householdId: string,
  itemId: string,
  type: NotificationType,
  bucket: string
): string {
  return `${householdId}:${itemId}:${type}:${bucket}`;
}

/**
 * Computes deduplicated, ascending reminder milestones (in days) for a household:
 * includes household `expiringSoonDays` plus [7, 3, 1, 0] bounded by `expiringSoonDays`.
 */
export function resolveExpiringSoonMilestones(expiringSoonDays: number): number[] {
  const candidates = [expiringSoonDays, ...EXPIRY_REMINDER_OFFSETS_DAYS];
  return Array.from(new Set(candidates))
    .filter((offset) => offset >= 0 && offset <= expiringSoonDays)
    .sort((a, b) => a - b);
}

export async function generateHouseholdNotifications(
  now: Date = new Date(),
  householdBatchSize = 100,
  targetHouseholdIds?: string[]
): Promise<{
  createdNotifications: number;
  createdJobs: number;
}> {
  let createdNotifications = 0;
  let createdJobs = 0;
  let offset = 0;

  if (targetHouseholdIds && targetHouseholdIds.length === 0) {
    return { createdNotifications: 0, createdJobs: 0 };
  }

  // Paginate households in bounded batches (CW-06) so worker heap usage stays O(batchSize)
  // rather than loading the entire database into memory on every tick.
  while (true) {
    const query = db
      .select()
      .from(households)
      .$dynamic();
    if (targetHouseholdIds) {
      query.where(inArray(households.id, targetHouseholdIds));
    }
    const batchHouseholds = await query
      .orderBy(asc(households.id))
      .limit(householdBatchSize)
      .offset(offset);

    if (batchHouseholds.length === 0) break;
    offset += batchHouseholds.length;

    const batchIds = batchHouseholds.map((h) => h.id);

    const batchMemberPrefs = await db
      .select({
        householdId: householdMembers.householdId,
        userId: householdMembers.userId,
        expiringSoonEnabled: notificationPreferences.expiringSoonEnabled,
        expiredEnabled: notificationPreferences.expiredEnabled,
        lowStockEnabled: notificationPreferences.lowStockEnabled,
      })
      .from(householdMembers)
      .innerJoin(users, eq(householdMembers.userId, users.id))
      .leftJoin(
        notificationPreferences,
        and(
          eq(notificationPreferences.householdId, householdMembers.householdId),
          eq(notificationPreferences.userId, householdMembers.userId)
        )
      )
      .where(
        and(
          inArray(householdMembers.householdId, batchIds),
          eq(users.isActive, true)
        )
      );

    const prefsByHousehold = new Map<
      string,
      Array<{
        userId: string;
        expiringSoonEnabled: boolean | null;
        expiredEnabled: boolean | null;
        lowStockEnabled: boolean | null;
      }>
    >();
    for (const row of batchMemberPrefs) {
      const list = prefsByHousehold.get(row.householdId) ?? [];
      list.push(row);
      prefsByHousehold.set(row.householdId, list);
    }

    const batchActiveItems = await db
      .select()
      .from(inventoryItems)
      .where(
        and(
          inArray(inventoryItems.householdId, batchIds),
          isNull(inventoryItems.archivedAt)
        )
      );

    const itemsByHousehold = new Map<
      string,
      Array<typeof inventoryItems.$inferSelect>
    >();
    for (const item of batchActiveItems) {
      const list = itemsByHousehold.get(item.householdId) ?? [];
      list.push(item);
      itemsByHousehold.set(item.householdId, list);
    }

    for (const household of batchHouseholds) {
    const todayLocal = getLocalDateString(household.timezone, now);
    const milestones = resolveExpiringSoonMilestones(household.expiringSoonDays);
    const memberPrefs = prefsByHousehold.get(household.id) ?? [];

    const allowExpiringSoon =
      memberPrefs.length > 0 &&
      memberPrefs.some((p) => p.expiringSoonEnabled ?? true);
    const allowExpired =
      memberPrefs.length > 0 &&
      memberPrefs.some((p) => p.expiredEnabled ?? true);
    const allowLowStock =
      memberPrefs.length > 0 &&
      memberPrefs.some((p) => p.lowStockEnabled ?? true);

    if (!allowExpiringSoon && !allowExpired && !allowLowStock) {
      continue;
    }

    const items = itemsByHousehold.get(household.id) ?? [];

    for (const item of items) {
      const alerts: Array<{
        type: NotificationType;
        title: string;
        message: string;
        bucket: string;
      }> = [];

      const expiry = calculateExpiryStatus(
        item.expiryDate,
        household.timezone,
        household.expiringSoonDays,
        now
      );

      if (expiry.status === "expired" && allowExpired && item.expiryDate) {
        // Strictly once per (household, item, expiration date) across restarts & replicas
        alerts.push({
          type: "expired",
          title: `${item.name} has expired`,
          message: `Expired on ${item.expiryDate} (${Math.abs(expiry.daysUntilExpiry ?? 0)} day(s) ago).`,
          bucket: `exp:${item.expiryDate}`,
        });
      } else if (
        expiry.status === "expiring_soon" &&
        allowExpiringSoon &&
        expiry.daysUntilExpiry !== null &&
        item.expiryDate
      ) {
        // Match the tightest reached milestone in ascending [0, 1, 3, 7, expiringSoonDays]
        const matchedOffset = milestones.find(
          (offset) => expiry.daysUntilExpiry! <= offset
        );
        if (matchedOffset !== undefined) {
          alerts.push({
            type: "expiring_soon",
            title: `${item.name} expires soon`,
            message:
              expiry.daysUntilExpiry === 0
                ? `Expires today (${item.expiryDate}).`
                : `Expires in ${expiry.daysUntilExpiry} day(s) on ${item.expiryDate}.`,
            bucket: `milestone:${matchedOffset}:${item.expiryDate}`,
          });
        }
      }

      const qty = Number(item.quantity);
      const threshold = Number(item.lowStockThreshold);
      if (allowLowStock && threshold > 0 && qty <= threshold) {
        alerts.push({
          type: "low_stock",
          title: `Low stock: ${item.name}`,
          message: `Current quantity (${qty} ${item.unit}) is at or below threshold (${threshold} ${item.unit}).`,
          bucket: `day:${todayLocal}`,
        });
      }

      for (const alert of alerts) {
        const idempotencyKey = buildNotificationIdempotencyKey(
          household.id,
          item.id,
          alert.type,
          alert.bucket
        );

        const inserted = await db.transaction(async (tx) => {
          const [notif] = await tx
            .insert(notifications)
            .values({
              householdId: household.id,
              inventoryItemId: item.id,
              type: alert.type,
              title: alert.title,
              message: alert.message,
              idempotencyKey,
            })
            .onConflictDoNothing({ target: notifications.idempotencyKey })
            .returning();

          if (!notif) return null;

          await tx.insert(notificationJobs).values({
            householdId: household.id,
            notificationId: notif.id,
            jobType: `deliver:${alert.type}`,
            status: "pending",
            scheduledAt: new Date(),
            attempts: 0,
            maxAttempts: config.notificationMaxRetries,
          });

          return notif;
        });

        if (inserted) {
          createdNotifications += 1;
          createdJobs += 1;
        }
      }
    }
    }

    if (batchHouseholds.length < householdBatchSize) break;
  }

  return { createdNotifications, createdJobs };
}

/**
 * Recovers jobs stuck in 'processing' past the lock expiration timeout.
 */
export async function recoverStuckJobs(): Promise<number> {
  const cutoff = new Date(Date.now() - config.notificationLockTimeoutMs);
  const recovered = await db
    .update(notificationJobs)
    .set({
      status: "pending",
      lockedAt: null,
      lockedBy: null,
      lastError: "Recovered from expired worker lock",
      updatedAt: new Date(),
    })
    .where(
      and(
        eq(notificationJobs.status, "processing"),
        lt(notificationJobs.lockedAt, cutoff)
      )
    )
    .returning({ id: notificationJobs.id });

  return recovered.length;
}

/**
 * Claims pending jobs using PostgreSQL row locking (FOR UPDATE SKIP LOCKED),
 * publishes WebSocket events after transaction commit, and handles retry backoff.
 */
export async function processPendingNotificationJobs(batchSize = 25): Promise<number> {
  const claimed = await db.transaction(async (tx) => {
    const rows = await tx.execute<{ id: string }>(sql`
      SELECT id
      FROM notification_jobs
      WHERE status = 'pending'
        AND scheduled_at <= NOW()
        AND attempts < max_attempts
      ORDER BY scheduled_at ASC
      LIMIT ${batchSize}
      FOR UPDATE SKIP LOCKED
    `);

    const ids = rows.map((r) => r.id);
    if (ids.length === 0) return [];

    const now = new Date();
    const updated = [];
    for (const id of ids) {
      const [job] = await tx
        .update(notificationJobs)
        .set({
          status: "processing",
          lockedAt: now,
          lockedBy: WORKER_ID,
          attempts: sql`${notificationJobs.attempts} + 1`,
          updatedAt: now,
        })
        .where(eq(notificationJobs.id, id))
        .returning();
      if (job) updated.push(job);
    }
    return updated;
  });

  let completed = 0;

  for (const job of claimed) {
    try {
      if (job.notificationId) {
        const [notif] = await db
          .select()
          .from(notifications)
          .where(
            and(
              eq(notifications.id, job.notificationId),
              eq(notifications.householdId, job.householdId)
            )
          )
          .limit(1);

        if (notif) {
          wsHub.publishToHousehold(job.householdId, "notification.created", {
            notificationId: notif.id,
            type: notif.type,
            title: notif.title,
          });
        }
      }

      await db
        .update(notificationJobs)
        .set({
          status: "completed",
          lockedAt: null,
          lockedBy: null,
          lastError: null,
          updatedAt: new Date(),
        })
        .where(eq(notificationJobs.id, job.id));

      completed += 1;
    } catch (err: unknown) {
      const message = sanitizeErrorMessage(err, 500);
      const exhausted = job.attempts >= job.maxAttempts;
      const backoffMs = Math.min(60_000 * 2 ** job.attempts, 3_600_000);
      await db
        .update(notificationJobs)
        .set({
          status: exhausted ? "failed" : "pending",
          scheduledAt: exhausted ? job.scheduledAt : new Date(Date.now() + backoffMs),
          lockedAt: null,
          lockedBy: null,
          lastError: message,
          updatedAt: new Date(),
        })
        .where(eq(notificationJobs.id, job.id));
    }
  }

  return completed;
}

const PRUNE_INTERVAL_MS = 6 * 60 * 60 * 1000; // 6 hours
let lastPrunedAt = 0;

/**
 * Deletes expired/old revoked sessions, old completed/failed notification jobs,
 * and aged (>90d) notifications to prevent unbounded table growth (AUD-INFO-01, DEF-13).
 */
export async function pruneExpiredRecords(now = new Date()): Promise<{
  deletedSessions: number;
  deletedJobs: number;
  deletedNotifications: number;
}> {
  const expiredSessionCutoff = new Date(now.getTime() - 24 * 60 * 60 * 1000);
  const revokedSessionCutoff = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
  const completedJobCutoff = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);
  const notificationCutoff = new Date(now.getTime() - 90 * 24 * 60 * 60 * 1000);

  const deletedSessions = await db
    .delete(sessions)
    .where(
      or(
        lt(sessions.expiresAt, expiredSessionCutoff),
        lt(sessions.revokedAt, revokedSessionCutoff)
      )
    )
    .returning({ id: sessions.id });

  const deletedJobs = await db
    .delete(notificationJobs)
    .where(
      and(
        or(
          eq(notificationJobs.status, "completed"),
          eq(notificationJobs.status, "failed")
        ),
        lt(notificationJobs.updatedAt, completedJobCutoff)
      )
    )
    .returning({ id: notificationJobs.id });

  // Delete >90d notifications only for low_stock alerts, unlinked rows, or archived items.
  // Keep `expired` / `expiring_soon` rows for active (unarchived) items so their DB-level
  // idempotency keys continue preventing duplicate alerts past 90 days (DR-01).
  const deletedNotifications = await db
    .delete(notifications)
    .where(
      and(
        lt(notifications.createdAt, notificationCutoff),
        or(
          eq(notifications.type, "low_stock"),
          isNull(notifications.inventoryItemId),
          sql`EXISTS (
            SELECT 1 FROM inventory_items ii
            WHERE ii.id = ${notifications.inventoryItemId}
              AND ii.archived_at IS NOT NULL
          )`
        )
      )
    )
    .returning({ id: notifications.id });

  // Also prune expired idempotency keys (CW-01), password reset tokens (CW-09), and email verification tokens (HS-01)
  await db.delete(idempotencyKeys).where(lt(idempotencyKeys.expiresAt, now));
  await db
    .delete(passwordResetTokens)
    .where(
      or(
        lt(passwordResetTokens.expiresAt, now),
        lt(passwordResetTokens.usedAt, expiredSessionCutoff)
      )
    );
  await db
    .delete(emailVerificationTokens)
    .where(
      or(
        lt(emailVerificationTokens.expiresAt, now),
        lt(emailVerificationTokens.usedAt, expiredSessionCutoff)
      )
    );

  return {
    deletedSessions: deletedSessions.length,
    deletedJobs: deletedJobs.length,
    deletedNotifications: deletedNotifications.length,
  };
}

export async function runNotificationTick(): Promise<void> {
  let recovered = 0;
  let generated = { createdNotifications: 0, createdJobs: 0 };

  // Coordinate periodic scan/pruning across multi-instance API replicas via
  // a pinned connection advisory lock (DEF-09), while job delivery below
  // continues scaling concurrently via FOR UPDATE SKIP LOCKED.
  const reserved = await sqlClient.reserve();
  try {
    const [lockRow] = await reserved<{ acquired: boolean }[]>`
      SELECT pg_try_advisory_lock(849201, 1) AS acquired
    `;
    if (lockRow?.acquired) {
      try {
        recovered = await recoverStuckJobs();
        generated = await generateHouseholdNotifications();

        if (Date.now() - lastPrunedAt >= PRUNE_INTERVAL_MS) {
          lastPrunedAt = Date.now();
          const pruned = await pruneExpiredRecords();
          if (
            pruned.deletedSessions > 0 ||
            pruned.deletedJobs > 0 ||
            pruned.deletedNotifications > 0
          ) {
            logger.info("Retention cleanup completed", pruned);
          }
        }
      } finally {
        await reserved`SELECT pg_advisory_unlock(849201, 1)`.catch(() => {});
      }
    }
  } finally {
    reserved.release();
  }

  const processed = await processPendingNotificationJobs();

  if (recovered > 0 || generated.createdNotifications > 0 || processed > 0) {
    logger.info("Notification worker tick completed", {
      recovered,
      createdNotifications: generated.createdNotifications,
      processed,
    });
  }
}

export function startNotificationWorker(): () => void {
  if (!config.notificationWorkerEnabled) {
    logger.info("Notification worker disabled by configuration");
    return () => {};
  }

  let running = false;
  let stopped = false;

  const tick = async () => {
    if (running || stopped) return;
    running = true;
    try {
      await runNotificationTick();
    } catch (err: unknown) {
      const message = sanitizeErrorMessage(err, 500);
      logger.error("Notification worker tick failed", {
        error: message,
      });
      void reportError({
        source: "worker",
        message,
        context: { workerId: WORKER_ID },
      });
    } finally {
      running = false;
    }
  };

  void tick();
  const timer = setInterval(() => {
    void tick();
  }, config.notificationWorkerIntervalMs);

  logger.info("Notification worker started", {
    workerId: WORKER_ID,
    intervalMs: config.notificationWorkerIntervalMs,
  });

  return () => {
    stopped = true;
    clearInterval(timer);
    logger.info("Notification worker stopped", { workerId: WORKER_ID });
  };
}

export async function getWorkerStats(): Promise<{
  pending: number;
  processing: number;
  failed: number;
}> {
  const rows = await db
    .select({
      status: notificationJobs.status,
      cnt: sql<number>`count(*)::int`,
    })
    .from(notificationJobs)
    .where(
      or(
        eq(notificationJobs.status, "pending"),
        eq(notificationJobs.status, "processing"),
        eq(notificationJobs.status, "failed")
      )
    )
    .groupBy(notificationJobs.status);

  const stats = { pending: 0, processing: 0, failed: 0 };
  for (const row of rows) {
    if (row.status === "pending") stats.pending = row.cnt;
    if (row.status === "processing") stats.processing = row.cnt;
    if (row.status === "failed") stats.failed = row.cnt;
  }
  return stats;
}
