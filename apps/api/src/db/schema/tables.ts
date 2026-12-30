import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  date,
  foreignKey,
  index,
  integer,
  jsonb,
  numeric,
  pgEnum,
  pgTable,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
  varchar,
} from "drizzle-orm/pg-core";

// Enums
export const householdRoleEnum = pgEnum("household_role", [
  "owner",
  "admin",
  "member",
]);

export const movementTypeEnum = pgEnum("movement_type", [
  "initial_stock",
  "increase",
  "decrease",
  "adjustment",
  "consumption",
  "correction",
]);

export const notificationTypeEnum = pgEnum("notification_type", [
  "expiring_soon",
  "expired",
  "low_stock",
]);

export const notificationJobStatusEnum = pgEnum("notification_job_status", [
  "pending",
  "processing",
  "completed",
  "failed",
]);

export const shoppingItemStatusEnum = pgEnum("shopping_item_status", [
  "pending",
  "purchased",
]);

// 1. users
export const users = pgTable(
  "users",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    name: varchar("name", { length: 120 }).notNull(),
    email: varchar("email", { length: 255 }).notNull(),
    passwordHash: text("password_hash").notNull(),
    isActive: boolean("is_active").notNull().default(true),
    emailVerifiedAt: timestamp("email_verified_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    unique("users_email_unique").on(table.email),
    uniqueIndex("users_email_lower_unique").on(sql`lower(${table.email})`),
    check(
      "users_email_normalized_chk",
      sql`${table.email} = lower(btrim(${table.email}))`
    ),
    index("users_email_idx").on(table.email),
  ]
);

// 2. sessions
export const sessions = pgTable(
  "sessions",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    tokenHash: text("token_hash").notNull(),
    ipAddress: varchar("ip_address", { length: 64 }),
    userAgent: text("user_agent"),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    unique("sessions_token_hash_unique").on(table.tokenHash),
    index("sessions_user_id_idx").on(table.userId),
    index("sessions_expires_at_idx").on(table.expiresAt),
    index("sessions_revoked_at_idx").on(table.revokedAt),
  ]
);

// 3. households
export const households = pgTable(
  "households",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    name: varchar("name", { length: 120 }).notNull(),
    timezone: varchar("timezone", { length: 64 }).notNull().default("Asia/Bangkok"),
    expiringSoonDays: integer("expiring_soon_days").notNull().default(7),
    version: integer("version").notNull().default(1),
    createdBy: uuid("created_by").references(() => users.id, {
      onDelete: "set null",
    }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    check(
      "households_expiring_soon_days_chk",
      sql`${table.expiringSoonDays} >= 1 AND ${table.expiringSoonDays} <= 90`
    ),
  ]
);

// 4. household_members
export const householdMembers = pgTable(
  "household_members",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    householdId: uuid("household_id")
      .notNull()
      .references(() => households.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    role: householdRoleEnum("role").notNull().default("member"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    unique("household_members_household_user_unique").on(
      table.householdId,
      table.userId
    ),
    index("household_members_user_id_idx").on(table.userId),
    index("household_members_household_id_idx").on(table.householdId),
  ]
);

// 5. invitations
export const invitations = pgTable(
  "invitations",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    householdId: uuid("household_id")
      .notNull()
      .references(() => households.id, { onDelete: "cascade" }),
    invitedEmail: varchar("invited_email", { length: 255 }).notNull(),
    tokenHash: text("token_hash").notNull(),
    role: householdRoleEnum("role").notNull().default("member"),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    acceptedAt: timestamp("accepted_at", { withTimezone: true }),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    createdBy: uuid("created_by").references(() => users.id, {
      onDelete: "set null",
    }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    unique("invitations_token_hash_unique").on(table.tokenHash),
    index("invitations_household_id_idx").on(table.householdId),
    index("invitations_email_idx").on(table.invitedEmail),
    check("invitations_role_not_owner_chk", sql`${table.role} <> 'owner'`),
  ]
);

// 6. categories
export const categories = pgTable(
  "categories",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    householdId: uuid("household_id")
      .notNull()
      .references(() => households.id, { onDelete: "cascade" }),
    name: varchar("name", { length: 80 }).notNull(),
    color: varchar("color", { length: 7 }).notNull().default("#10b981"),
    icon: varchar("icon", { length: 40 }).notNull().default("package"),
    version: integer("version").notNull().default(1),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    unique("categories_household_id_id_unique").on(table.householdId, table.id),
    unique("categories_household_name_unique").on(table.householdId, table.name),
    index("categories_household_id_idx").on(table.householdId),
  ]
);

// 7. inventory_items
export const inventoryItems = pgTable(
  "inventory_items",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    householdId: uuid("household_id")
      .notNull()
      .references(() => households.id, { onDelete: "cascade" }),
    categoryId: uuid("category_id"),
    name: varchar("name", { length: 160 }).notNull(),
    location: varchar("location", { length: 100 }).notNull().default("Pantry"),
    quantity: numeric("quantity", { precision: 12, scale: 3 }).notNull(),
    unit: varchar("unit", { length: 40 }).notNull(),
    lowStockThreshold: numeric("low_stock_threshold", { precision: 12, scale: 3 })
      .notNull()
      .default("0"),
    purchaseDate: date("purchase_date"),
    expiryDate: date("expiry_date"),
    barcode: varchar("barcode", { length: 64 }),
    unitPrice: numeric("unit_price", { precision: 12, scale: 2 }),
    notes: text("notes"),
    version: integer("version").notNull().default(1),
    archivedAt: timestamp("archived_at", { withTimezone: true }),
    createdBy: uuid("created_by").references(() => users.id, {
      onDelete: "set null",
    }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    unique("inventory_items_household_id_id_unique").on(table.householdId, table.id),
    foreignKey({
      name: "inventory_items_household_category_fk",
      columns: [table.householdId, table.categoryId],
      foreignColumns: [categories.householdId, categories.id],
    }).onDelete("restrict"),
    check("inventory_items_quantity_non_neg_chk", sql`${table.quantity} >= 0`),
    check(
      "inventory_items_low_stock_non_neg_chk",
      sql`${table.lowStockThreshold} >= 0`
    ),
    check("inventory_items_unit_non_empty_chk", sql`btrim(${table.unit}) <> ''`),
    check(
      "inventory_items_date_order_chk",
      sql`${table.purchaseDate} IS NULL OR ${table.expiryDate} IS NULL OR ${table.purchaseDate} <= ${table.expiryDate}`
    ),
    check(
      "inventory_items_unit_price_non_neg_chk",
      sql`${table.unitPrice} IS NULL OR ${table.unitPrice} >= 0`
    ),
    index("inventory_items_household_idx").on(table.householdId),
    index("inventory_items_household_expiry_idx").on(
      table.householdId,
      table.expiryDate
    ),
    index("inventory_items_household_archived_idx").on(
      table.householdId,
      table.archivedAt
    ),
    index("inventory_items_household_category_idx").on(
      table.householdId,
      table.categoryId
    ),
    index("inventory_items_household_barcode_idx").on(
      table.householdId,
      table.barcode
    ),
  ]
);

// 8. inventory_movements (immutable ledger)
export const inventoryMovements = pgTable(
  "inventory_movements",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    householdId: uuid("household_id")
      .notNull()
      .references(() => households.id, { onDelete: "cascade" }),
    inventoryItemId: uuid("inventory_item_id").notNull(),
    actorUserId: uuid("actor_user_id").references(() => users.id, {
      onDelete: "set null",
    }),
    movementType: movementTypeEnum("movement_type").notNull(),
    quantityBefore: numeric("quantity_before", { precision: 12, scale: 3 }).notNull(),
    quantityChange: numeric("quantity_change", { precision: 12, scale: 3 }).notNull(),
    quantityAfter: numeric("quantity_after", { precision: 12, scale: 3 }).notNull(),
    reason: text("reason"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    foreignKey({
      name: "inventory_movements_household_item_fk",
      columns: [table.householdId, table.inventoryItemId],
      foreignColumns: [inventoryItems.householdId, inventoryItems.id],
    }).onDelete("cascade"),
    check(
      "inventory_movements_qty_before_non_neg_chk",
      sql`${table.quantityBefore} >= 0`
    ),
    check(
      "inventory_movements_qty_after_non_neg_chk",
      sql`${table.quantityAfter} >= 0`
    ),
    check(
      "inventory_movements_qty_math_chk",
      sql`${table.quantityAfter} = ${table.quantityBefore} + ${table.quantityChange}`
    ),
    index("inventory_movements_household_created_idx").on(
      table.householdId,
      table.createdAt
    ),
    index("inventory_movements_item_created_idx").on(
      table.inventoryItemId,
      table.createdAt
    ),
  ]
);

// 9. notifications
export const notifications = pgTable(
  "notifications",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    householdId: uuid("household_id")
      .notNull()
      .references(() => households.id, { onDelete: "cascade" }),
    inventoryItemId: uuid("inventory_item_id"),
    type: notificationTypeEnum("type").notNull(),
    title: varchar("title", { length: 160 }).notNull(),
    message: text("message").notNull(),
    idempotencyKey: text("idempotency_key").notNull(),
    // Deprecated legacy columns retained for expand-and-contract rollback compatibility;
    // per-user read state is tracked in `notification_reads` (0001_brainy_malice).
    isRead: boolean("is_read").notNull().default(false),
    readAt: timestamp("read_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    unique("notifications_household_id_id_unique").on(table.householdId, table.id),
    unique("notifications_idempotency_key_unique").on(table.idempotencyKey),
    foreignKey({
      name: "notifications_household_item_fk",
      columns: [table.householdId, table.inventoryItemId],
      foreignColumns: [inventoryItems.householdId, inventoryItems.id],
    }).onDelete("cascade"),
    index("notifications_household_created_idx").on(
      table.householdId,
      table.createdAt
    ),
    index("notifications_created_at_idx").on(table.createdAt),
  ]
);

// 10. notification_reads (per-user read state for household notifications)
export const notificationReads = pgTable(
  "notification_reads",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    householdId: uuid("household_id")
      .notNull()
      .references(() => households.id, { onDelete: "cascade" }),
    notificationId: uuid("notification_id").notNull(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    readAt: timestamp("read_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    unique("notification_reads_notification_user_unique").on(
      table.notificationId,
      table.userId
    ),
    foreignKey({
      name: "notification_reads_household_notification_fk",
      columns: [table.householdId, table.notificationId],
      foreignColumns: [notifications.householdId, notifications.id],
    }).onDelete("cascade"),
    index("notification_reads_household_user_idx").on(
      table.householdId,
      table.userId
    ),
  ]
);

// 11. notification_preferences
export const notificationPreferences = pgTable(
  "notification_preferences",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    householdId: uuid("household_id")
      .notNull()
      .references(() => households.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    expiringSoonEnabled: boolean("expiring_soon_enabled").notNull().default(true),
    expiredEnabled: boolean("expired_enabled").notNull().default(true),
    lowStockEnabled: boolean("low_stock_enabled").notNull().default(true),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    unique("notification_preferences_household_user_unique").on(
      table.householdId,
      table.userId
    ),
  ]
);

// 11. notification_jobs
export const notificationJobs = pgTable(
  "notification_jobs",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    householdId: uuid("household_id")
      .notNull()
      .references(() => households.id, { onDelete: "cascade" }),
    notificationId: uuid("notification_id"),
    jobType: text("job_type").notNull(),
    status: notificationJobStatusEnum("status").notNull().default("pending"),
    scheduledAt: timestamp("scheduled_at", { withTimezone: true }).notNull().defaultNow(),
    attempts: integer("attempts").notNull().default(0),
    maxAttempts: integer("max_attempts").notNull().default(5),
    lockedAt: timestamp("locked_at", { withTimezone: true }),
    lockedBy: text("locked_by"),
    lastError: text("last_error"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    foreignKey({
      name: "notification_jobs_household_notification_fk",
      columns: [table.householdId, table.notificationId],
      foreignColumns: [notifications.householdId, notifications.id],
    }).onDelete("cascade"),
    check("notification_jobs_attempts_non_neg_chk", sql`${table.attempts} >= 0`),
    check("notification_jobs_max_attempts_pos_chk", sql`${table.maxAttempts} >= 1`),
    index("notification_jobs_status_scheduled_idx").on(
      table.status,
      table.scheduledAt
    ),
    index("notification_jobs_household_idx").on(table.householdId),
  ]
);

// 12. shopping_list_items
export const shoppingListItems = pgTable(
  "shopping_list_items",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    householdId: uuid("household_id")
      .notNull()
      .references(() => households.id, { onDelete: "cascade" }),
    inventoryItemId: uuid("inventory_item_id"),
    name: varchar("name", { length: 160 }).notNull(),
    quantity: numeric("quantity", { precision: 12, scale: 3 })
      .notNull()
      .default("1"),
    unit: varchar("unit", { length: 40 }).notNull().default("pcs"),
    status: shoppingItemStatusEnum("status").notNull().default("pending"),
    notes: text("notes"),
    version: integer("version").notNull().default(1),
    createdBy: uuid("created_by").references(() => users.id, {
      onDelete: "set null",
    }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    foreignKey({
      name: "shopping_list_items_household_item_fk",
      columns: [table.householdId, table.inventoryItemId],
      foreignColumns: [inventoryItems.householdId, inventoryItems.id],
    }).onDelete("cascade"),
    check("shopping_list_items_qty_pos_chk", sql`${table.quantity} > 0`),
    index("shopping_list_items_household_status_idx").on(
      table.householdId,
      table.status
    ),
  ]
);

// 13. audit_logs (append-only)
export const auditLogs = pgTable(
  "audit_logs",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    householdId: uuid("household_id").references(() => households.id, {
      onDelete: "set null",
    }),
    actorUserId: uuid("actor_user_id").references(() => users.id, {
      onDelete: "set null",
    }),
    action: varchar("action", { length: 80 }).notNull(),
    resourceType: varchar("resource_type", { length: 80 }).notNull(),
    resourceId: varchar("resource_id", { length: 120 }),
    metadata: jsonb("metadata")
      .$type<Record<string, unknown>>()
      .notNull()
      .default({}),
    ipAddress: varchar("ip_address", { length: 64 }),
    userAgent: text("user_agent"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index("audit_logs_household_created_idx").on(table.householdId, table.createdAt),
    index("audit_logs_actor_created_idx").on(table.actorUserId, table.createdAt),
    index("audit_logs_action_idx").on(table.action),
  ]
);

// 15. idempotency_keys (prevents duplicate mutations on network retries — CW-01)
export const idempotencyKeys = pgTable(
  "idempotency_keys",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    householdId: uuid("household_id")
      .notNull()
      .references(() => households.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    idempotencyKey: varchar("idempotency_key", { length: 128 }).notNull(),
    method: varchar("method", { length: 10 }).notNull(),
    path: varchar("path", { length: 255 }).notNull(),
    requestHash: text("request_hash").notNull(),
    statusCode: integer("status_code").notNull(),
    responseBody: jsonb("response_body")
      .$type<Record<string, unknown>>()
      .notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    unique("idempotency_keys_scope_key_unique").on(
      table.householdId,
      table.userId,
      table.idempotencyKey
    ),
    index("idempotency_keys_expires_at_idx").on(table.expiresAt),
  ]
);

// 16. password_reset_tokens (single-use hashed reset tokens — CW-09)
export const passwordResetTokens = pgTable(
  "password_reset_tokens",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    tokenHash: text("token_hash").notNull().unique(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    usedAt: timestamp("used_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index("password_reset_tokens_user_idx").on(table.userId),
    index("password_reset_tokens_expires_at_idx").on(table.expiresAt),
  ]
);

// 17. email_verification_tokens (single-use hashed verification tokens — HS-01)
export const emailVerificationTokens = pgTable(
  "email_verification_tokens",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    tokenHash: text("token_hash").notNull().unique(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    usedAt: timestamp("used_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index("email_verification_tokens_user_idx").on(table.userId),
    index("email_verification_tokens_expires_at_idx").on(table.expiresAt),
  ]
);
