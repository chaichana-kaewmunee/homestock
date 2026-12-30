import { generateOpaqueToken } from "../../security/crypto";

const ALLOWED_SEED_ENVS = new Set(["development", "test"]);
const ALLOWED_LOCAL_DB_HOSTS = new Set([
  "localhost",
  "127.0.0.1",
  "::1",
  "[::1]",
  "postgres",
  "postgres-test",
  "db",
]);

/**
 * Fail-closed guard preventing seed scripts from running in production, staging,
 * unset NODE_ENV, or against unexpected remote database hosts (SA-02).
 */
export function assertSafeSeedEnvironment(
  env: NodeJS.ProcessEnv = process.env
): void {
  const nodeEnv = (env.NODE_ENV ?? "").trim();
  if (!ALLOWED_SEED_ENVS.has(nodeEnv)) {
    throw new Error(
      `Refusing to run seed script with NODE_ENV="${nodeEnv || "<unset>"}". Allowed values: development, test.`
    );
  }

  const dbUrlRaw = env.DATABASE_URL ?? "";
  if (dbUrlRaw && env.ALLOW_NON_LOCAL_SEED !== "true") {
    let host = "";
    try {
      host = new URL(dbUrlRaw).hostname.toLowerCase();
    } catch {
      throw new Error("Invalid DATABASE_URL; refusing to run seed script.");
    }
    if (!ALLOWED_LOCAL_DB_HOSTS.has(host)) {
      throw new Error(
        `Refusing to run seed script against non-local host "${host}" without ALLOW_NON_LOCAL_SEED=true.`
      );
    }
  }
}

/**
 * Resolves a seed account password without hardcoding credentials in source (SA-02).
 * Uses SEED_DEMO_PASSWORD if provided and policy-compliant, else generates a CSPRNG password.
 */
export function resolveSeedPassword(env: NodeJS.ProcessEnv = process.env): {
  password: string;
  source: "env" | "generated";
} {
  const configured = env.SEED_DEMO_PASSWORD?.trim();
  if (configured) {
    if (
      configured.length < 8 ||
      !/[a-zA-Z]/.test(configured) ||
      !/\d/.test(configured)
    ) {
      throw new Error(
        "SEED_DEMO_PASSWORD must be at least 8 characters and include a letter and a number."
      );
    }
    return { password: configured, source: "env" };
  }
  return {
    password: `${generateOpaqueToken(12)}a1!`,
    source: "generated",
  };
}
