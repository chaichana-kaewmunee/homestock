export const DEFAULT_PAGE = 1;
export const DEFAULT_PAGE_SIZE = 20;
export const MAX_PAGE_SIZE = 100;

export const DEFAULT_TIMEZONE = "Asia/Bangkok";
export const DEFAULT_EXPIRING_SOON_DAYS = 7;

export const EXPIRY_REMINDER_OFFSETS_DAYS = [7, 3, 1, 0] as const;

export const PASSWORD_MIN_LENGTH = 8;
export const PASSWORD_MAX_LENGTH = 128;

export const MAX_WS_MESSAGE_BYTES = 8 * 1024;
export const MAX_WS_CONNECTIONS_PER_USER = 10;

export const INVENTORY_SORT_FIELDS = [
  "name",
  "expiryDate",
  "quantity",
  "createdAt",
  "updatedAt",
] as const;
export type InventorySortField = (typeof INVENTORY_SORT_FIELDS)[number];

export const SORT_DIRECTIONS = ["asc", "desc"] as const;
export type SortDirection = (typeof SORT_DIRECTIONS)[number];
