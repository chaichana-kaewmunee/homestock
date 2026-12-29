import { z } from "zod";
import {
  DEFAULT_EXPIRING_SOON_DAYS,
  DEFAULT_PAGE,
  DEFAULT_PAGE_SIZE,
  INVENTORY_SORT_FIELDS,
  MAX_PAGE_SIZE,
  PASSWORD_MAX_LENGTH,
  PASSWORD_MIN_LENGTH,
  SORT_DIRECTIONS,
} from "../constants/index";
import {
  EXPIRY_STATUSES,
  HOUSEHOLD_ROLES,
  MOVEMENT_TYPES,
  SHOPPING_ITEM_STATUSES,
} from "../enums/index";

const DATE_ONLY_REGEX = /^\d{4}-\d{2}-\d{2}$/;

export function isValidDateOnly(value: string): boolean {
  if (!DATE_ONLY_REGEX.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00Z`);
  if (Number.isNaN(parsed.getTime())) return false;
  return parsed.toISOString().slice(0, 10) === value;
}

export function isValidTimezone(tz: string): boolean {
  try {
    Intl.DateTimeFormat("en-CA", { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

export const uuidSchema = z.string().uuid();

export const dateOnlySchema = z
  .string()
  .refine(isValidDateOnly, "Date must be a valid YYYY-MM-DD calendar date");

export const timezoneSchema = z
  .string()
  .min(1)
  .max(64)
  .refine(isValidTimezone, "Invalid IANA timezone identifier");

export const emailSchema = z
  .string()
  .trim()
  .toLowerCase()
  .email("Invalid email address")
  .max(255);

export const passwordSchema = z
  .string()
  .min(PASSWORD_MIN_LENGTH, `Password must be at least ${PASSWORD_MIN_LENGTH} characters`)
  .max(PASSWORD_MAX_LENGTH, `Password must be at most ${PASSWORD_MAX_LENGTH} characters`)
  .refine(
    (val) => /[a-zA-Z]/.test(val) && /\d/.test(val),
    "Password must contain at least one letter and one number"
  );

export const paginationQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(DEFAULT_PAGE),
  pageSize: z.coerce.number().int().min(1).max(MAX_PAGE_SIZE).default(DEFAULT_PAGE_SIZE),
});

// Auth
export const registerSchema = z.object({
  name: z.string().trim().min(1).max(120),
  email: emailSchema,
  password: passwordSchema,
});

export const loginSchema = z.object({
  email: emailSchema,
  password: z.string().min(1).max(PASSWORD_MAX_LENGTH),
});

export const forgotPasswordSchema = z.object({
  email: emailSchema,
});

export const resetPasswordSchema = z.object({
  token: z.string().trim().min(16).max(256),
  newPassword: passwordSchema,
});

export const verifyEmailSchema = z.object({
  token: z.string().trim().min(16).max(256),
});

export const updateProfileSchema = z.object({
  name: z.string().trim().min(1).max(120),
});

export const changePasswordSchema = z.object({
  currentPassword: z.string().min(1).max(PASSWORD_MAX_LENGTH),
  newPassword: passwordSchema,
});

// Households
export const createHouseholdSchema = z.object({
  name: z.string().trim().min(1).max(120),
  timezone: timezoneSchema.default("Asia/Bangkok"),
  expiringSoonDays: z.coerce.number().int().min(1).max(90).default(DEFAULT_EXPIRING_SOON_DAYS),
});

export const updateHouseholdSchema = z.object({
  name: z.string().trim().min(1).max(120).optional(),
  timezone: timezoneSchema.optional(),
  expiringSoonDays: z.coerce.number().int().min(1).max(90).optional(),
  version: z.number().int().min(1).optional(),
});

export const updateMemberRoleSchema = z.object({
  role: z.enum(HOUSEHOLD_ROLES),
});

// Invitations
export const createInvitationSchema = z.object({
  invitedEmail: emailSchema,
  role: z.enum(["admin", "member"]).default("member"),
  expiresInDays: z.coerce.number().int().min(1).max(30).default(7),
});

export const acceptInvitationSchema = z.object({
  token: z.string().trim().min(16).max(256),
});

// Categories
export const createCategorySchema = z.object({
  name: z.string().trim().min(1).max(80),
  color: z
    .string()
    .regex(/^#[0-9a-fA-F]{6}$/, "Color must be a 6-digit hex code")
    .default("#10b981"),
  icon: z.string().trim().min(1).max(40).default("package"),
});

export const updateCategorySchema = createCategorySchema.partial().extend({
  version: z.number().int().min(1).optional(),
});

// Inventory (NUMERIC(12, 3) supports 0.001..999999999)
export const MIN_QUANTITY = 0.001;
export const MAX_QUANTITY = 999_999_999;

const positiveQuantitySchema = z
  .number()
  .finite()
  .min(MIN_QUANTITY, "Quantity must be at least 0.001")
  .max(MAX_QUANTITY, "Quantity exceeds maximum allowed value");

const nonNegativeThresholdSchema = z
  .number()
  .finite()
  .min(0, "Low stock threshold cannot be negative")
  .max(MAX_QUANTITY);

const nonNegativePriceSchema = z
  .number()
  .finite()
  .min(0, "Unit price cannot be negative")
  .max(MAX_QUANTITY);

const barcodeSchema = z
  .string()
  .trim()
  .min(1)
  .max(64)
  .regex(/^[A-Za-z0-9\-_.]+$/, "Barcode may only contain letters, digits, -, _, and .");

export const createInventoryItemSchema = z
  .object({
    name: z.string().trim().min(1).max(160),
    categoryId: uuidSchema.nullable().optional(),
    location: z.string().trim().min(1).max(100).default("Pantry"),
    quantity: positiveQuantitySchema,
    unit: z.string().trim().min(1).max(40),
    lowStockThreshold: nonNegativeThresholdSchema.default(0),
    purchaseDate: dateOnlySchema.nullable().optional(),
    expiryDate: dateOnlySchema.nullable().optional(),
    barcode: barcodeSchema.nullable().optional(),
    unitPrice: nonNegativePriceSchema.nullable().optional(),
    notes: z.string().trim().max(1000).nullable().optional(),
  })
  .refine(
    (data) => {
      if (data.purchaseDate && data.expiryDate) {
        return data.purchaseDate <= data.expiryDate;
      }
      return true;
    },
    {
      message: "purchaseDate must not be after expiryDate",
      path: ["purchaseDate"],
    }
  );

export const updateInventoryItemSchema = z
  .object({
    name: z.string().trim().min(1).max(160).optional(),
    categoryId: uuidSchema.nullable().optional(),
    location: z.string().trim().min(1).max(100).optional(),
    unit: z.string().trim().min(1).max(40).optional(),
    lowStockThreshold: nonNegativeThresholdSchema.optional(),
    purchaseDate: dateOnlySchema.nullable().optional(),
    expiryDate: dateOnlySchema.nullable().optional(),
    barcode: barcodeSchema.nullable().optional(),
    unitPrice: nonNegativePriceSchema.nullable().optional(),
    notes: z.string().trim().max(1000).nullable().optional(),
    version: z.number().int().min(1).optional(),
  })
  .refine(
    (data) => {
      if (data.purchaseDate && data.expiryDate) {
        return data.purchaseDate <= data.expiryDate;
      }
      return true;
    },
    {
      message: "purchaseDate must not be after expiryDate",
      path: ["purchaseDate"],
    }
  );

export const adjustInventoryQuantitySchema = z
  .object({
    movementType: z
      .enum(MOVEMENT_TYPES)
      .refine(
        (t) => t !== "initial_stock",
        "initial_stock can only be used on creation"
      ),
    quantityChange: z
      .number()
      .finite()
      .min(-MAX_QUANTITY)
      .max(MAX_QUANTITY)
      .refine(
        (val) => Math.abs(val) >= MIN_QUANTITY,
        "quantityChange magnitude must be at least 0.001"
      ),
    reason: z.string().trim().max(500).nullable().optional(),
  })
  .superRefine((data, ctx) => {
    if (data.movementType === "increase" && data.quantityChange <= 0) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["quantityChange"],
        message: "increase movementType requires a positive quantityChange",
      });
    }
    if (
      (data.movementType === "decrease" ||
        data.movementType === "consumption") &&
      data.quantityChange >= 0
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["quantityChange"],
        message: `${data.movementType} movementType requires a negative quantityChange`,
      });
    }
  });

export const consumeInventoryQuantitySchema = z.object({
  quantity: positiveQuantitySchema,
  reason: z.string().trim().max(500).nullable().optional(),
});

export const inventoryListQuerySchema = paginationQuerySchema.extend({
  search: z.string().trim().max(120).optional(),
  barcode: z.string().trim().max(64).optional(),
  categoryId: uuidSchema.optional(),
  location: z.string().trim().max(100).optional(),
  expiryStatus: z.enum(EXPIRY_STATUSES).optional(),
  expiryFrom: dateOnlySchema.optional(),
  expiryTo: dateOnlySchema.optional(),
  lowStockOnly: z
    .enum(["true", "false"])
    .transform((v) => v === "true")
    .optional(),
  includeArchived: z
    .enum(["true", "false"])
    .transform((v) => v === "true")
    .optional(),
  sortBy: z.enum(INVENTORY_SORT_FIELDS).default("expiryDate"),
  sortDir: z.enum(SORT_DIRECTIONS).default("asc"),
});

// Notification preferences
export const updateNotificationPreferencesSchema = z.object({
  expiringSoonEnabled: z.boolean().optional(),
  expiredEnabled: z.boolean().optional(),
  lowStockEnabled: z.boolean().optional(),
});

// Shopping list
export const createShoppingItemSchema = z.object({
  name: z.string().trim().min(1).max(160),
  inventoryItemId: uuidSchema.nullable().optional(),
  quantity: z
    .number()
    .finite()
    .min(MIN_QUANTITY, "Quantity must be at least 0.001")
    .max(MAX_QUANTITY)
    .default(1),
  unit: z.string().trim().min(1).max(40).default("pcs"),
  notes: z.string().trim().max(500).nullable().optional(),
});

export const updateShoppingItemSchema = z.object({
  name: z.string().trim().min(1).max(160).optional(),
  quantity: z
    .number()
    .finite()
    .min(MIN_QUANTITY, "Quantity must be at least 0.001")
    .max(MAX_QUANTITY)
    .optional(),
  unit: z.string().trim().min(1).max(40).optional(),
  status: z.enum(SHOPPING_ITEM_STATUSES).optional(),
  notes: z.string().trim().max(500).nullable().optional(),
  version: z.number().int().min(1).optional(),
});
