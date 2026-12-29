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

export function toApiV1Path(path: string): string {
  if (path.startsWith("/api/v1/") || path === "/api/v1") return path;
  if (path.startsWith("/api/")) return `/api/v1/${path.slice(5)}`;
  return path;
}

export function resolveApiUrl(path: string): string {
  const versioned = toApiV1Path(path);
  const rawBase =
    typeof import.meta !== "undefined" && import.meta.env?.VITE_API_URL
      ? String(import.meta.env.VITE_API_URL).trim()
      : "";
  if (!rawBase) return versioned;
  return `${rawBase.replace(/\/+$/, "")}${versioned}`;
}

export async function downloadCsv(path: string, filename: string): Promise<void> {
  const response = await fetch(resolveApiUrl(path), {
    method: "GET",
    headers: { "X-Requested-With": "XMLHttpRequest" },
    credentials: "include",
  });
  if (!response.ok) {
    throw new ApiClientError(
      response.status,
      "INTERNAL_SERVER_ERROR",
      response.statusText || "Export failed"
    );
  }
  const blob = await response.blob();
  const objectUrl = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = objectUrl;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(objectUrl);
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

  const response = await fetch(resolveApiUrl(path), {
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
