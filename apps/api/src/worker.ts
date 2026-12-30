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
if (config.redisUrl) {
  try {
    await wsHub.attachRedis(config.redisUrl);
    logger.info("Worker Redis publisher attached");
  } catch (err: unknown) {
    const message = sanitizeErrorMessage(err);
    if (config.requireRedis) {
      logger.error("REQUIRE_REDIS=true and Redis is unreachable; aborting worker startup", {
        error: message,
      });
      await reportError({ source: "worker", message: `Worker Redis startup failed: ${message}` });
      process.exit(1);
    }
    logger.warn("Worker starting without Redis WS fanout", { error: message });
  }
}

const stopWorker = startNotificationWorker();

let shuttingDown = false;
async function shutdown(signal: string): Promise<void> {
  if (shuttingDown) return;
  shuttingDown = true;
  logger.info(`Worker received ${signal}, shutting down gracefully...`);
  stopWorker();
  await wsHub.detachRedis().catch(() => {});
  await closeDatabase();
  process.exit(0);
}

process.on("SIGINT", () => void shutdown("SIGINT"));
process.on("SIGTERM", () => void shutdown("SIGTERM"));
