import { Elysia } from "elysia";
import { uuidSchema } from "@homestock/shared";
import { AppError } from "../../lib/errors";
import { ok } from "../../lib/response";
import { requireAuth } from "../../middleware/auth";
import { dashboardService } from "./service";

export const dashboardRoutes = new Elysia({
  prefix: "/api/households/:householdId/dashboard",
  tags: ["Dashboard"],
}).get("/", async ({ params, request }) => {
  const auth = await requireAuth(request);
  const parsed = uuidSchema.safeParse(params.householdId);
  if (!parsed.success) throw AppError.validation("Invalid householdId");
  const summary = await dashboardService.getSummary(parsed.data, auth.user.id);
  return ok(summary);
});
