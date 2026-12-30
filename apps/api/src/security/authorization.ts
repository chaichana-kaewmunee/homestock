import { and, eq } from "drizzle-orm";
import type { HouseholdRole } from "@homestock/shared";
import { db } from "../db/client";
import { householdMembers, households, users } from "../db/schema/index";
import { AppError } from "../lib/errors";

type DbTx = Parameters<Parameters<typeof db.transaction>[0]>[0];

export type PermissionAction =
  | "household:view"
  | "household:update"
  | "household:delete"
  | "members:view"
  | "members:invite"
  | "members:change_role"
  | "members:remove"
  | "categories:manage"
  | "inventory:view"
  | "inventory:create"
  | "inventory:update"
  | "inventory:delete"
  | "inventory_history:view"
  | "shopping:manage"
  | "notifications:view"
  | "notifications:preferences"
  | "audit_logs:view";

const ROLE_PERMISSIONS: Record<HouseholdRole, ReadonlySet<PermissionAction>> = {
  owner: new Set<PermissionAction>([
    "household:view",
    "household:update",
    "household:delete",
    "members:view",
    "members:invite",
    "members:change_role",
    "members:remove",
    "categories:manage",
    "inventory:view",
    "inventory:create",
    "inventory:update",
    "inventory:delete",
    "inventory_history:view",
    "shopping:manage",
    "notifications:view",
    "notifications:preferences",
    "audit_logs:view",
  ]),
  admin: new Set<PermissionAction>([
    "household:view",
    "household:update",
    "members:view",
    "members:invite",
    "members:change_role",
    "members:remove",
    "categories:manage",
    "inventory:view",
    "inventory:create",
    "inventory:update",
    "inventory:delete",
    "inventory_history:view",
    "shopping:manage",
    "notifications:view",
    "notifications:preferences",
    "audit_logs:view",
  ]),
  member: new Set<PermissionAction>([
    "household:view",
    "members:view",
    "inventory:view",
    "inventory:create",
    "inventory:update",
    "inventory:delete",
    "inventory_history:view",
    "shopping:manage",
    "notifications:view",
    "notifications:preferences",
  ]),
};

export function hasPermission(role: HouseholdRole, action: PermissionAction): boolean {
  return ROLE_PERMISSIONS[role].has(action);
}

export function assertCanManageTargetMember(
  actorRole: HouseholdRole,
  targetRole: HouseholdRole,
  newRole?: HouseholdRole
): void {
  if (actorRole === "member") {
    throw AppError.forbidden("Members cannot manage other household members");
  }
  if (actorRole === "admin") {
    if (targetRole === "owner") {
      throw AppError.forbidden("Admins cannot modify or remove an owner");
    }
    if (targetRole === "admin") {
      throw AppError.forbidden("Admins cannot modify or remove another admin");
    }
    if (newRole === "owner") {
      throw AppError.forbidden("Admins cannot promote a member to owner");
    }
    if (newRole === "admin") {
      throw AppError.forbidden("Only owners can promote a member to admin");
    }
  }
}

export interface MembershipContext {
  householdId: string;
  userId: string;
  role: HouseholdRole;
}

export const authorizationService = {
  async getMembership(householdId: string, userId: string): Promise<MembershipContext | null> {
    const [row] = await db
      .select({
        householdId: householdMembers.householdId,
        userId: householdMembers.userId,
        role: householdMembers.role,
      })
      .from(householdMembers)
      .innerJoin(users, eq(householdMembers.userId, users.id))
      .where(
        and(
          eq(householdMembers.householdId, householdId),
          eq(householdMembers.userId, userId),
          eq(users.isActive, true)
        )
      )
      .limit(1);

    return row ?? null;
  },

  async requirePermission(
    householdId: string,
    userId: string,
    action: PermissionAction
  ): Promise<MembershipContext> {
    const membership = await this.getMembership(householdId, userId);
    if (!membership) {
      // Return 404 to prevent household existence enumeration across tenants
      throw AppError.notFound("Household not found");
    }
    if (!hasPermission(membership.role, action)) {
      throw AppError.forbidden();
    }
    return membership;
  },

  /**
   * Re-verifies active household membership and permission inside a write transaction.
   * Takes a FOR SHARE lock on the household row so concurrent normal mutations do not
   * block each other while strictly serializing against FOR UPDATE membership removal,
   * role demotion, and household deletion (closing TOCTOU authorization windows).
   */
  async requirePermissionTx(
    tx: DbTx,
    householdId: string,
    userId: string,
    action: PermissionAction
  ): Promise<MembershipContext> {
    const [lockedHousehold] = await tx
      .select({ id: households.id })
      .from(households)
      .where(eq(households.id, householdId))
      .for("share")
      .limit(1);

    if (!lockedHousehold) {
      throw AppError.notFound("Household not found");
    }

    const [row] = await tx
      .select({
        householdId: householdMembers.householdId,
        userId: householdMembers.userId,
        role: householdMembers.role,
      })
      .from(householdMembers)
      .innerJoin(users, eq(householdMembers.userId, users.id))
      .where(
        and(
          eq(householdMembers.householdId, householdId),
          eq(householdMembers.userId, userId),
          eq(users.isActive, true)
        )
      )
      .limit(1);

    if (!row) {
      throw AppError.notFound("Household not found");
    }
    if (!hasPermission(row.role, action)) {
      throw AppError.forbidden();
    }
    return row;
  },
};
