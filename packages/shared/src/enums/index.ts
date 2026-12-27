export const HOUSEHOLD_ROLES = ["owner", "admin", "member"] as const;
export type HouseholdRole = (typeof HOUSEHOLD_ROLES)[number];

export const MOVEMENT_TYPES = [
  "initial_stock",
  "increase",
  "decrease",
  "adjustment",
  "consumption",
  "correction",
] as const;
export type MovementType = (typeof MOVEMENT_TYPES)[number];

export const EXPIRY_STATUSES = [
  "expired",
  "expiring_soon",
  "normal",
  "no_expiry",
] as const;
export type ExpiryStatus = (typeof EXPIRY_STATUSES)[number];

export const NOTIFICATION_TYPES = [
  "expiring_soon",
  "expired",
  "low_stock",
] as const;
export type NotificationType = (typeof NOTIFICATION_TYPES)[number];

export const NOTIFICATION_JOB_STATUSES = [
  "pending",
  "processing",
  "completed",
  "failed",
] as const;
export type NotificationJobStatus = (typeof NOTIFICATION_JOB_STATUSES)[number];

export const SHOPPING_ITEM_STATUSES = ["pending", "purchased"] as const;
export type ShoppingItemStatus = (typeof SHOPPING_ITEM_STATUSES)[number];

export const ERROR_CODES = [
  "VALIDATION_ERROR",
  "AUTHENTICATION_REQUIRED",
  "INVALID_CREDENTIALS",
  "ACCOUNT_DISABLED",
  "CSRF_VALIDATION_FAILED",
  "FORBIDDEN",
  "RESOURCE_NOT_FOUND",
  "RESOURCE_CONFLICT",
  "RATE_LIMIT_EXCEEDED",
  "INSUFFICIENT_QUANTITY",
  "INVITATION_INVALID",
  "INVITATION_EXPIRED",
  "INVITATION_EMAIL_MISMATCH",
  "INTERNAL_SERVER_ERROR",
] as const;
export type ErrorCode = (typeof ERROR_CODES)[number];

export const WS_EVENTS = [
  "connection.ready",
  "subscription.confirmed",
  "subscription.error",
  "inventory.item.created",
  "inventory.item.updated",
  "inventory.item.archived",
  "inventory.item.restored",
  "inventory.movement.created",
  "shopping.item.created",
  "shopping.item.updated",
  "shopping.item.deleted",
  "notification.created",
  "notification.updated",
  "category.updated",
  "household.member.updated",
] as const;
export type WsEventType = (typeof WS_EVENTS)[number];
