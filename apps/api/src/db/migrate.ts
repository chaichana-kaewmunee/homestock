import { migrate } from "drizzle-orm/postgres-js/migrator";
import { join } from "node:path";
import { closeDatabase, db, sqlClient } from "./client";
import { sanitizeErrorMessage } from "../lib/errors";

// Dedicated advisory lock pair for migration serialization across replicas (SA-01)
const MIGRATION_LOCK_CLASS = 849201;
const MIGRATION_LOCK_KEY = 2;

async function runMigrations(): Promise<void> {
  const migrationsFolder = join(import.meta.dir, "migrations");
  const reserved = await sqlClient.reserve();
  try {
    await reserved`SELECT pg_advisory_lock(${MIGRATION_LOCK_CLASS}, ${MIGRATION_LOCK_KEY})`;
    try {
      console.log(`Applying migrations from ${migrationsFolder}...`);
      await migrate(db, { migrationsFolder });
      console.log("Migrations applied successfully.");
    } finally {
      await reserved`SELECT pg_advisory_unlock(${MIGRATION_LOCK_CLASS}, ${MIGRATION_LOCK_KEY})`.catch(
        () => {}
      );
    }
  } finally {
    reserved.release();
  }
}

runMigrations()
  .catch((err: unknown) => {
    console.error("Migration failed:", sanitizeErrorMessage(err));
    process.exitCode = 1;
  })
  .finally(async () => {
    await closeDatabase();
  });
