import { config } from "./config/env";
import { closeDatabase } from "./db/client";
import { sanitizeErrorMessage } from "./lib/errors";
import { logger } from "./lib/logger";
import { reportError } from "./lib/observability";
import { wsHub } from "./websocket/hub";
import { startNotificationWorker } from "./workers/notification-worker";

/**
 * Dedicated background worker entrypoint (CW-12).
 * Runs notification scanning, job delivery, and retention pruning in a separate
 * container/process from the HTTP/WebSocket API server.
 */
let redisReconnectTimer: ReturnType<typeof setInterval> | null = null;
let redisConnecting = false;

async function connectWorkerRedis(redisUrl: string): Promise<boolean> {
  if (redisConnecting) return false;
  redisConnecting = true;
  try {
    await wsHub.attachRedis(redisUrl);
    logger.info("Worker Redis publisher attached");
    return true;
  } catch (err: unknown) {
    const message = sanitizeErrorMessage(err);
    await wsHub.detachRedis().catch(() => {});
    logger.warn("Worker Redis connection attempt failed", { error: message });
    return false;
  } finally {
    redisConnecting = false;
  }
}

if (config.redisUrl) {
  const redisUrl = config.redisUrl;
  const connected = await connectWorkerRedis(redisUrl);
  if (!connected) {
    if (config.requireRedis) {
      logger.error("REQUIRE_REDIS=true and Redis is unreachable; aborting worker startup");
      await reportError({
        source: "worker",
        message: "Worker Redis startup failed",
      });
      process.exit(1);
    }
    logger.warn("Worker starting without Redis WS fanout; scheduling reconnect");
    redisReconnectTimer = setInterval(async () => {
      const ok = await connectWorkerRedis(redisUrl);
      if (ok && redisReconnectTimer) {
        clearInterval(redisReconnectTimer);
        redisReconnectTimer = null;
      }
    }, 15_000);
  }
}

const stopWorker = startNotificationWorker();

let shuttingDown = false;
async function shutdown(signal: string): Promise<void> {
  if (shuttingDown) return;
  shuttingDown = true;
  logger.info(`Worker received ${signal}, shutting down gracefully...`);
  if (redisReconnectTimer) {
    clearInterval(redisReconnectTimer);
    redisReconnectTimer = null;
  }
  stopWorker();
  await wsHub.detachRedis().catch(() => {});
  await closeDatabase();
  process.exit(0);
}

process.on("SIGINT", () => void shutdown("SIGINT"));
process.on("SIGTERM", () => void shutdown("SIGTERM"));
