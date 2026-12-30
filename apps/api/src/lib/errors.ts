import type { ApiErrorDetail, ErrorCode } from "@homestock/shared";

export class AppError extends Error {
  public readonly statusCode: number;
  public readonly code: ErrorCode;
  public readonly details: ApiErrorDetail[];

  constructor(
    code: ErrorCode,
    message: string,
    statusCode: number,
    details: ApiErrorDetail[] = []
  ) {
    super(message);
    this.name = "AppError";
    this.code = code;
    this.statusCode = statusCode;
    this.details = details;
  }

  static validation(message: string, details: ApiErrorDetail[] = []): AppError {
    return new AppError("VALIDATION_ERROR", message, 400, details);
  }

  static unauthorized(message = "Authentication required"): AppError {
    return new AppError("AUTHENTICATION_REQUIRED", message, 401);
  }

  static invalidCredentials(): AppError {
    return new AppError("INVALID_CREDENTIALS", "Invalid email or password", 401);
  }

  static forbidden(message = "You do not have permission to perform this action"): AppError {
    return new AppError("FORBIDDEN", message, 403);
  }

  static notFound(message = "Resource not found"): AppError {
    return new AppError("RESOURCE_NOT_FOUND", message, 404);
  }

  static conflict(message: string): AppError {
    return new AppError("RESOURCE_CONFLICT", message, 409);
  }

  static rateLimited(message = "Too many requests, please try again later"): AppError {
    return new AppError("RATE_LIMIT_EXCEEDED", message, 429);
  }

  static internal(message = "An unexpected error occurred"): AppError {
    return new AppError("INTERNAL_SERVER_ERROR", message, 500);
  }
}

export function isPgErrorCode(error: unknown, code: string): boolean {
  if (!error || typeof error !== "object") return false;
  const err = error as { code?: unknown; cause?: { code?: unknown } };
  return err.code === code || err.cause?.code === code;
}

/**
 * Redacts Drizzle query parameters, connection URI credentials, bearer/API tokens,
 * and inline secrets from error strings before logging or forwarding externally (SA-03).
 */
export function sanitizeErrorMessage(error: unknown, maxLength = 500): string {
  const raw = error instanceof Error ? error.message : String(error);
  const redacted = raw
    .replace(/\nparams:[\s\S]*$/i, "\nparams: [REDACTED]")
    .replace(/([a-z][a-z0-9+.-]*:\/\/[^:\s/]+:)[^@\s]+@/gi, "$1[REDACTED]@")
    .replace(/Bearer\s+[A-Za-z0-9._~+/=-]+/gi, "Bearer [REDACTED]")
    .replace(/\bre_[A-Za-z0-9_]{8,}\b/g, "re_[REDACTED]")
    .replace(
      /\b(password|token|secret|api[-_]?key|authorization)\s*[:=]\s*["']?[^\s"',;]+/gi,
      "$1=[REDACTED]"
    );
  return redacted.slice(0, maxLength);
}

/**
 * Maps internal worker error strings to safe tenant-facing categories so
 * SQL text, table names, or hostnames never leak via /worker-status (SA-03).
 */
export function classifyWorkerError(rawError: string | null): string | null {
  if (!rawError) return null;
  const lower = rawError.toLowerCase();
  if (lower.includes("recovered from expired worker lock")) {
    return "recovered_stale_lock";
  }
  if (lower.includes("timeout") || lower.includes("abort")) {
    return "delivery_timeout";
  }
  if (
    lower.includes("connect") ||
    lower.includes("econn") ||
    lower.includes("redis") ||
    lower.includes("terminating connection")
  ) {
    return "transient_connection_error";
  }
  return "delivery_failed";
}
