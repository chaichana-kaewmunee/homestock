import postgres from "postgres";

const databaseUrl =
  process.env.TEST_DATABASE_URL ??
  process.env.DATABASE_URL ??
  "postgresql://homestock:homestock_test_password@localhost:55432/homestock_test";

const maxAttempts = Number(process.env.DB_WAIT_ATTEMPTS ?? 30);
const delayMs = Number(process.env.DB_WAIT_DELAY_MS ?? 1000);

async function waitForDatabase(): Promise<void> {
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    const client = postgres(databaseUrl, {
      max: 1,
      connect_timeout: 3,
      idle_timeout: 1,
    });
    try {
      await client`SELECT 1`;
      await client.end({ timeout: 1 });
      console.log(`PostgreSQL is ready (attempt ${attempt}/${maxAttempts}).`);
      return;
    } catch {
      await client.end({ timeout: 1 }).catch(() => {});
      if (attempt === maxAttempts) {
        console.error(
          `PostgreSQL did not become ready after ${maxAttempts} attempts.`
        );
        process.exit(1);
      }
      await new Promise((resolve) => setTimeout(resolve, delayMs));
    }
  }
}

await waitForDatabase();
