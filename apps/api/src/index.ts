import { createApp } from "./app";
import { config } from "./config/env";
import { closeDatabase } from "./db/client";
import { logger } from "./lib/logger";
import { startNotificationWorker } from "./workers/notification-worker";

const app = createApp();
const stopWorker = startNotificationWorker();

app.listen(config.apiPort, () => {
  logger.info("HomeStock API server listening", {
    port: config.apiPort,
    nodeEnv: config.nodeEnv,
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
  await app.stop();
  await closeDatabase();
  process.exit(0);
}

process.on("SIGINT", () => void shutdown("SIGINT"));
process.on("SIGTERM", () => void shutdown("SIGTERM"));
