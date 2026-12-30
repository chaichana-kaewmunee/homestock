import { createApp } from "./app";
import { config } from "./config/env";
import { closeDatabase } from "./db/client";
import { sanitizeErrorMessage } from "./lib/errors";
import { logger } from "./lib/logger";
import { distributedRateLimiter } from "./security/rate-limiter";
import { wsHub } from "./websocket/hub";
import { wsTicketStore } from "./websocket/tickets";
import { startNotificationWorker } from "./workers/notification-worker";

const app = createApp();
let redisReconnectTimer: ReturnType<typeof setInterval> | null = null;
let redisConnecting = false;

async function connectRedisOnce(redisUrl: string): Promise<boolean> {
  if (redisConnecting) return false;
  redisConnecting = true;
  try {
    await distributedRateLimiter.connect(redisUrl);
    await wsHub.attachRedis(redisUrl);
    await wsTicketStore.connect(redisUrl);
    logger.info("Redis multi-instance adapters connected");
    return true;
  } catch (err: unknown) {
    await wsTicketStore.close().catch(() => {});
    await wsHub.detachRedis().catch(() => {});
    await distributedRateLimiter.close().catch(() => {});
    logger.warn("Redis connection attempt failed", {
      error: sanitizeErrorMessage(err),
    });
    return false;
  } finally {
    redisConnecting = false;
  }
}

if (config.redisUrl) {
  const redisUrl = config.redisUrl;
  let connected = false;
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    connected = await connectRedisOnce(redisUrl);
    if (connected) break;
    if (attempt < 3) {
      await new Promise((resolve) => setTimeout(resolve, 1000));
    }
  }

  // Keep retrying in the background if Redis was unavailable at startup
  if (!connected) {
    if (config.requireRedis) {
      logger.error("REQUIRE_REDIS=true and Redis is unreachable; aborting startup");
      process.exit(1);
    }
    logger.warn("Proceeding with in-memory fallback; scheduling Redis reconnect");
    redisReconnectTimer = setInterval(async () => {
      const ok = await connectRedisOnce(redisUrl);
      if (ok && redisReconnectTimer) {
        clearInterval(redisReconnectTimer);
        redisReconnectTimer = null;
      }
    }, 15_000);
  }
} else if (config.isProduction) {
  logger.error(
    "Production API started without REDIS_URL; running in single-instance in-memory mode. Set REDIS_URL and REQUIRE_REDIS=true for multi-instance production."
  );
}

const stopWorker = startNotificationWorker();

app.listen({ port: config.apiPort, hostname: "0.0.0.0" }, () => {
  logger.info("HomeStock API server listening", {
    port: config.apiPort,
    nodeEnv: config.nodeEnv,
    redisEnabled: Boolean(config.redisUrl),
    redisRequired: config.requireRedis,
    ...(config.enableOpenapi
      ? { openapi: `http://localhost:${config.apiPort}/openapi` }
      : {}),
  });
});

let shuttingDown = false;
async function shutdown(signal: string): Promise<void> {
  if (shuttingDown) return;
  shuttingDown = true;
  logger.info(`Received ${signal}, shutting down gracefully...`);
  if (redisReconnectTimer) {
    clearInterval(redisReconnectTimer);
    redisReconnectTimer = null;
  }
  stopWorker();
  await wsTicketStore.close();
  await wsHub.detachRedis();
  await distributedRateLimiter.close();
  await app.stop();
  await closeDatabase();
  process.exit(0);
}

process.on("SIGINT", () => void shutdown("SIGINT"));
process.on("SIGTERM", () => void shutdown("SIGTERM"));
