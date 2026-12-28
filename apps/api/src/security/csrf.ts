import { config } from "../config/env";
import { AppError } from "../lib/errors";

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

export function validateOrigin(originHeader: string | null): boolean {
  if (!originHeader) {
    // Allow non-browser requests (e.g. curl, integration tests without Origin)
    // unless stricter policy is explicitly required for WebSocket upgrade.
    return true;
  }
  return config.corsOrigins.includes(originHeader);
}

export function assertCsrfOrigin(request: Request): void {
  if (SAFE_METHODS.has(request.method.toUpperCase())) {
    return;
  }

  const origin = request.headers.get("origin");
  if (origin) {
    if (!config.corsOrigins.includes(origin)) {
      throw new AppError(
        "CSRF_VALIDATION_FAILED",
        "Cross-origin request rejected",
        403
      );
    }
    return;
  }

  // State-changing requests missing Origin must carry the custom CSRF header
  // consistently across development, test, staging, and production (DEF-11).
  const xRequestedWith = request.headers.get("x-requested-with");
  if (xRequestedWith !== "XMLHttpRequest") {
    throw new AppError(
      "CSRF_VALIDATION_FAILED",
      "Missing Origin or CSRF verification header",
      403
    );
  }
}

export function assertWebSocketOrigin(request: Request): boolean {
  const origin = request.headers.get("origin");
  if (!origin) return !config.isProduction;
  return config.corsOrigins.includes(origin);
}
