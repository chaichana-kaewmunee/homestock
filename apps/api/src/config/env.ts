import { z } from "zod";

const envSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  DATABASE_URL: z
    .string()
    .min(1)
    .default("postgresql://homestock:homestock_dev_password@localhost:5432/homestock"),
  TEST_DATABASE_URL: z.string().optional(),
  API_PORT: z.coerce
    .number()
    .int()
    .min(1)
    .max(65535)
    .default(Number(process.env.PORT) || 3001),
  WEB_ORIGIN: z.string().url().default("http://localhost:5173"),
  CORS_ORIGINS: z.string().default("http://localhost:5173"),
  SESSION_SECRET: z
    .string()
    .min(16)
    .default("dev-only-insecure-session-secret-change-in-production"),
  SESSION_MAX_AGE: z.coerce.number().int().min(60).default(604800),
  COOKIE_SECURE: z
    .enum(["true", "false"])
    .optional()
    .transform((v) => (v === undefined ? undefined : v === "true")),
  COOKIE_SAME_SITE: z.enum(["lax", "strict", "none"]).default("lax"),
  COOKIE_NAME: z.string().min(1).default("homestock_session"),
  RATE_LIMIT_WINDOW: z.coerce.number().int().min(1).default(60),
  RATE_LIMIT_MAX: z.coerce.number().int().min(1).default(120),
  AUTH_RATE_LIMIT_MAX: z.coerce.number().int().min(1).default(15),
  EXPIRING_SOON_DAYS: z.coerce.number().int().min(1).max(90).default(7),
  NOTIFICATION_WORKER_ENABLED: z
    .enum(["true", "false"])
    .default("true")
    .transform((v) => v === "true"),
  NOTIFICATION_WORKER_INTERVAL: z.coerce.number().int().min(1000).default(30000),
  NOTIFICATION_MAX_RETRIES: z.coerce.number().int().min(1).max(20).default(5),
  NOTIFICATION_LOCK_TIMEOUT: z.coerce.number().int().min(5000).default(120000),
  LOG_LEVEL: z.enum(["debug", "info", "warn", "error"]).default("info"),
  TRUST_PROXY: z
    .enum(["true", "false"])
    .default("false")
    .transform((v) => v === "true"),
  TRUST_PROXY_HOPS: z.coerce.number().int().min(1).max(10).default(1),
  REDIS_URL: z.string().url().optional(),
  REQUIRE_REDIS: z
    .enum(["true", "false"])
    .default("false")
    .transform((v) => v === "true"),
  ENABLE_OPENAPI: z
    .enum(["true", "false"])
    .optional()
    .transform((v) => (v === undefined ? undefined : v === "true")),
  ERROR_REPORTING_WEBHOOK_URL: z.string().url().optional(),
  MAIL_WEBHOOK_URL: z.string().url().optional(),
  RESEND_API_KEY: z.string().min(10).optional(),
  WEBHOOK_SIGNING_SECRET: z.string().min(16).optional(),
  MAIL_FROM: z.string().min(3).max(255).default("noreply@homestock.local"),
  PASSWORD_RESET_TTL_MINUTES: z.coerce.number().int().min(5).max(120).default(30),
});

export interface AppConfig {
  nodeEnv: "development" | "test" | "production";
  isProduction: boolean;
  isTest: boolean;
  databaseUrl: string;
  apiPort: number;
  webOrigin: string;
  corsOrigins: string[];
  sessionSecret: string;
  sessionMaxAgeSeconds: number;
  cookieSecure: boolean;
  cookieSameSite: "lax" | "strict" | "none";
  cookieName: string;
  rateLimitWindowSeconds: number;
  rateLimitMax: number;
  authRateLimitMax: number;
  expiringSoonDays: number;
  notificationWorkerEnabled: boolean;
  notificationWorkerIntervalMs: number;
  notificationMaxRetries: number;
  notificationLockTimeoutMs: number;
  logLevel: "debug" | "info" | "warn" | "error";
  trustProxy: boolean;
  trustProxyHops: number;
  redisUrl?: string;
  requireRedis: boolean;
  enableOpenapi: boolean;
  errorReportingWebhookUrl?: string;
  mailWebhookUrl?: string;
  resendApiKey?: string;
  webhookSigningSecret?: string;
  mailFrom: string;
  passwordResetTtlMinutes: number;
}

function loadConfig(): AppConfig {
  const parsed = envSchema.safeParse(process.env);
  if (!parsed.success) {
    const details = parsed.error.issues
      .map((i) => `${i.path.join(".")}: ${i.message}`)
      .join("; ");
    throw new Error(`Invalid environment configuration: ${details}`);
  }

  const raw = parsed.data;
  const isProduction = raw.NODE_ENV === "production";
  const isTest = raw.NODE_ENV === "test";

  if (isProduction) {
    if (!process.env.DATABASE_URL) {
      throw new Error("DATABASE_URL is required in production");
    }
    if (
      raw.DATABASE_URL.includes("homestock_dev_password") ||
      raw.DATABASE_URL.includes("homestock_test_password")
    ) {
      throw new Error(
        "Development/test database credentials cannot be used in production"
      );
    }
    if (
      !process.env.SESSION_SECRET ||
      raw.SESSION_SECRET.length < 32 ||
      raw.SESSION_SECRET.includes("dev-only") ||
      raw.SESSION_SECRET.includes("change-me")
    ) {
      throw new Error(
        "SESSION_SECRET must be explicitly set to a strong secret (>= 32 chars) in production"
      );
    }
    if (raw.COOKIE_SECURE === false) {
      throw new Error("COOKIE_SECURE cannot be false in production");
    }
    if (raw.REQUIRE_REDIS && !raw.REDIS_URL) {
      throw new Error(
        "REDIS_URL is required when REQUIRE_REDIS=true in production"
      );
    }
    // AUD-06: Require HTTPS webhooks and HMAC signing secret in production
    for (const [label, value] of [
      ["ERROR_REPORTING_WEBHOOK_URL", raw.ERROR_REPORTING_WEBHOOK_URL],
      ["MAIL_WEBHOOK_URL", raw.MAIL_WEBHOOK_URL],
    ] as const) {
      if (value && new URL(value).protocol !== "https:") {
        throw new Error(`${label} must use https:// in production`);
      }
    }
    if (raw.MAIL_WEBHOOK_URL && !raw.WEBHOOK_SIGNING_SECRET) {
      throw new Error(
        "WEBHOOK_SIGNING_SECRET is required when MAIL_WEBHOOK_URL is set in production"
      );
    }
  }

  const databaseUrl =
    isTest && raw.TEST_DATABASE_URL ? raw.TEST_DATABASE_URL : raw.DATABASE_URL;

  const corsOrigins = raw.CORS_ORIGINS.split(",")
    .map((o) => o.trim())
    .filter((o) => o.length > 0);

  if (!corsOrigins.includes(raw.WEB_ORIGIN)) {
    corsOrigins.push(raw.WEB_ORIGIN);
  }

  // SA-07: Enforce strict HTTPS exact origins (no wildcard, null, or trailing slash) in production
  if (isProduction) {
    for (const origin of corsOrigins) {
      if (origin === "*" || origin.toLowerCase() === "null") {
        throw new Error(
          `Insecure CORS origin "${origin}" is not allowed in production`
        );
      }
      let parsedOrigin: URL;
      try {
        parsedOrigin = new URL(origin);
      } catch {
        throw new Error(`Invalid CORS origin URL "${origin}" in production`);
      }
      if (parsedOrigin.protocol !== "https:") {
        throw new Error(
          `CORS origin "${origin}" must use https:// in production`
        );
      }
      if (parsedOrigin.origin !== origin) {
        throw new Error(
          `CORS origin "${origin}" must be an exact origin without path or trailing slash`
        );
      }
    }
  }

  const platformPort =
    process.env.PORT !== undefined && process.env.PORT.trim() !== ""
      ? Number(process.env.PORT)
      : undefined;
  const apiPort =
    isProduction &&
    platformPort !== undefined &&
    Number.isInteger(platformPort) &&
    platformPort >= 1 &&
    platformPort <= 65535
      ? platformPort
      : raw.API_PORT;

  return {
    nodeEnv: raw.NODE_ENV,
    isProduction,
    isTest,
    databaseUrl,
    apiPort,
    webOrigin: raw.WEB_ORIGIN,
    corsOrigins,
    sessionSecret: raw.SESSION_SECRET,
    sessionMaxAgeSeconds: raw.SESSION_MAX_AGE,
    cookieSecure: raw.COOKIE_SECURE ?? isProduction,
    cookieSameSite: raw.COOKIE_SAME_SITE,
    cookieName: raw.COOKIE_NAME,
    rateLimitWindowSeconds: raw.RATE_LIMIT_WINDOW,
    rateLimitMax: raw.RATE_LIMIT_MAX,
    authRateLimitMax: raw.AUTH_RATE_LIMIT_MAX,
    expiringSoonDays: raw.EXPIRING_SOON_DAYS,
    notificationWorkerEnabled: isTest ? false : raw.NOTIFICATION_WORKER_ENABLED,
    notificationWorkerIntervalMs: raw.NOTIFICATION_WORKER_INTERVAL,
    notificationMaxRetries: raw.NOTIFICATION_MAX_RETRIES,
    notificationLockTimeoutMs: raw.NOTIFICATION_LOCK_TIMEOUT,
    logLevel: raw.LOG_LEVEL,
    trustProxy: raw.TRUST_PROXY,
    trustProxyHops: raw.TRUST_PROXY_HOPS,
    redisUrl: raw.REDIS_URL,
    requireRedis: raw.REQUIRE_REDIS,
    enableOpenapi: raw.ENABLE_OPENAPI ?? !isProduction,
    errorReportingWebhookUrl: raw.ERROR_REPORTING_WEBHOOK_URL,
    mailWebhookUrl: raw.MAIL_WEBHOOK_URL,
    resendApiKey: raw.RESEND_API_KEY,
    webhookSigningSecret: raw.WEBHOOK_SIGNING_SECRET,
    mailFrom: raw.MAIL_FROM,
    passwordResetTtlMinutes: raw.PASSWORD_RESET_TTL_MINUTES,
  };
}

export const config: AppConfig = loadConfig();
