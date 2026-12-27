import { randomUUID } from "node:crypto";
import { and, eq, isNull, lt, or, sql } from "drizzle-orm";
import {
  calculateExpiryStatus,
  EXPIRY_REMINDER_OFFSETS_DAYS,
  getLocalDateString,
  type NotificationType,
} from "@homestock/shared";
import { config } from "../config/env";
import { db } from "../db/client";
import {
  householdMembers,
  households,
  inventoryItems,
  notificationJobs,
  notificationPreferences,
  notifications,
  sessions,
} from "../db/schema/index";
import { logger } from "../lib/logger";
import { wsHub } from "../websocket/hub";

const WORKER_ID = `worker-${randomUUID().slice(0, 8)}`;

export function buildNotificationIdempotencyKey(
  householdId: string,
  itemId: string,
  type: NotificationType,
  localDate: string,
  bucket: string
): string {
  return `${householdId}:${itemId}:${type}:${localDate}:${bucket}`;
}

export async function generateHouseholdNotifications(): Promise<{
  createdNotifications: number;
  createdJobs: number;
}> {
  let createdNotifications = 0;
  let createdJobs = 0;

  const allHouseholds = await db.select().from(households);

  for (const household of allHouseholds) {
    const todayLocal = getLocalDateString(household.timezone);

    // Evaluate preferences across ALL current household members via LEFT JOIN.
    // Members without an explicit notification_preferences row default to true,
    // ensuring one member opting out never silences alerts for unconfigured members.
    const memberPrefs = await db
      .select({
        userId: householdMembers.userId,
        expiringSoonEnabled: notificationPreferences.expiringSoonEnabled,
        expiredEnabled: notificationPreferences.expiredEnabled,
        lowStockEnabled: notificationPreferences.lowStockEnabled,
      })
      .from(householdMembers)
      .leftJoin(
        notificationPreferences,
        and(
          eq(notificationPreferences.householdId, householdMembers.householdId),
          eq(notificationPreferences.userId, householdMembers.userId)
        )
      )
      .where(eq(householdMembers.householdId, household.id));

    const allowExpiringSoon =
      memberPrefs.length > 0 &&
      memberPrefs.some((p) => p.expiringSoonEnabled ?? true);
    const allowExpired =
      memberPrefs.length > 0 &&
      memberPrefs.some((p) => p.expiredEnabled ?? true);
    const allowLowStock =
      memberPrefs.length > 0 &&
      memberPrefs.some((p) => p.lowStockEnabled ?? true);

    const items = await db
      .select()
      .from(inventoryItems)
      .where(
        and(
          eq(inventoryItems.householdId, household.id),
          isNull(inventoryItems.archivedAt)
        )
      );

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
        household.expiringSoonDays
      );

      if (expiry.status === "expired" && allowExpired) {
        alerts.push({
          type: "expired",
          title: `${item.name} has expired`,
          message: `Expired on ${item.expiryDate} (${Math.abs(expiry.daysUntilExpiry ?? 0)} day(s) ago).`,
          bucket: item.expiryDate ?? todayLocal,
        });
      } else if (
        expiry.status === "expiring_soon" &&
        allowExpiringSoon &&
        expiry.daysUntilExpiry !== null
      ) {
        const matchedOffset = EXPIRY_REMINDER_OFFSETS_DAYS.find(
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
            bucket: `offset-${matchedOffset}-${item.expiryDate}`,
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
          bucket: todayLocal,
        });
      }

      for (const alert of alerts) {
        const idempotencyKey = buildNotificationIdempotencyKey(
          household.id,
          item.id,
          alert.type,
          todayLocal,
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
      const message = err instanceof Error ? err.message.slice(0, 500) : "Unknown error";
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
 * Deletes expired/old revoked sessions and old completed/failed notification jobs
 * to prevent unbounded table growth (AUD-INFO-01).
 */
export async function pruneExpiredRecords(now = new Date()): Promise<{
  deletedSessions: number;
  deletedJobs: number;
}> {
  const expiredSessionCutoff = new Date(now.getTime() - 24 * 60 * 60 * 1000);
  const revokedSessionCutoff = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
  const completedJobCutoff = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);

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

  return {
    deletedSessions: deletedSessions.length,
    deletedJobs: deletedJobs.length,
  };
}

export async function runNotificationTick(): Promise<void> {
  const recovered = await recoverStuckJobs();
  const generated = await generateHouseholdNotifications();
  const processed = await processPendingNotificationJobs();

  if (Date.now() - lastPrunedAt >= PRUNE_INTERVAL_MS) {
    lastPrunedAt = Date.now();
    const pruned = await pruneExpiredRecords();
    if (pruned.deletedSessions > 0 || pruned.deletedJobs > 0) {
      logger.info("Retention cleanup completed", pruned);
    }
  }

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
      logger.error("Notification worker tick failed", {
        error: err instanceof Error ? err.message : String(err),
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
