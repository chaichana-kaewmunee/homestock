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

/**
 * Verifies required schema objects from the latest migrations exist so /ready
 * fails closed (503) during schema drift instead of serving 500s on login (SA-01, AUD-01).
 */
export async function checkSchemaReadiness(): Promise<boolean> {
  try {
    const [row] = await sqlClient<Array<{ ready: boolean }>>`
      SELECT (
        to_regclass('public.email_verification_tokens') IS NOT NULL
        AND EXISTS (
          SELECT 1
          FROM information_schema.columns
          WHERE table_schema = 'public'
            AND table_name = 'users'
            AND column_name = 'email_verified_at'
        )
        AND to_regclass('public.users_email_lower_unique') IS NOT NULL
        AND EXISTS (
          SELECT 1
          FROM pg_constraint
          WHERE conname = 'users_email_normalized_chk'
        )
      ) AS ready
    `;
    return Boolean(row?.ready);
  } catch {
    return false;
  }
}

export async function closeDatabase(): Promise<void> {
  await sqlClient.end({ timeout: 5 });
}
