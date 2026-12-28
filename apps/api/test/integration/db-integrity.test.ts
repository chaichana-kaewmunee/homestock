import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { and, eq } from "drizzle-orm";
import { checkDatabaseHealth, db } from "../../src/db/client";
import {
  categories,
  householdMembers,
  households,
  inventoryItems,
  inventoryMovements,
  notifications,
  notificationJobs,
  sessions,
  shoppingListItems,
  users,
} from "../../src/db/schema/index";
import { dashboardService } from "../../src/modules/dashboard/service";
import { notificationService } from "../../src/modules/notifications/service";
import { shoppingListService } from "../../src/modules/shopping-list/service";
import { authService } from "../../src/modules/auth/service";
import { escapeLikePattern, inventoryService } from "../../src/modules/inventory/service";
import { authorizationService } from "../../src/security/authorization";
import {
  pruneExpiredRecords,
  recoverStuckJobs,
} from "../../src/workers/notification-worker";

const dbAvailable = await checkDatabaseHealth();

describe.skipIf(!dbAvailable)("PostgreSQL Integrity & Constraints", () => {
  const suffix = `${Date.now()}-${Math.floor(Math.random() * 10000)}`;
  let userId = "";
  let householdAId = "";
  let householdBId = "";
  let categoryBId = "";
  let itemAId = "";

  beforeAll(async () => {
    const [u] = await db
      .insert(users)
      .values({
        name: "Integrity Tester",
        email: `integrity-${suffix}@test.local`,
        passwordHash: await Bun.password.hash("TestPass1!", { algorithm: "argon2id" }),
      })
      .returning();
    userId = u!.id;

    const [ha] = await db
      .insert(households)
      .values({ name: `Household A ${suffix}`, createdBy: userId })
      .returning();
    householdAId = ha!.id;

    await db.insert(householdMembers).values({
      householdId: householdAId,
      userId,
      role: "owner",
    });

    const [hb] = await db
      .insert(households)
      .values({ name: `Household B ${suffix}`, createdBy: userId })
      .returning();
    householdBId = hb!.id;

    const [cb] = await db
      .insert(categories)
      .values({ householdId: householdBId, name: `CatB-${suffix}` })
      .returning();
    categoryBId = cb!.id;

    const [ia] = await db
      .insert(inventoryItems)
      .values({
        householdId: householdAId,
        name: `Milk-${suffix}`,
        quantity: "5.000",
        unit: "L",
      })
      .returning();
    itemAId = ia!.id;
  });

  afterAll(async () => {
    if (householdAId) await db.delete(households).where(eq(households.id, householdAId));
    if (householdBId) await db.delete(households).where(eq(households.id, householdBId));
    if (userId) await db.delete(users).where(eq(users.id, userId));
  });

  it("rejects cross-household category reference via composite FK", async () => {
    await expect(
      (async () => {
        await db.insert(inventoryItems).values({
          householdId: householdAId,
          categoryId: categoryBId,
          name: "Cross-tenant item",
          quantity: "1.000",
          unit: "pcs",
        });
      })()
    ).rejects.toThrow();
  });

  it("rejects cross-household shopping list link via composite FK", async () => {
    await expect(
      (async () => {
        await db.insert(shoppingListItems).values({
          householdId: householdBId,
          inventoryItemId: itemAId,
          name: "Cross-tenant link",
          quantity: "1.000",
          unit: "pcs",
        });
      })()
    ).rejects.toThrow();
  });

  it("rejects negative inventory quantity via CHECK constraint", async () => {
    await expect(
      (async () => {
        await db.insert(inventoryItems).values({
          householdId: householdAId,
          name: "Negative item",
          quantity: "-1.000",
          unit: "pcs",
        });
      })()
    ).rejects.toThrow();
  });

  it("rejects purchase_date after expiry_date via CHECK constraint", async () => {
    await expect(
      (async () => {
        await db.insert(inventoryItems).values({
          householdId: householdAId,
          name: "Invalid dates",
          quantity: "1.000",
          unit: "pcs",
          purchaseDate: "2026-09-10",
          expiryDate: "2026-09-01",
        });
      })()
    ).rejects.toThrow();
  });

  it("enforces inventory_movements math invariant (after = before + change)", async () => {
    await expect(
      (async () => {
        await db.insert(inventoryMovements).values({
          householdId: householdAId,
          inventoryItemId: itemAId,
          actorUserId: userId,
          movementType: "adjustment",
          quantityBefore: "5.000",
          quantityChange: "-2.000",
          quantityAfter: "4.000", // intentionally wrong
        });
      })()
    ).rejects.toThrow();
  });

  it("enforces notification idempotency_key uniqueness", async () => {
    const key = `idem-${suffix}`;
    await db.insert(notifications).values({
      householdId: householdAId,
      inventoryItemId: itemAId,
      type: "expiring_soon",
      title: "First",
      message: "First alert",
      idempotencyKey: key,
    });
    await expect(
      (async () => {
        await db.insert(notifications).values({
          householdId: householdAId,
          inventoryItemId: itemAId,
          type: "expiring_soon",
          title: "Duplicate",
          message: "Duplicate alert",
          idempotencyKey: key,
        });
      })()
    ).rejects.toThrow();
  });

  it("rolls back transaction cleanly on failure (no partial write)", async () => {
    await expect(
      db.transaction(async (tx) => {
        await tx.insert(inventoryMovements).values({
          householdId: householdAId,
          inventoryItemId: itemAId,
          actorUserId: userId,
          movementType: "increase",
          quantityBefore: "5.000",
          quantityChange: "1.000",
          quantityAfter: "6.000",
          reason: "rollback-test",
        });
        throw new Error("Simulated failure");
      })
    ).rejects.toThrow("Simulated failure");

    const rows = await db
      .select()
      .from(inventoryMovements)
      .where(
        and(
          eq(inventoryMovements.inventoryItemId, itemAId),
          eq(inventoryMovements.reason, "rollback-test")
        )
      );
    expect(rows.length).toBe(0);
  });

  it("persists and revokes sessions accurately", async () => {
    const [sess] = await db
      .insert(sessions)
      .values({
        userId,
        tokenHash: `hash-${suffix}`,
        expiresAt: new Date(Date.now() + 60_000),
      })
      .returning();

    await db
      .update(sessions)
      .set({ revokedAt: new Date() })
      .where(eq(sessions.id, sess!.id));

    const [reloaded] = await db
      .select()
      .from(sessions)
      .where(eq(sessions.id, sess!.id))
      .limit(1);
    expect(reloaded?.revokedAt).not.toBeNull();
  });

  it("BUG-01: filters expiryStatus and lowStockOnly accurately in PostgreSQL SQL", async () => {
    const yesterday = new Date(Date.now() - 86_400_000).toISOString().slice(0, 10);
    await db.insert(inventoryItems).values({
      householdId: householdAId,
      name: `Expired-Low-${suffix}`,
      quantity: "1.000",
      unit: "pcs",
      lowStockThreshold: "2.000",
      expiryDate: yesterday,
    });

    const expiredRes = await inventoryService.list(householdAId, userId, {
      page: 1,
      pageSize: 10,
      expiryStatus: "expired",
      sortBy: "expiryDate",
      sortDir: "asc",
    });
    expect(expiredRes.total).toBe(1);
    expect(expiredRes.items[0]?.name).toBe(`Expired-Low-${suffix}`);

    const lowRes = await inventoryService.list(householdAId, userId, {
      page: 1,
      pageSize: 10,
      lowStockOnly: true,
      sortBy: "name",
      sortDir: "asc",
    });
    expect(lowRes.total).toBe(1);
    expect(lowRes.items[0]?.isLowStock).toBe(true);
  });

  it("AUD-SEC-05: escapes ILIKE wildcards (%, _, \\) safely in search and location filters", async () => {
    expect(escapeLikePattern("100%_test\\a")).toBe("100\\%\\_test\\\\a");

    await db.insert(inventoryItems).values([
      {
        householdId: householdAId,
        name: `100% Juice-${suffix}`,
        quantity: "2.000",
        unit: "bottle",
        location: "Shelf_1",
      },
      {
        householdId: householdAId,
        name: `1000g Rice-${suffix}`,
        quantity: "2.000",
        unit: "bag",
        location: "ShelfX1",
      },
    ]);

    const searchRes = await inventoryService.list(householdAId, userId, {
      page: 1,
      pageSize: 20,
      search: "100%",
      sortBy: "name",
      sortDir: "asc",
    });
    expect(searchRes.items.map((i) => i.name)).toEqual([`100% Juice-${suffix}`]);

    const locRes = await inventoryService.list(householdAId, userId, {
      page: 1,
      pageSize: 20,
      location: "Shelf_1",
      sortBy: "name",
      sortDir: "asc",
    });
    expect(locRes.items.map((i) => i.name)).toEqual([`100% Juice-${suffix}`]);
  });

  it("AUD-BUG-03: aggregates dashboard summary accurately in PostgreSQL SQL", async () => {
    const summary = await dashboardService.getSummary(householdAId, userId);
    expect(summary.totalInventory).toBeGreaterThanOrEqual(3);
    expect(summary.expiredItems).toBe(1);
    expect(summary.lowStock).toBe(1);
  });

  it("AUD-BUG-04: denies membership lookup when user is deactivated", async () => {
    const [inactiveUser] = await db
      .insert(users)
      .values({
        name: "Inactive User",
        email: `inactive-${suffix}@example.com`,
        passwordHash: "hash",
        isActive: false,
      })
      .returning();

    await db.insert(householdMembers).values({
      householdId: householdAId,
      userId: inactiveUser!.id,
      role: "member",
    });

    const membership = await authorizationService.getMembership(
      householdAId,
      inactiveUser!.id
    );
    expect(membership).toBeNull();
  });

  it("AUD-INFO-01: prunes expired sessions and old completed notification jobs", async () => {
    const oldDate = new Date(Date.now() - 40 * 24 * 60 * 60 * 1000);
    const [oldSession] = await db
      .insert(sessions)
      .values({
        userId,
        tokenHash: `expired-prune-${suffix}`,
        expiresAt: oldDate,
      })
      .returning();

    const [oldJob] = await db
      .insert(notificationJobs)
      .values({
        householdId: householdAId,
        jobType: "deliver:low_stock",
        status: "completed",
        scheduledAt: oldDate,
        attempts: 1,
        maxAttempts: 3,
        updatedAt: oldDate,
      })
      .returning();

    const agedNotifDate = new Date(Date.now() - 95 * 24 * 60 * 60 * 1000);
    const [agedNotif] = await db
      .insert(notifications)
      .values({
        householdId: householdAId,
        type: "low_stock",
        title: "Aged 95d alert",
        message: "Should be pruned by 90d retention",
        idempotencyKey: `aged-prune-${suffix}`,
        createdAt: agedNotifDate,
      })
      .returning();

    // DR-01: aged expired alert for an active (unarchived) item MUST be preserved
    // so its DB-level idempotency key keeps preventing duplicate expired alerts past 90 days.
    const [agedActiveExpiredNotif] = await db
      .insert(notifications)
      .values({
        householdId: householdAId,
        inventoryItemId: itemAId,
        type: "expired",
        title: "Aged 95d expired alert",
        message: "Must remain to preserve idempotency key",
        idempotencyKey: `aged-expired-keep-${suffix}`,
        createdAt: agedNotifDate,
      })
      .returning();

    const pruned = await pruneExpiredRecords();
    expect(pruned.deletedSessions).toBeGreaterThanOrEqual(1);
    expect(pruned.deletedJobs).toBeGreaterThanOrEqual(1);
    expect(pruned.deletedNotifications).toBeGreaterThanOrEqual(1);

    const remainingSessions = await db
      .select()
      .from(sessions)
      .where(eq(sessions.id, oldSession!.id));
    const remainingJobs = await db
      .select()
      .from(notificationJobs)
      .where(eq(notificationJobs.id, oldJob!.id));
    const remainingAgedNotifs = await db
      .select()
      .from(notifications)
      .where(eq(notifications.id, agedNotif!.id));
    const remainingExpiredKeep = await db
      .select()
      .from(notifications)
      .where(eq(notifications.id, agedActiveExpiredNotif!.id));

    expect(remainingSessions.length).toBe(0);
    expect(remainingJobs.length).toBe(0);
    expect(remainingAgedNotifs.length).toBe(0);
    expect(remainingExpiredKeep.length).toBe(1);
  });

  it("AUD-SEC-04: performs dummy Argon2id verification on unknown email login", async () => {
    const start = performance.now();
    await expect(
      authService.login(
        { email: `nonexistent-${suffix}@example.com`, password: "WrongPassword1!" },
        { ipAddress: "127.0.0.1", userAgent: "bun-test" }
      )
    ).rejects.toThrow("Invalid email or password");
    const elapsedMs = performance.now() - start;
    // Argon2id verification takes significantly longer than a fast DB lookup (<5ms)
    expect(elapsedMs).toBeGreaterThan(50);
  });

  it("tracks per-user notification read state independently without affecting other members", async () => {
    const [memberB] = await db
      .insert(users)
      .values({
        name: "Reader B",
        email: `reader-b-${suffix}@example.com`,
        passwordHash: "hash",
        isActive: true,
      })
      .returning();

    await db.insert(householdMembers).values({
      householdId: householdAId,
      userId: memberB!.id,
      role: "member",
    });

    const [notif] = await db
      .insert(notifications)
      .values({
        householdId: householdAId,
        type: "low_stock",
        title: `Per-user alert ${suffix}`,
        message: "Only User A reads this first",
        idempotencyKey: `per-user-${suffix}`,
      })
      .returning();

    // User A marks the notification read twice (idempotent)
    await notificationService.markRead(householdAId, notif!.id, userId);
    const repeatRead = await notificationService.markRead(
      householdAId,
      notif!.id,
      userId
    );
    expect(repeatRead.isRead).toBe(true);

    // User A sees it as read; User B still sees it as unread
    const listA = await notificationService.list(householdAId, userId, 1, 20);
    const listB = await notificationService.list(householdAId, memberB!.id, 1, 20);
    expect(listA.items.find((n) => n.id === notif!.id)?.isRead).toBe(true);
    expect(listB.items.find((n) => n.id === notif!.id)?.isRead).toBe(false);

    // Dashboard unread count matches per user
    const dashB = await dashboardService.getSummary(householdAId, memberB!.id);
    expect(dashB.unreadNotifications).toBeGreaterThanOrEqual(1);

    // User B calls markAllRead and now sees 0 unread
    const marked = await notificationService.markAllRead(householdAId, memberB!.id);
    expect(marked).toBeGreaterThanOrEqual(1);
    const dashBAfter = await dashboardService.getSummary(householdAId, memberB!.id);
    expect(dashBAfter.unreadNotifications).toBe(0);
  });

  it("DEF-05, DEF-06 & DEF-11: blocks quantity overflow, mismatched movement sign, and archived-item PATCH, and populates linked shopping inventoryItemName", async () => {
    const meta = { ipAddress: "127.0.0.1", userAgent: "bun-test" };
    const created = await inventoryService.create(
      householdAId,
      userId,
      {
        name: `GuardItem-${suffix}`,
        location: "Pantry",
        quantity: 999_999_990,
        unit: "g",
        lowStockThreshold: 0,
      },
      meta
    );

    // Overflowing NUMERIC(12,3) max (999,999,999) rejects with 400 AppError instead of 500 PG overflow
    await expect(
      inventoryService.adjustQuantity(
        householdAId,
        created.id,
        userId,
        { movementType: "increase", quantityChange: 25 },
        meta
      )
    ).rejects.toThrow("exceeds maximum allowed limit");

    // Service-level movement sign enforcement
    await expect(
      inventoryService.adjustQuantity(
        householdAId,
        created.id,
        userId,
        { movementType: "increase", quantityChange: -1 },
        meta
      )
    ).rejects.toThrow("requires a positive quantityChange");

    // Linked shopping item returns real inventoryItemName on create and update
    const shopCreated = await shoppingListService.create(householdAId, userId, {
      name: "Restock GuardItem",
      inventoryItemId: created.id,
      quantity: 2,
      unit: "g",
    });
    expect(shopCreated.inventoryItemName).toBe(created.name);

    const shopUpdated = await shoppingListService.update(
      householdAId,
      shopCreated.id,
      userId,
      { status: "purchased" }
    );
    expect(shopUpdated.inventoryItemName).toBe(created.name);

    // Archiving prevents PATCH updates until restored
    await inventoryService.archive(householdAId, created.id, userId, meta);
    await expect(
      inventoryService.update(
        householdAId,
        created.id,
        userId,
        { name: "Mutated While Archived" },
        meta
      )
    ).rejects.toThrow("Active inventory item not found");

    await inventoryService.restore(householdAId, created.id, userId, meta);
    const updatedAfterRestore = await inventoryService.update(
      householdAId,
      created.id,
      userId,
      { name: `Restored-${suffix}` },
      meta
    );
    expect(updatedAfterRestore.name).toBe(`Restored-${suffix}`);
  });

  it("CW-20, CW-22 & recoverStuckJobs: filters expiryFrom/expiryTo, blocks case-insensitive duplicate categories, and recovers expired worker locks", async () => {
    // CW-20: expiryFrom / expiryTo range filter
    await db.insert(inventoryItems).values([
      {
        householdId: householdAId,
        name: `RangeIn-${suffix}`,
        quantity: "1.000",
        unit: "pcs",
        expiryDate: "2027-03-15",
      },
      {
        householdId: householdAId,
        name: `RangeOut-${suffix}`,
        quantity: "1.000",
        unit: "pcs",
        expiryDate: "2027-04-02",
      },
    ]);

    const marchOnly = await inventoryService.list(householdAId, userId, {
      page: 1,
      pageSize: 20,
      expiryFrom: "2027-03-01",
      expiryTo: "2027-03-31",
      sortBy: "expiryDate",
      sortDir: "asc",
    });
    expect(marchOnly.items.map((i) => i.name)).toEqual([`RangeIn-${suffix}`]);

    // CW-22: case-insensitive category uniqueness
    await db.insert(categories).values({
      householdId: householdAId,
      name: `Dairy-${suffix}`,
    });
    await expect(
      (async () => {
        await db.insert(categories).values({
          householdId: householdAId,
          name: `dairy-${suffix}`,
        });
      })()
    ).rejects.toThrow();

    // recoverStuckJobs: job stuck in 'processing' past lock timeout resets to 'pending'
    const staleLock = new Date(Date.now() - 10 * 60 * 1000);
    const [stuck] = await db
      .insert(notificationJobs)
      .values({
        householdId: householdAId,
        jobType: "deliver:expired",
        status: "processing",
        scheduledAt: staleLock,
        lockedAt: staleLock,
        lockedBy: "dead-worker",
        attempts: 1,
        maxAttempts: 5,
      })
      .returning();

    const recoveredCount = await recoverStuckJobs();
    expect(recoveredCount).toBeGreaterThanOrEqual(1);

    const [reloadedJob] = await db
      .select()
      .from(notificationJobs)
      .where(eq(notificationJobs.id, stuck!.id))
      .limit(1);
    expect(reloadedJob?.status).toBe("pending");
    expect(reloadedJob?.lockedAt).toBeNull();
    expect(reloadedJob?.lockedBy).toBeNull();
  });
});
