import { Elysia } from "elysia";
import {
  updateNotificationPreferencesSchema,
  uuidSchema,
} from "@homestock/shared";
import { AppError } from "../../lib/errors";
import { ok } from "../../lib/response";
import { requireAuth } from "../../middleware/auth";
import { notificationPreferencesService } from "./service";

export const notificationPreferencesRoutes = new Elysia({
  prefix: "/api/households/:householdId/notification-preferences",
  tags: ["Notifications"],
})
  .get("/", async ({ params, request }) => {
    const auth = await requireAuth(request);
    const parsedId = uuidSchema.safeParse(params.householdId);
    if (!parsedId.success) throw AppError.validation("Invalid householdId");
    const prefs = await notificationPreferencesService.get(
      parsedId.data,
      auth.user.id
    );
    return ok(prefs);
  })
  .patch("/", async ({ params, body, request }) => {
    const auth = await requireAuth(request);
    const parsedId = uuidSchema.safeParse(params.householdId);
    if (!parsedId.success) throw AppError.validation("Invalid householdId");
    const parsed = updateNotificationPreferencesSchema.safeParse(body);
    if (!parsed.success) {
      throw AppError.validation("Invalid notification preferences");
    }
    const prefs = await notificationPreferencesService.update(
      parsedId.data,
      auth.user.id,
      parsed.data
    );
    return ok(prefs);
  });
