import { eq, and } from "drizzle-orm";
import { closeDatabase, db } from "../client";
import { sanitizeErrorMessage } from "../../lib/errors";
import { assertSafeSeedEnvironment, resolveSeedPassword } from "./guard";
import {
  categories,
  householdMembers,
  households,
  inventoryItems,
  inventoryMovements,
  shoppingListItems,
  users,
} from "../schema/index";

async function seed(): Promise<void> {
  assertSafeSeedEnvironment();
  const demoEmail = "demo@homestock.local";
  const existingUsers = await db
    .select()
    .from(users)
    .where(eq(users.email, demoEmail))
    .limit(1);

  let userId: string;
  if (existingUsers[0]) {
    userId = existingUsers[0].id;
  } else {
    const { password, source } = resolveSeedPassword();
    const passwordHash = await Bun.password.hash(password, {
      algorithm: "argon2id",
    });
    console.log(
      `Created demo user password from ${source === "env" ? "SEED_DEMO_PASSWORD" : "ephemeral CSPRNG value (not logged)"}.`
    );
    const [created] = await db
      .insert(users)
      .values({
        name: "Demo Owner",
        email: demoEmail,
        passwordHash,
      })
      .returning({ id: users.id });
    if (!created) throw new Error("Failed to create demo user");
    userId = created.id;
  }

  const existingHouseholds = await db
    .select({ id: households.id })
    .from(households)
    .innerJoin(
      householdMembers,
      and(
        eq(householdMembers.householdId, households.id),
        eq(householdMembers.userId, userId)
      )
    )
    .limit(1);

  if (existingHouseholds[0]) {
    console.log("Seed data already exists; skipping.");
    return;
  }

  await db.transaction(async (tx) => {
    const [household] = await tx
      .insert(households)
      .values({
        name: "Bangkok Family Home",
        timezone: "Asia/Bangkok",
        expiringSoonDays: 7,
        createdBy: userId,
      })
      .returning();
    if (!household) throw new Error("Failed to create demo household");

    await tx.insert(householdMembers).values({
      householdId: household.id,
      userId,
      role: "owner",
    });

    const [dairy, produce, pantry] = await tx
      .insert(categories)
      .values([
        { householdId: household.id, name: "Dairy", color: "#0ea5e9", icon: "milk" },
        { householdId: household.id, name: "Produce", color: "#10b981", icon: "leaf" },
        { householdId: household.id, name: "Pantry", color: "#f59e0b", icon: "package" },
      ])
      .returning();

    const addDays = (days: number): string => {
      const d = new Date(Date.now() + days * 86_400_000);
      return d.toISOString().slice(0, 10);
    };

    const items = await tx
      .insert(inventoryItems)
      .values([
        {
          householdId: household.id,
          categoryId: dairy?.id ?? null,
          name: "Fresh Milk",
          location: "Fridge",
          quantity: "1.000",
          unit: "L",
          lowStockThreshold: "1.000",
          purchaseDate: addDays(-5),
          expiryDate: addDays(2),
          createdBy: userId,
        },
        {
          householdId: household.id,
          categoryId: produce?.id ?? null,
          name: "Baby Spinach",
          location: "Fridge",
          quantity: "2.000",
          unit: "packs",
          lowStockThreshold: "1.000",
          purchaseDate: addDays(-7),
          expiryDate: addDays(-1),
          createdBy: userId,
        },
        {
          householdId: household.id,
          categoryId: pantry?.id ?? null,
          name: "Jasmine Rice",
          location: "Pantry",
          quantity: "5.000",
          unit: "kg",
          lowStockThreshold: "2.000",
          purchaseDate: addDays(-14),
          expiryDate: addDays(180),
          createdBy: userId,
        },
      ])
      .returning();

    for (const item of items) {
      await tx.insert(inventoryMovements).values({
        householdId: household.id,
        inventoryItemId: item.id,
        actorUserId: userId,
        movementType: "initial_stock",
        quantityBefore: "0.000",
        quantityChange: item.quantity,
        quantityAfter: item.quantity,
        reason: "Initial seed stock",
      });
    }

    await tx.insert(shoppingListItems).values({
      householdId: household.id,
      inventoryItemId: items[0]?.id ?? null,
      name: "Fresh Milk",
      quantity: "2.000",
      unit: "L",
      status: "pending",
      createdBy: userId,
    });
  });

  console.log("Seed completed successfully for demo@homestock.local (password not logged).");
}

seed()
  .catch((err: unknown) => {
    console.error("Seed failed:", sanitizeErrorMessage(err));
    process.exitCode = 1;
  })
  .finally(async () => {
    await closeDatabase();
  });
