import { Elysia } from "elysia";
import {
  createHouseholdSchema,
  updateHouseholdSchema,
  updateMemberRoleSchema,
  uuidSchema,
} from "@homestock/shared";
import { AppError } from "../../lib/errors";
import { ok } from "../../lib/response";
import { getRequestMeta, requireAuth } from "../../middleware/auth";
import { householdService } from "./service";

function parseUuid(value: string, label: string): string {
  const parsed = uuidSchema.safeParse(value);
  if (!parsed.success) {
    throw AppError.validation(`Invalid ${label}`);
  }
  return parsed.data;
}

export const householdRoutes = new Elysia({
  prefix: "/api/households",
  tags: ["Households"],
})
  .get("/", async ({ request }) => {
    const auth = await requireAuth(request);
    const items = await householdService.listForUser(auth.user.id);
    return ok(items);
  })
  .post("/", async ({ body, request, set, server }) => {
    const auth = await requireAuth(request);
    const parsed = createHouseholdSchema.safeParse(body);
    if (!parsed.success) {
      throw AppError.validation(
        "Invalid household data",
        parsed.error.issues.map((i) => ({
          field: i.path.join("."),
          message: i.message,
        }))
      );
    }
    const created = await householdService.create(
      auth.user.id,
      parsed.data,
      getRequestMeta(request, server)
    );
    set.status = 201;
    return ok(created);
  })
  .get("/:householdId", async ({ params, request }) => {
    const auth = await requireAuth(request);
    const householdId = parseUuid(params.householdId, "householdId");
    const household = await householdService.getById(householdId, auth.user.id);
    return ok(household);
  })
  .patch("/:householdId", async ({ params, body, request, server }) => {
    const auth = await requireAuth(request);
    const householdId = parseUuid(params.householdId, "householdId");
    const parsed = updateHouseholdSchema.safeParse(body);
    if (!parsed.success) {
      throw AppError.validation(
        "Invalid household update",
        parsed.error.issues.map((i) => ({
          field: i.path.join("."),
          message: i.message,
        }))
      );
    }
    const updated = await householdService.update(
      householdId,
      auth.user.id,
      parsed.data,
      getRequestMeta(request, server)
    );
    return ok(updated);
  })
  .delete("/:householdId", async ({ params, request, server }) => {
    const auth = await requireAuth(request);
    const householdId = parseUuid(params.householdId, "householdId");
    await householdService.remove(
      householdId,
      auth.user.id,
      getRequestMeta(request, server)
    );
    return ok({ deleted: true });
  })
  .get("/:householdId/members", async ({ params, request }) => {
    const auth = await requireAuth(request);
    const householdId = parseUuid(params.householdId, "householdId");
    const members = await householdService.listMembers(householdId, auth.user.id);
    return ok(members);
  })
  .patch("/:householdId/members/:userId", async ({ params, body, request, server }) => {
    const auth = await requireAuth(request);
    const householdId = parseUuid(params.householdId, "householdId");
    const targetUserId = parseUuid(params.userId, "userId");
    const parsed = updateMemberRoleSchema.safeParse(body);
    if (!parsed.success) {
      throw AppError.validation("Invalid role");
    }
    const updated = await householdService.updateMemberRole(
      householdId,
      auth.user.id,
      targetUserId,
      parsed.data.role,
      getRequestMeta(request, server)
    );
    return ok(updated);
  })
  .delete("/:householdId/members/:userId", async ({ params, request, server }) => {
    const auth = await requireAuth(request);
    const householdId = parseUuid(params.householdId, "householdId");
    const targetUserId = parseUuid(params.userId, "userId");
    await householdService.removeMember(
      householdId,
      auth.user.id,
      targetUserId,
      getRequestMeta(request, server)
    );
    return ok({ removed: true });
  });
