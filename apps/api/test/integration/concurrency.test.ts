import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { eq } from "drizzle-orm";
import { checkDatabaseHealth, db } from "../../src/db/client";
import {
  householdMembers,
  households,
  inventoryItems,
  inventoryMovements,
  users,
} from "../../src/db/schema/index";
import { inventoryService } from "../../src/modules/inventory/service";
import { invitationService } from "../../src/modules/invitations/service";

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
});
