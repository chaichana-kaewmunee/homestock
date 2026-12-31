import { createHmac } from "node:crypto";
import { config } from "../config/env";
import { sanitizeErrorMessage } from "./errors";
import { logger } from "./logger";

export interface ErrorReportEvent {
  source: "api" | "worker";
  message: string;
  requestId?: string;
  method?: string;
  path?: string;
  context?: Record<string, string | number | boolean | null>;
}

const REPORT_TIMEOUT_MS = 3000;

/**
 * Sends a structured, secret-free error event to an external observability /
 * error-tracking webhook (e.g. Sentry relay, Slack/PagerDuty bridge, OTel collector)
 * when `ERROR_REPORTING_WEBHOOK_URL` is configured (CW-26).
 *
 * Always non-blocking and swallows network failures so error reporting can never
 * break API responses or crash the worker.
 */
export async function reportError(event: ErrorReportEvent): Promise<boolean> {
  const url = config.errorReportingWebhookUrl;
  if (!url) return false;

  const payload = {
    service: "homestock-api",
    environment: config.nodeEnv,
    timestamp: new Date().toISOString(),
    source: event.source,
    message: sanitizeErrorMessage(event.message, 1000),
    ...(event.requestId ? { requestId: event.requestId } : {}),
    ...(event.method ? { method: event.method } : {}),
    ...(event.path ? { path: event.path } : {}),
    ...(event.context ? { context: event.context } : {}),
  };

  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), REPORT_TIMEOUT_MS);
    try {
      const rawBody = JSON.stringify(payload);
      const headers: Record<string, string> = {
        "Content-Type": "application/json",
      };
      if (config.webhookSigningSecret) {
        const timestamp = String(Math.floor(Date.now() / 1000));
        const sig = createHmac("sha256", config.webhookSigningSecret)
          .update(`${timestamp}.${rawBody}`)
          .digest("hex");
        headers["X-HomeStock-Timestamp"] = timestamp;
        headers["X-HomeStock-Signature"] = `sha256=${sig}`;
      }
      const res = await fetch(url, {
        method: "POST",
        headers,
        body: rawBody,
        signal: controller.signal,
      });
      if (!res.ok) {
        logger.warn("Error reporting webhook returned non-2xx", {
          status: res.status,
          source: event.source,
        });
        return false;
      }
      return true;
    } finally {
      clearTimeout(timeout);
    }
  } catch (err: unknown) {
    logger.warn("Error reporting webhook delivery failed", {
      source: event.source,
      error: sanitizeErrorMessage(err),
    });
    return false;
  }
}
