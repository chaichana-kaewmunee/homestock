import { defineConfig, devices } from "@playwright/test";

const API_PORT = process.env.E2E_API_PORT ?? "3101";
const WEB_PORT = process.env.E2E_WEB_PORT ?? "5174";
const TEST_DB_URL =
  process.env.TEST_DATABASE_URL ??
  "postgresql://homestock:homestock_test_password@localhost:55432/homestock_test";

export default defineConfig({
  testDir: "./e2e",
  timeout: 60_000,
  fullyParallel: false,
  retries: process.env.CI ? 1 : 0,
  reporter: [["list"], ["html", { open: "never" }]],
  use: {
    baseURL: `http://localhost:${WEB_PORT}`,
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
  projects: [
    {
      name: "chromium",
      use: { ...devices["Desktop Chrome"] },
    },
  ],
  webServer: [
    {
      command: "bun --filter @homestock/api start",
      url: `http://localhost:${API_PORT}/ready`,
      reuseExistingServer: false,
      env: {
        NODE_ENV: "test",
        DATABASE_URL: TEST_DB_URL,
        TEST_DATABASE_URL: TEST_DB_URL,
        API_PORT,
        WEB_ORIGIN: `http://localhost:${WEB_PORT}`,
        CORS_ORIGINS: `http://localhost:${WEB_PORT}`,
        SESSION_SECRET: "e2e-test-session-secret-minimum-32-chars-long",
        COOKIE_SECURE: "false",
        AUTH_RATE_LIMIT_MAX: "100",
        RATE_LIMIT_MAX: "500",
      },
    },
    {
      command: `bun --filter @homestock/web dev -- --port ${WEB_PORT} --strictPort`,
      url: `http://localhost:${WEB_PORT}`,
      reuseExistingServer: false,
      env: {
        VITE_API_PORT: API_PORT,
      },
    },
  ],
});
