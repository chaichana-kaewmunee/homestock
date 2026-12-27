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

export async function apiRequest<T, M = PaginationMeta | null>(
  path: string,
  options: RequestInit = {}
): Promise<{ data: T; meta: M }> {
  const headers = new Headers(options.headers);
  if (options.body && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }
  headers.set("X-Requested-With", "XMLHttpRequest");

  const response = await fetch(path, {
    ...options,
    headers,
    credentials: "include",
  });

  const payload = (await response.json().catch(() => null)) as ApiResponse<
    T,
    M
  > | null;

  if (!response.ok || !payload || !payload.success) {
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
