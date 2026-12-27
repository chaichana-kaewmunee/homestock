import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { and, eq } from "drizzle-orm";
import { checkDatabaseHealth, db } from "../../src/db/client";
import {
  householdMembers,
  households,
  inventoryItems,
  inventoryMovements,
  notificationPreferences,
  notifications,
  users,
} from "../../src/db/schema/index";
import { AppError } from "../../src/lib/errors";
import { householdService } from "../../src/modules/households/service";
import { inventoryService } from "../../src/modules/inventory/service";
import { invitationService } from "../../src/modules/invitations/service";
import { generateHouseholdNotifications } from "../../src/workers/notification-worker";

const dbAvailable = await checkDatabaseHealth();

describe.skipIf(!dbAvailable)("Concurrency & Race Conditions", () => {
  const suffix = `${Date.now()}-${Math.floor(Math.random() * 10000)}`;
  let ownerId = "";
  let inviteeId = "";
  let inviteeEmail = "";
  let householdId = "";
  let itemId = "";

  beforeAll(async () => {
    const hash = await Bun.password.hash("TestPass1!", { algorithm: "argon2id" });
    const [owner] = await db
      .insert(users)
      .values({
        name: "Owner Concurrent",
        email: `owner-c-${suffix}@test.local`,
        passwordHash: hash,
      })
      .returning();
    ownerId = owner!.id;

    inviteeEmail = `invitee-c-${suffix}@test.local`;
    const [invitee] = await db
      .insert(users)
      .values({
        name: "Invitee Concurrent",
        email: inviteeEmail,
        passwordHash: hash,
      })
      .returning();
    inviteeId = invitee!.id;

    const [hh] = await db
      .insert(households)
      .values({ name: `Concurrent Home ${suffix}`, createdBy: ownerId })
      .returning();
    householdId = hh!.id;

    await db.insert(householdMembers).values({
      householdId,
      userId: ownerId,
      role: "owner",
    });

    const created = await inventoryService.create(
      householdId,
      ownerId,
      {
        name: "Sparkling Water",
        location: "Fridge",
        quantity: 5,
        unit: "bottles",
        lowStockThreshold: 1,
      },
      { ipAddress: "127.0.0.1", userAgent: "bun-test" }
    );
    itemId = created.id;
  });

  afterAll(async () => {
    if (householdId) await db.delete(households).where(eq(households.id, householdId));
    if (ownerId) await db.delete(users).where(eq(users.id, ownerId));
    if (inviteeId) await db.delete(users).where(eq(users.id, inviteeId));
  });

  it("prevents negative stock under 10 concurrent deductions of 1 from stock 5", async () => {
    const attempts = Array.from({ length: 10 }, () =>
      inventoryService.adjustQuantity(
        householdId,
        itemId,
        ownerId,
        { movementType: "consumption", quantityChange: -1, reason: "race-test" },
        { ipAddress: "127.0.0.1", userAgent: "bun-test" }
      )
    );

    const results = await Promise.allSettled(attempts);
    const fulfilled = results.filter((r) => r.status === "fulfilled").length;
    const rejected = results.filter((r) => r.status === "rejected").length;

    expect(fulfilled).toBe(5);
    expect(rejected).toBe(5);

    const [item] = await db
      .select()
      .from(inventoryItems)
      .where(eq(inventoryItems.id, itemId))
      .limit(1);
    expect(Number(item?.quantity)).toBe(0);

    const movements = await db
      .select()
      .from(inventoryMovements)
      .where(eq(inventoryMovements.inventoryItemId, itemId));
    // 1 initial_stock + 5 successful deductions
    expect(movements.length).toBe(6);
  });

  it("allows exactly one concurrent acceptance of a single-use invitation", async () => {
    const { inviteToken } = await invitationService.create(
      householdId,
      ownerId,
      { invitedEmail: inviteeEmail, role: "member", expiresInDays: 1 },
      { ipAddress: "127.0.0.1", userAgent: "bun-test" }
    );

    const attempts = Array.from({ length: 5 }, () =>
      invitationService.accept(
        inviteToken,
        { id: inviteeId, email: inviteeEmail },
        { ipAddress: "127.0.0.1", userAgent: "bun-test" }
      )
    );

    const results = await Promise.allSettled(attempts);
    const fulfilled = results.filter((r) => r.status === "fulfilled").length;
    const rejected = results.filter((r) => r.status === "rejected").length;

    expect(fulfilled).toBe(1);
    expect(rejected).toBe(4);
  });

  it("AUD-BUG-01: prevents write-skew orphan household when 2 owners concurrently demote each other", async () => {
    const hash = await Bun.password.hash("TestPass1!", { algorithm: "argon2id" });
    const [o1, o2] = await db
      .insert(users)
      .values([
        { name: "Co-Owner 1", email: `co1-${suffix}@test.local`, passwordHash: hash },
        { name: "Co-Owner 2", email: `co2-${suffix}@test.local`, passwordHash: hash },
      ])
      .returning();
    const [hh] = await db
      .insert(households)
      .values({ name: `DualOwnerDemote ${suffix}`, createdBy: o1!.id })
      .returning();

    try {
      await db.insert(householdMembers).values([
        { householdId: hh!.id, userId: o1!.id, role: "owner" },
        { householdId: hh!.id, userId: o2!.id, role: "owner" },
      ]);

      const meta = { ipAddress: "127.0.0.1", userAgent: "bun-test" };
      const results = await Promise.allSettled([
        householdService.updateMemberRole(hh!.id, o1!.id, o2!.id, "member", meta),
        householdService.updateMemberRole(hh!.id, o2!.id, o1!.id, "member", meta),
      ]);

      const fulfilled = results.filter((r) => r.status === "fulfilled");
      const rejected = results.filter(
        (r): r is PromiseRejectedResult => r.status === "rejected"
      );

      expect(fulfilled.length).toBe(1);
      expect(rejected.length).toBe(1);
      const firstRejected = rejected[0];
      expect(firstRejected).toBeDefined();
      expect(firstRejected?.reason).toBeInstanceOf(AppError);
      expect((firstRejected!.reason as AppError).statusCode).toBe(409);

      const remainingOwners = await db
        .select()
        .from(householdMembers)
        .where(
          and(
            eq(householdMembers.householdId, hh!.id),
            eq(householdMembers.role, "owner")
          )
        );
      expect(remainingOwners.length).toBe(1);
    } finally {
      await db.delete(households).where(eq(households.id, hh!.id));
      await db.delete(users).where(eq(users.id, o1!.id));
      await db.delete(users).where(eq(users.id, o2!.id));
    }
  });

  it("AUD-BUG-01: prevents write-skew orphan household when 2 owners concurrently remove each other", async () => {
    const hash = await Bun.password.hash("TestPass1!", { algorithm: "argon2id" });
    const [o1, o2] = await db
      .insert(users)
      .values([
        { name: "Rem-Owner 1", email: `ro1-${suffix}@test.local`, passwordHash: hash },
        { name: "Rem-Owner 2", email: `ro2-${suffix}@test.local`, passwordHash: hash },
      ])
      .returning();
    const [hh] = await db
      .insert(households)
      .values({ name: `DualOwnerRemove ${suffix}`, createdBy: o1!.id })
      .returning();

    try {
      await db.insert(householdMembers).values([
        { householdId: hh!.id, userId: o1!.id, role: "owner" },
        { householdId: hh!.id, userId: o2!.id, role: "owner" },
      ]);

      const meta = { ipAddress: "127.0.0.1", userAgent: "bun-test" };
      const results = await Promise.allSettled([
        householdService.removeMember(hh!.id, o1!.id, o2!.id, meta),
        householdService.removeMember(hh!.id, o2!.id, o1!.id, meta),
      ]);

      const fulfilled = results.filter((r) => r.status === "fulfilled");
      const rejected = results.filter(
        (r): r is PromiseRejectedResult => r.status === "rejected"
      );

      expect(fulfilled.length).toBe(1);
      expect(rejected.length).toBe(1);
      const firstRejectedRem = rejected[0];
      expect(firstRejectedRem).toBeDefined();
      expect(firstRejectedRem?.reason).toBeInstanceOf(AppError);
      expect((firstRejectedRem!.reason as AppError).statusCode).toBe(409);

      const remainingOwners = await db
        .select()
        .from(householdMembers)
        .where(
          and(
            eq(householdMembers.householdId, hh!.id),
            eq(householdMembers.role, "owner")
          )
        );
      expect(remainingOwners.length).toBe(1);
    } finally {
      await db.delete(households).where(eq(households.id, hh!.id));
      await db.delete(users).where(eq(users.id, o1!.id));
      await db.delete(users).where(eq(users.id, o2!.id));
    }
  });

  it("AUD-BUG-02: one member disabling notifications does not silence other members with default (missing) preferences row", async () => {
    const hash = await Bun.password.hash("TestPass1!", { algorithm: "argon2id" });
    const [uDefault, uOptOut] = await db
      .insert(users)
      .values([
        { name: "Default User", email: `np-def-${suffix}@test.local`, passwordHash: hash },
        { name: "OptOut User", email: `np-opt-${suffix}@test.local`, passwordHash: hash },
      ])
      .returning();
    const [hh] = await db
      .insert(households)
      .values({ name: `NotifPrefHome ${suffix}`, timezone: "UTC", createdBy: uDefault!.id })
      .returning();

    try {
      await db.insert(householdMembers).values([
        { householdId: hh!.id, userId: uDefault!.id, role: "owner" },
        { householdId: hh!.id, userId: uOptOut!.id, role: "member" },
      ]);

      // Only uOptOut creates a preferences row and disables EVERYTHING; uDefault has NO row (defaults to true)
      await db.insert(notificationPreferences).values({
        householdId: hh!.id,
        userId: uOptOut!.id,
        expiringSoonEnabled: false,
        expiredEnabled: false,
        lowStockEnabled: false,
      });

      const yesterday = new Date(Date.now() - 86_400_000).toISOString().slice(0, 10);
      const [expiredItem] = await db
        .insert(inventoryItems)
        .values({
          householdId: hh!.id,
          name: "Expired Yogurt",
          location: "Fridge",
          quantity: "1.000",
          unit: "cup",
          lowStockThreshold: "2.000",
          expiryDate: yesterday,
        })
        .returning();

      await generateHouseholdNotifications();

      const generated = await db
        .select()
        .from(notifications)
        .where(
          and(
            eq(notifications.householdId, hh!.id),
            eq(notifications.inventoryItemId, expiredItem!.id)
          )
        );
      // Both 'expired' and 'low_stock' notifications must be generated for uDefault!
      expect(generated.length).toBe(2);

      // Now if uDefault ALSO explicitly disables all preferences, new items generate 0 notifications
      await db.insert(notificationPreferences).values({
        householdId: hh!.id,
        userId: uDefault!.id,
        expiringSoonEnabled: false,
        expiredEnabled: false,
        lowStockEnabled: false,
      });

      const [secondItem] = await db
        .insert(inventoryItems)
        .values({
          householdId: hh!.id,
          name: "Muted Cheese",
          location: "Fridge",
          quantity: "1.000",
          unit: "pack",
          lowStockThreshold: "2.000",
          expiryDate: yesterday,
        })
        .returning();

      await generateHouseholdNotifications();

      const mutedGenerated = await db
        .select()
        .from(notifications)
        .where(
          and(
            eq(notifications.householdId, hh!.id),
            eq(notifications.inventoryItemId, secondItem!.id)
          )
        );
      expect(mutedGenerated.length).toBe(0);
    } finally {
      await db.delete(households).where(eq(households.id, hh!.id));
      await db.delete(users).where(eq(users.id, uDefault!.id));
      await db.delete(users).where(eq(users.id, uOptOut!.id));
    }
  });
});
