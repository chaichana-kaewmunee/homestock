import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { and, eq } from "drizzle-orm";
import { checkDatabaseHealth, db } from "../../src/db/client";
import {
  householdMembers,
  households,
  idempotencyKeys,
  inventoryItems,
  inventoryMovements,
  notificationPreferences,
  notifications,
  users,
} from "../../src/db/schema/index";
import { AppError } from "../../src/lib/errors";
import { withIdempotency } from "../../src/lib/idempotency";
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
      // After Winner demotes Loser to 'member', serialized Loser re-reads their fresh role
      // ('member') inside the transaction and is rejected with 403 FORBIDDEN (DEF-01).
      expect((firstRejected!.reason as AppError).statusCode).toBe(403);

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
      // After Winner removes Loser from household_members, serialized Loser re-reads their
      // membership inside the transaction and is rejected with 404 NOT FOUND (DEF-01),
      // while concurrent self-leave of 2 owners rejects the last remaining owner with 409.
      expect((firstRejectedRem!.reason as AppError).statusCode).toBe(404);

      const selfLeaveResults = await Promise.allSettled([
        householdService.removeMember(hh!.id, o1!.id, o1!.id, meta),
        householdService.removeMember(hh!.id, o2!.id, o2!.id, meta),
      ]);
      // Whichever owner remained in the household cannot self-leave as last owner (409)
      const codes = selfLeaveResults
        .filter((r): r is PromiseRejectedResult => r.status === "rejected")
        .map((r) => (r.reason as AppError).statusCode);
      expect(codes).toContain(409);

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

  it("DEF-01: blocks TOCTOU privilege persistence when an Owner removes an Admin concurrently with Admin mutating a Member", async () => {
    const hash = await Bun.password.hash("TestPass1!", { algorithm: "argon2id" });
    const insertedUsers = await db
      .insert(users)
      .values([
        { name: "TOCTOU Owner", email: `toctou-o-${suffix}@test.local`, passwordHash: hash },
        { name: "TOCTOU Admin", email: `toctou-a-${suffix}@test.local`, passwordHash: hash },
        { name: "TOCTOU Member", email: `toctou-m-${suffix}@test.local`, passwordHash: hash },
      ])
      .returning();
    const owner = insertedUsers[0];
    const admin = insertedUsers[1];
    const member = insertedUsers[2];
    if (!owner || !admin || !member) throw new Error("Failed to seed TOCTOU users");

    const [hh] = await db
      .insert(households)
      .values({ name: `TOCTOU Home ${suffix}`, createdBy: owner.id })
      .returning();
    if (!hh) throw new Error("Failed to seed TOCTOU household");

    try {
      await db.insert(householdMembers).values([
        { householdId: hh.id, userId: owner.id, role: "owner" },
        { householdId: hh.id, userId: admin.id, role: "admin" },
        { householdId: hh.id, userId: member.id, role: "member" },
      ]);

      const meta = { ipAddress: "127.0.0.1", userAgent: "bun-test" };

      // Hold row lock briefly so both mutations queue on `SELECT ... FROM households FOR UPDATE`
      // in deterministic order: Owner evicting Admin first, Admin promoting Member second.
      let releaseBarrier!: () => void;
      const barrierTxDone = new Promise<void>((resolveTxDone) => {
        void (async () => {
          await db.transaction(async (tx) => {
            await tx
              .select({ id: households.id })
              .from(households)
              .where(eq(households.id, hh.id))
              .for("update");
            await new Promise<void>((r) => {
              releaseBarrier = r;
            });
          });
          resolveTxDone();
        })();
      });

      while (!releaseBarrier) {
        await new Promise((r) => setTimeout(r, 10));
      }

      const ownerEvictsAdmin = householdService.removeMember(
        hh.id,
        owner.id,
        admin.id,
        meta
      );
      await new Promise((r) => setTimeout(r, 30));
      const adminPromotesMember = householdService.updateMemberRole(
        hh.id,
        admin.id,
        member.id,
        "admin",
        meta
      );
      await new Promise((r) => setTimeout(r, 30));

      const settledPromise = Promise.allSettled([
        ownerEvictsAdmin,
        adminPromotesMember,
      ]);
      releaseBarrier();
      await barrierTxDone;

      const [ownerRes, adminRes] = await settledPromise;
      expect(ownerRes.status).toBe("fulfilled");
      expect(adminRes.status).toBe("rejected");
      if (adminRes.status === "rejected") {
        expect(adminRes.reason).toBeInstanceOf(AppError);
        expect((adminRes.reason as AppError).statusCode).toBe(404);
      }

      const [memberRow] = await db
        .select()
        .from(householdMembers)
        .where(
          and(
            eq(householdMembers.householdId, hh.id),
            eq(householdMembers.userId, member.id)
          )
        );
      expect(memberRow?.role).toBe("member");
    } finally {
      await db.delete(households).where(eq(households.id, hh.id));
      await db.delete(users).where(eq(users.id, owner.id));
      await db.delete(users).where(eq(users.id, admin.id));
      await db.delete(users).where(eq(users.id, member.id));
    }
  });

  it(
    "DEF-04: fires expiring_soon strictly once per milestone (expiringSoonDays, 7, 3, 1, 0) and expired strictly once per expiryDate across multi-instance workers and restarts",
    async () => {
      const hash = "prehashed-not-used-for-login";
    const [activeOwner, disabledMember] = await db
      .insert(users)
      .values([
        { name: "Milestone Owner", email: `ms-owner-${suffix}@test.local`, passwordHash: hash, isActive: true },
        { name: "Disabled Member", email: `ms-dis-${suffix}@test.local`, passwordHash: hash, isActive: false },
      ])
      .returning();
    if (!activeOwner || !disabledMember) throw new Error("Failed to seed milestone users");

    const [hhCustom] = await db
      .insert(households)
      .values({
        name: `Milestone10 ${suffix}`,
        timezone: "UTC",
        expiringSoonDays: 10,
        createdBy: activeOwner.id,
      })
      .returning();
    const [hhOverlap7] = await db
      .insert(households)
      .values({
        name: `Milestone7 ${suffix}`,
        timezone: "UTC",
        expiringSoonDays: 7,
        createdBy: activeOwner.id,
      })
      .returning();
    if (!hhCustom || !hhOverlap7) throw new Error("Failed to seed milestone households");

    try {
      await db.insert(householdMembers).values([
        { householdId: hhCustom.id, userId: activeOwner.id, role: "owner" },
        { householdId: hhCustom.id, userId: disabledMember.id, role: "member" },
        { householdId: hhOverlap7.id, userId: activeOwner.id, role: "owner" },
      ]);

      const [item10] = await db
        .insert(inventoryItems)
        .values({
          householdId: hhCustom.id,
          name: "Custom 10d Milk",
          location: "Fridge",
          quantity: "2.000",
          unit: "L",
          lowStockThreshold: "0.000",
          expiryDate: "2026-08-20",
        })
        .returning();
      const [item7] = await db
        .insert(inventoryItems)
        .values({
          householdId: hhOverlap7.id,
          name: "Overlap 7d Butter",
          location: "Fridge",
          quantity: "2.000",
          unit: "pack",
          lowStockThreshold: "0.000",
          expiryDate: "2026-08-20",
        })
        .returning();
      if (!item10 || !item7) throw new Error("Failed to seed milestone items");

      const countFor = async (targetItemId: string) => {
        const rows = await db
          .select()
          .from(notifications)
          .where(eq(notifications.inventoryItemId, targetItemId));
        return rows;
      };

      // 15 days before expiry -> normal -> 0 notifications
      await generateHouseholdNotifications(new Date("2026-08-05T09:00:00Z"));
      expect((await countFor(item10.id)).length).toBe(0);

      // 10 days before expiry -> custom expiringSoonDays=10 milestone under 5 concurrent workers -> strictly 1
      await Promise.all(
        Array.from({ length: 5 }, () =>
          generateHouseholdNotifications(new Date("2026-08-10T09:00:00Z"))
        )
      );
      expect((await countFor(item10.id)).length).toBe(1);

      // 9 and 8 days before expiry (intermediate days / worker restarts) -> still 1 (no daily spam!)
      await generateHouseholdNotifications(new Date("2026-08-11T09:00:00Z"));
      await generateHouseholdNotifications(new Date("2026-08-12T09:00:00Z"));
      expect((await countFor(item10.id)).length).toBe(1);

      // 7 days before expiry -> 7d milestone fires once for item10 (total 2) and once for overlapping item7 (total 1)
      await Promise.all(
        Array.from({ length: 4 }, () =>
          generateHouseholdNotifications(new Date("2026-08-13T09:00:00Z"))
        )
      );
      expect((await countFor(item10.id)).length).toBe(2);
      expect((await countFor(item7.id)).length).toBe(1);

      // 5 days before expiry -> no duplicate
      await generateHouseholdNotifications(new Date("2026-08-15T09:00:00Z"));
      expect((await countFor(item10.id)).length).toBe(2);

      // 3d, 2d (skip), 1d, 0d milestones -> +3 notifications (total 5 expiring_soon)
      await generateHouseholdNotifications(new Date("2026-08-17T09:00:00Z"));
      await generateHouseholdNotifications(new Date("2026-08-18T09:00:00Z"));
      await generateHouseholdNotifications(new Date("2026-08-19T09:00:00Z"));
      await generateHouseholdNotifications(new Date("2026-08-20T09:00:00Z"));
      expect((await countFor(item10.id)).length).toBe(5);

      // Post-expiry (-1d under 5 concurrent workers, then -2d and -5d) -> strictly 1 expired notification total!
      await Promise.all(
        Array.from({ length: 5 }, () =>
          generateHouseholdNotifications(new Date("2026-08-21T09:00:00Z"))
        )
      );
      await generateHouseholdNotifications(new Date("2026-08-22T09:00:00Z"));
      await generateHouseholdNotifications(new Date("2026-08-25T09:00:00Z"));

      const finalNotifs = await countFor(item10.id);
      expect(finalNotifs.filter((n) => n.type === "expiring_soon").length).toBe(5);
      expect(finalNotifs.filter((n) => n.type === "expired").length).toBe(1);

      // Disabled user with default prefs must not generate notifications when active owner opts out
      await db.insert(notificationPreferences).values({
        householdId: hhCustom.id,
        userId: activeOwner.id,
        expiringSoonEnabled: false,
        expiredEnabled: false,
        lowStockEnabled: false,
      });
      const [mutedItem] = await db
        .insert(inventoryItems)
        .values({
          householdId: hhCustom.id,
          name: "Disabled Check Item",
          location: "Pantry",
          quantity: "1.000",
          unit: "pcs",
          expiryDate: "2026-08-19",
        })
        .returning();
      if (!mutedItem) throw new Error("Failed to seed mutedItem");
      await generateHouseholdNotifications(new Date("2026-08-21T09:00:00Z"));
      expect((await countFor(mutedItem.id)).length).toBe(0);
    } finally {
      await db.delete(households).where(eq(households.id, hhCustom.id));
      await db.delete(households).where(eq(households.id, hhOverlap7.id));
      await db.delete(users).where(eq(users.id, activeOwner.id));
      await db.delete(users).where(eq(users.id, disabledMember.id));
    }
  },
  15_000
  );

  it(
    "CR-01: claim-first withIdempotency prevents double deduction under 5 concurrent requests and reclaims expired keys",
    async () => {
      const [idemItem] = await db
        .insert(inventoryItems)
        .values({
          householdId,
          name: `IdemConcurrent-${suffix}`,
          location: "Pantry",
          quantity: "10.000",
          unit: "pcs",
          lowStockThreshold: "0.000",
        })
        .returning();
      if (!idemItem) throw new Error("Failed to seed idemItem");

      const key = `concurrent-consume-${suffix}`;
      const makeReq = () =>
        new Request(
          `http://localhost:3001/api/households/${householdId}/inventory/${idemItem.id}/consume`,
          {
            method: "POST",
            headers: { "Idempotency-Key": key },
          }
        );

      const results = await Promise.allSettled(
        Array.from({ length: 5 }, () =>
          withIdempotency({
            request: makeReq(),
            householdId,
            userId: ownerId,
            payload: { quantity: 2 },
            statusCode: 200,
            execute: () =>
              inventoryService.adjustQuantity(
                householdId,
                idemItem.id,
                ownerId,
                {
                  movementType: "consumption",
                  quantityChange: -2,
                  reason: "Concurrent idempotency test",
                },
                { ipAddress: "127.0.0.1", userAgent: "bun-test" }
              ),
          })
        )
      );

      const fulfilled = results.filter((r) => r.status === "fulfilled");
      const rejected = results.filter((r) => r.status === "rejected");
      expect(fulfilled.length).toBeGreaterThanOrEqual(1);
      for (const r of rejected) {
        expect(r.reason).toBeInstanceOf(AppError);
        expect((r.reason as AppError).statusCode).toBe(409);
      }

      // Database state MUST reflect strictly ONE deduction (10 - 2 = 8)
      const [afterConcurrent] = await db
        .select({ quantity: inventoryItems.quantity })
        .from(inventoryItems)
        .where(eq(inventoryItems.id, idemItem.id))
        .limit(1);
      expect(Number(afterConcurrent?.quantity)).toBe(8);

      const consumeMovements = await db
        .select()
        .from(inventoryMovements)
        .where(
          and(
            eq(inventoryMovements.inventoryItemId, idemItem.id),
            eq(inventoryMovements.movementType, "consumption")
          )
        );
      expect(consumeMovements.length).toBe(1);

      // Simulate key expiry BEFORE periodic 6h prune sweep -> reusing the same key must succeed cleanly
      await db
        .update(idempotencyKeys)
        .set({ expiresAt: new Date(Date.now() - 60_000) })
        .where(
          and(
            eq(idempotencyKeys.householdId, householdId),
            eq(idempotencyKeys.userId, ownerId),
            eq(idempotencyKeys.idempotencyKey, key)
          )
        );

      const reused = await withIdempotency({
        request: makeReq(),
        householdId,
        userId: ownerId,
        payload: { quantity: 2 },
        statusCode: 200,
        execute: () =>
          inventoryService.adjustQuantity(
            householdId,
            idemItem.id,
            ownerId,
            {
              movementType: "consumption",
              quantityChange: -2,
              reason: "Expired key reuse test",
            },
            { ipAddress: "127.0.0.1", userAgent: "bun-test" }
          ),
      });
      expect(reused.replayed).toBe(false);
      expect(reused.statusCode).toBe(200);

      const [afterReuse] = await db
        .select({ quantity: inventoryItems.quantity })
        .from(inventoryItems)
        .where(eq(inventoryItems.id, idemItem.id))
        .limit(1);
      expect(Number(afterReuse?.quantity)).toBe(6);

      await db.delete(idempotencyKeys).where(eq(idempotencyKeys.idempotencyKey, key));
      await db.delete(inventoryItems).where(eq(inventoryItems.id, idemItem.id));
    },
    15_000
  );
});
