import type {
  ApiErrorDetail,
  ApiResponse,
  ErrorCode,
  PaginationMeta,
} from "@homestock/shared";

export class ApiClientError extends Error {
  public readonly status: number;
  public readonly code: ErrorCode;
  public readonly details: ApiErrorDetail[];

  constructor(
    status: number,
    code: ErrorCode,
    message: string,
    details: ApiErrorDetail[] = []
  ) {
    super(message);
    this.name = "ApiClientError";
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export function createIdempotencyKey(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `${Date.now()}-${Math.random().toString(36).slice(2)}-${Math.random().toString(36).slice(2)}`;
}

export async function apiRequest<T, M = PaginationMeta | null>(
  path: string,
  options: RequestInit & { idempotencyKey?: string } = {}
): Promise<{ data: T; meta: M }> {
  const { idempotencyKey, ...fetchOptions } = options;
  const headers = new Headers(fetchOptions.headers);
  if (fetchOptions.body && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }
  if (idempotencyKey) {
    headers.set("Idempotency-Key", idempotencyKey);
  }
  headers.set("X-Requested-With", "XMLHttpRequest");

  const response = await fetch(path, {
    ...fetchOptions,
    headers,
    credentials: "include",
  });

  const payload = (await response.json().catch(() => null)) as ApiResponse<
    T,
    M
  > | null;

  if (!response.ok || !payload?.success) {
    const err =
      payload && !payload.success
        ? payload.error
        : {
            code: "INTERNAL_SERVER_ERROR" as ErrorCode,
            message: response.statusText || "Request failed",
            details: [],
          };
    throw new ApiClientError(response.status, err.code, err.message, err.details);
  }

  return { data: payload.data, meta: payload.meta };
}
