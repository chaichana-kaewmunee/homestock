import type {
  ApiErrorDetail,
  ApiErrorResponse,
  ApiSuccessResponse,
  ErrorCode,
  PaginationMeta,
} from "@homestock/shared";

export function ok<T>(data: T, meta: null = null): ApiSuccessResponse<T, null> {
  return {
    success: true,
    data,
    meta,
  };
}

export function okPaged<T>(
  data: T,
  page: number,
  pageSize: number,
  total: number
): ApiSuccessResponse<T, PaginationMeta> {
  return {
    success: true,
    data,
    meta: {
      page,
      pageSize,
      total,
      totalPages: Math.max(1, Math.ceil(total / pageSize)),
    },
  };
}

export function fail(
  code: ErrorCode,
  message: string,
  details: ApiErrorDetail[] = []
): ApiErrorResponse {
  return {
    success: false,
    error: {
      code,
      message,
      details,
    },
  };
}
