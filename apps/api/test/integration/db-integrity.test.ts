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
  sessions,
  shoppingListItems,
  users,
} from "../../src/db/schema/index";
import { inventoryService } from "../../src/modules/inventory/service";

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
});
