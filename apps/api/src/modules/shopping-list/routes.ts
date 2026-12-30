import { Elysia } from "elysia";
import {
  createShoppingItemSchema,
  MAX_PAGE_SIZE,
  paginationQuerySchema,
  SHOPPING_ITEM_STATUSES,
  updateShoppingItemSchema,
  uuidSchema,
  type ShoppingItemStatus,
} from "@homestock/shared";
import { AppError } from "../../lib/errors";
import { withIdempotency } from "../../lib/idempotency";
import { ok, okPaged } from "../../lib/response";
import { requireAuth } from "../../middleware/auth";
import { authorizationService } from "../../security/authorization";
import { shoppingListService } from "./service";

function parseUuid(value: string, label: string): string {
  const parsed = uuidSchema.safeParse(value);
  if (!parsed.success) throw AppError.validation(`Invalid ${label}`);
  return parsed.data;
}

export const shoppingListRoutes = new Elysia({
  prefix: "/api/households/:householdId/shopping-list",
  tags: ["Shopping List"],
})
  .get("/", async ({ params, query, request }) => {
    const auth = await requireAuth(request);
    const householdId = parseUuid(params.householdId, "householdId");
    const q = query as Record<string, unknown>;
    const rawStatus = q.status;
    let status: ShoppingItemStatus | undefined;
    if (typeof rawStatus === "string" && rawStatus.length > 0) {
      if (!SHOPPING_ITEM_STATUSES.includes(rawStatus as ShoppingItemStatus)) {
        throw AppError.validation("Invalid status filter");
      }
      status = rawStatus as ShoppingItemStatus;
    }
    const parsedPage = paginationQuerySchema.safeParse({
      page: q.page ?? 1,
      pageSize: q.pageSize ?? MAX_PAGE_SIZE,
    });
    if (!parsedPage.success) {
      throw AppError.validation("Invalid pagination parameters");
    }
    const { page, pageSize } = parsedPage.data;
    const result = await shoppingListService.list(
      householdId,
      auth.user.id,
      status,
      page,
      pageSize
    );
    return okPaged(result.items, page, pageSize, result.total);
  })
  .post("/", async ({ params, body, request, set }) => {
    const auth = await requireAuth(request);
    const householdId = parseUuid(params.householdId, "householdId");
    // Enforce authorization before idempotency lookup/insert to block post-removal replay
    await authorizationService.requirePermission(
      householdId,
      auth.user.id,
      "shopping:manage"
    );
    const parsed = createShoppingItemSchema.safeParse(body);
    if (!parsed.success) {
      throw AppError.validation(
        "Invalid shopping item payload",
        parsed.error.issues.map((i) => ({
          field: i.path.join("."),
          message: i.message,
        }))
      );
    }
    const result = await withIdempotency({
      request,
      householdId,
      userId: auth.user.id,
      payload: parsed.data,
      statusCode: 201,
      execute: async () =>
        ok(
          await shoppingListService.create(
            householdId,
            auth.user.id,
            parsed.data
          )
        ),
    });
    set.status = result.statusCode;
    if (result.replayed) set.headers["X-Idempotent-Replay"] = "true";
    return result.body;
  })
  .patch("/:itemId", async ({ params, body, request }) => {
    const auth = await requireAuth(request);
    const householdId = parseUuid(params.householdId, "householdId");
    const itemId = parseUuid(params.itemId, "itemId");
    const parsed = updateShoppingItemSchema.safeParse(body);
    if (!parsed.success) {
      throw AppError.validation("Invalid shopping item update");
    }
    const updated = await shoppingListService.update(
      householdId,
      itemId,
      auth.user.id,
      parsed.data
    );
    return ok(updated);
  })
  .delete("/:itemId", async ({ params, request }) => {
    const auth = await requireAuth(request);
    const householdId = parseUuid(params.householdId, "householdId");
    const itemId = parseUuid(params.itemId, "itemId");
    await shoppingListService.remove(householdId, itemId, auth.user.id);
    return ok({ deleted: true });
  });
