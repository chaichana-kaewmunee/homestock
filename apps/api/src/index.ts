import { createApp } from "./app";
import { config } from "./config/env";
import { closeDatabase } from "./db/client";
import { logger } from "./lib/logger";
import { distributedRateLimiter } from "./security/rate-limiter";
import { wsHub } from "./websocket/hub";
import { startNotificationWorker } from "./workers/notification-worker";

const app = createApp();

if (config.redisUrl) {
  let connected = false;
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    try {
      await distributedRateLimiter.connect(config.redisUrl);
      await wsHub.attachRedis(config.redisUrl);
      connected = true;
      logger.info("Redis multi-instance adapters connected", { attempt });
      break;
    } catch (err: unknown) {
      logger.warn("Redis connection attempt failed", {
        attempt,
        error: err instanceof Error ? err.message : String(err),
      });
      if (attempt < 3) {
        await new Promise((resolve) => setTimeout(resolve, 1000));
      }
    }
  }
  if (!connected) {
    logger.warn("Proceeding with single-instance in-memory fallback until Redis is reachable");
  }
}

const stopWorker = startNotificationWorker();

app.listen(config.apiPort, () => {
  logger.info("HomeStock API server listening", {
    port: config.apiPort,
    nodeEnv: config.nodeEnv,
    redisEnabled: Boolean(config.redisUrl),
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
  stopWorker();
  await wsHub.detachRedis();
  await distributedRateLimiter.close();
  await app.stop();
  await closeDatabase();
  process.exit(0);
}

process.on("SIGINT", () => void shutdown("SIGINT"));
process.on("SIGTERM", () => void shutdown("SIGTERM"));
