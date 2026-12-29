import type {
  ErrorCode,
  ExpiryStatus,
  HouseholdRole,
  MovementType,
  NotificationType,
  ShoppingItemStatus,
  WsEventType,
} from "../enums/index";

export interface PaginationMeta {
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
}

export interface ApiSuccessResponse<T, M = PaginationMeta | null> {
  success: true;
  data: T;
  meta: M;
}

export interface ApiErrorDetail {
  field?: string;
  message: string;
}

export interface ApiErrorResponse {
  success: false;
  error: {
    code: ErrorCode;
    message: string;
    details: ApiErrorDetail[];
  };
}

export type ApiResponse<T, M = PaginationMeta | null> =
  | ApiSuccessResponse<T, M>
  | ApiErrorResponse;

export interface WsEventEnvelope<TPayload = Record<string, unknown>> {
  event: WsEventType;
  eventId: string;
  householdId: string | null;
  occurredAt: string;
  payload: TPayload;
}

export interface UserDTO {
  id: string;
  name: string;
  email: string;
  isActive: boolean;
  emailVerifiedAt?: string | null;
  createdAt: string;
}

export interface HouseholdDTO {
  id: string;
  name: string;
  timezone: string;
  expiringSoonDays: number;
  role: HouseholdRole;
  version?: number;
  createdAt: string;
  updatedAt: string;
}

export interface HouseholdMemberDTO {
  userId: string;
  name: string;
  email: string;
  role: HouseholdRole;
  joinedAt: string;
}

export interface InvitationDTO {
  id: string;
  householdId: string;
  invitedEmail: string;
  role: HouseholdRole;
  expiresAt: string;
  acceptedAt: string | null;
  revokedAt: string | null;
  createdAt: string;
}

export interface CategoryDTO {
  id: string;
  householdId: string;
  name: string;
  color: string;
  icon: string;
  version?: number;
  createdAt: string;
  updatedAt: string;
}

export interface InventoryItemDTO {
  id: string;
  householdId: string;
  categoryId: string | null;
  categoryName: string | null;
  categoryColor: string | null;
  name: string;
  location: string;
  quantity: number;
  unit: string;
  lowStockThreshold: number;
  isLowStock: boolean;
  purchaseDate: string | null;
  expiryDate: string | null;
  expiryStatus: ExpiryStatus;
  daysUntilExpiry: number | null;
  barcode?: string | null;
  unitPrice?: number | null;
  notes: string | null;
  version?: number;
  archivedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface InventoryMovementDTO {
  id: string;
  householdId: string;
  inventoryItemId: string;
  itemName: string;
  actorUserId: string | null;
  actorName: string | null;
  movementType: MovementType;
  quantityBefore: number;
  quantityChange: number;
  quantityAfter: number;
  reason: string | null;
  createdAt: string;
}

export interface NotificationDTO {
  id: string;
  householdId: string;
  inventoryItemId: string | null;
  type: NotificationType;
  title: string;
  message: string;
  isRead: boolean;
  readAt: string | null;
  createdAt: string;
}

export interface NotificationPreferencesDTO {
  id: string;
  householdId: string;
  userId: string;
  expiringSoonEnabled: boolean;
  expiredEnabled: boolean;
  lowStockEnabled: boolean;
  updatedAt: string;
}

export interface ShoppingItemDTO {
  id: string;
  householdId: string;
  inventoryItemId: string | null;
  inventoryItemName: string | null;
  name: string;
  quantity: number;
  unit: string;
  status: ShoppingItemStatus;
  notes: string | null;
  version?: number;
  createdAt: string;
  updatedAt: string;
}

export interface AuditLogDTO {
  id: string;
  householdId: string | null;
  actorUserId: string | null;
  actorName: string | null;
  action: string;
  resourceType: string;
  resourceId: string | null;
  metadata: Record<string, unknown>;
  createdAt: string;
}

export interface MonthlyValueTrendDTO {
  month: string;
  addedValue: number;
  wasteValue: number;
}

export interface BarcodeLookupDTO {
  found: boolean;
  barcode: string;
  name: string | null;
  brand: string | null;
  quantityText: string | null;
  source: "openfoodfacts" | "local";
}

export interface RestockResultDTO {
  addedCount: number;
  skippedCount: number;
}

export interface DashboardSummaryDTO {
  totalInventory: number;
  expiringSoon: number;
  expiredItems: number;
  lowStock: number;
  shoppingListPending: number;
  unreadNotifications: number;
  totalStockValue?: number;
  expiredStockValue?: number;
  monthlyTrends?: MonthlyValueTrendDTO[];
  recentActivity: InventoryMovementDTO[];
  timezone: string;
  todayLocal: string;
}

export interface WorkerJobFailureDTO {
  id: string;
  jobType: string;
  attempts: number;
  maxAttempts: number;
  lastError: string | null;
  updatedAt: string;
}

export interface WorkerStatusDTO {
  pending: number;
  processing: number;
  failed: number;
  recentFailures: WorkerJobFailureDTO[];
}
