import { Elysia } from "elysia";
import {
  createCategorySchema,
  updateCategorySchema,
  uuidSchema,
} from "@homestock/shared";
import { AppError } from "../../lib/errors";
import { ok } from "../../lib/response";
import { getRequestMeta, requireAuth } from "../../middleware/auth";
import { categoryService } from "./service";

function parseUuid(value: string, label: string): string {
  const parsed = uuidSchema.safeParse(value);
  if (!parsed.success) throw AppError.validation(`Invalid ${label}`);
  return parsed.data;
}

export const categoryRoutes = new Elysia({
  prefix: "/api/households/:householdId/categories",
  tags: ["Categories"],
})
  .get("/", async ({ params, request }) => {
    const auth = await requireAuth(request);
    const householdId = parseUuid(params.householdId, "householdId");
    const items = await categoryService.list(householdId, auth.user.id);
    return ok(items);
  })
  .post("/", async ({ params, body, request, set, server }) => {
    const auth = await requireAuth(request);
    const householdId = parseUuid(params.householdId, "householdId");
    const parsed = createCategorySchema.safeParse(body);
    if (!parsed.success) {
      throw AppError.validation(
        "Invalid category payload",
        parsed.error.issues.map((i) => ({
          field: i.path.join("."),
          message: i.message,
        }))
      );
    }
    const created = await categoryService.create(
      householdId,
      auth.user.id,
      parsed.data,
      getRequestMeta(request, server)
    );
    set.status = 201;
    return ok(created);
  })
  .patch("/:categoryId", async ({ params, body, request, server }) => {
    const auth = await requireAuth(request);
    const householdId = parseUuid(params.householdId, "householdId");
    const categoryId = parseUuid(params.categoryId, "categoryId");
    const parsed = updateCategorySchema.safeParse(body);
    if (!parsed.success) {
      throw AppError.validation(
        "Invalid category update",
        parsed.error.issues.map((i) => ({
          field: i.path.join("."),
          message: i.message,
        }))
      );
    }
    const updated = await categoryService.update(
      householdId,
      categoryId,
      auth.user.id,
      parsed.data,
      getRequestMeta(request, server)
    );
    return ok(updated);
  })
  .delete("/:categoryId", async ({ params, request, server }) => {
    const auth = await requireAuth(request);
    const householdId = parseUuid(params.householdId, "householdId");
    const categoryId = parseUuid(params.categoryId, "categoryId");
    await categoryService.remove(
      householdId,
      categoryId,
      auth.user.id,
      getRequestMeta(request, server)
    );
    return ok({ deleted: true });
  });
