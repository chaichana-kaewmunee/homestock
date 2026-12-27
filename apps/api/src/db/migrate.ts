import { migrate } from "drizzle-orm/postgres-js/migrator";
import { join } from "node:path";
import { closeDatabase, db } from "./client";

async function runMigrations(): Promise<void> {
  const migrationsFolder = join(import.meta.dir, "migrations");
  console.log(`Applying migrations from ${migrationsFolder}...`);
  await migrate(db, { migrationsFolder });
  console.log("Migrations applied successfully.");
}

runMigrations()
  .catch((err: unknown) => {
    console.error("Migration failed:", err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await closeDatabase();
  });
