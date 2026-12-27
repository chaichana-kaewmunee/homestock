import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { config } from "../config/env";
import * as schema from "./schema/index";

export const sqlClient = postgres(config.databaseUrl, {
  max: 15,
  idle_timeout: 20,
  connect_timeout: 10,
});

export const db = drizzle(sqlClient, { schema });

export type Database = typeof db;

export async function checkDatabaseHealth(): Promise<boolean> {
  try {
    await sqlClient`SELECT 1`;
    return true;
  } catch {
    return false;
  }
}

export async function closeDatabase(): Promise<void> {
  await sqlClient.end({ timeout: 5 });
}
