import { and, count, desc, eq, gt, isNull } from "drizzle-orm";
import type { InvitationDTO } from "@homestock/shared";
import { db } from "../../db/client";
import { householdMembers, invitations, users } from "../../db/schema/index";
import { AppError } from "../../lib/errors";
import { config } from "../../config/env";
import { hasConfiguredMailProvider, mailer } from "../../lib/mailer";
import { authorizationService } from "../../security/authorization";
import { generateOpaqueToken, sha256Hex } from "../../security/crypto";
import { distributedRateLimiter } from "../../security/rate-limiter";
import { wsHub } from "../../websocket/hub";
import { auditLogService } from "../audit-logs/service";

interface RequestMeta {
  ipAddress: string | null;
  userAgent: string | null;
}

function toInvitationDTO(row: typeof invitations.$inferSelect): InvitationDTO {
  return {
    id: row.id,
    householdId: row.householdId,
    invitedEmail: row.invitedEmail,
    role: row.role,
    expiresAt: row.expiresAt.toISOString(),
    acceptedAt: row.acceptedAt ? row.acceptedAt.toISOString() : null,
    revokedAt: row.revokedAt ? row.revokedAt.toISOString() : null,
    createdAt: row.createdAt.toISOString(),
  };
}

export const invitationService = {
  async list(
    householdId: string,
    actorUserId: string,
    page = 1,
    pageSize = 50
  ): Promise<{ items: InvitationDTO[]; total: number }> {
    await authorizationService.requirePermission(
      householdId,
      actorUserId,
      "members:invite"
    );

    const offset = (page - 1) * pageSize;

    const [totalRow] = await db
      .select({ total: count() })
      .from(invitations)
      .where(eq(invitations.householdId, householdId));

    const rows = await db
      .select()
      .from(invitations)
      .where(eq(invitations.householdId, householdId))
      .orderBy(desc(invitations.createdAt))
      .limit(pageSize)
      .offset(offset);

    return {
      total: Number(totalRow?.total ?? 0),
      items: rows.map(toInvitationDTO),
    };
  },

  async create(
    householdId: string,
    actorUserId: string,
    input: { invitedEmail: string; role: "admin" | "member"; expiresInDays: number },
    meta: RequestMeta
  ): Promise<{ invitation: InvitationDTO; inviteToken?: string }> {
    const preMembership = await authorizationService.requirePermission(
      householdId,
      actorUserId,
      "members:invite"
    );
    if (preMembership.role === "admin" && input.role === "admin") {
      throw AppError.forbidden("Only owners can invite another admin");
    }

    const limit = await distributedRateLimiter.check(
      `invite:create:${householdId}`,
      20,
      3600
    );
    if (!limit.allowed) {
      throw AppError.rateLimited("Invitation limit reached; please try again later");
    }

    const invitedEmail = input.invitedEmail.trim().toLowerCase();

    const [existingMember] = await db
      .select({ id: householdMembers.id })
      .from(householdMembers)
      .innerJoin(users, eq(householdMembers.userId, users.id))
      .where(
        and(
          eq(householdMembers.householdId, householdId),
          eq(users.email, invitedEmail)
        )
      )
      .limit(1);

    if (existingMember) {
      throw AppError.conflict("User is already a member of this household");
    }

    const rawToken = generateOpaqueToken(32);
    const tokenHash = sha256Hex(rawToken);
    const expiresAt = new Date(Date.now() + input.expiresInDays * 86_400_000);

    const created = await db.transaction(async (tx) => {
      // Re-verify active membership and permission inside transaction to close TOCTOU window
      const membership = await authorizationService.requirePermissionTx(
        tx,
        householdId,
        actorUserId,
        "members:invite"
      );
      if (membership.role === "admin" && input.role === "admin") {
        throw AppError.forbidden("Only owners can invite another admin");
      }

      // Revoke any previous active invitation for the same (householdId, email) (CW-15)
      await tx
        .update(invitations)
        .set({ revokedAt: new Date() })
        .where(
          and(
            eq(invitations.householdId, householdId),
            eq(invitations.invitedEmail, invitedEmail),
            isNull(invitations.acceptedAt),
            isNull(invitations.revokedAt)
          )
        );

      const [row] = await tx
        .insert(invitations)
        .values({
          householdId,
          invitedEmail,
          tokenHash,
          role: input.role,
          expiresAt,
          createdBy: actorUserId,
        })
        .returning();

      if (row) {
        await auditLogService.record(
          {
            householdId,
            actorUserId,
            action: "invitation.created",
            resourceType: "invitation",
            resourceId: row.id,
            metadata: { invitedEmail, role: input.role, expiresAt: expiresAt.toISOString() },
            ipAddress: meta.ipAddress,
            userAgent: meta.userAgent,
          },
          tx
        );
      }

      return row;
    });

    if (!created) {
      throw AppError.internal("Failed to create invitation");
    }

    // Best-effort outbound email notification when MAIL_WEBHOOK_URL is configured (CW-09)
    void mailer.sendInvitationEmail({
      to: invitedEmail,
      householdId,
      role: input.role,
      inviteToken: rawToken,
      expiresAt,
    });

    // SA-11: Omit plaintext invite token from production API responses when outbound
    // email delivery is configured so tokens are not unnecessarily exposed to browsers/logs.
    const exposeToken = !config.isProduction || !hasConfiguredMailProvider();
    return {
      invitation: toInvitationDTO(created),
      ...(exposeToken ? { inviteToken: rawToken } : {}),
    };
  },

  async revoke(
    householdId: string,
    invitationId: string,
    actorUserId: string,
    meta: RequestMeta
  ): Promise<InvitationDTO> {
    const revoked = await db.transaction(async (tx) => {
      await authorizationService.requirePermissionTx(
        tx,
        householdId,
        actorUserId,
        "members:invite"
      );

      const [row] = await tx
        .update(invitations)
        .set({ revokedAt: new Date() })
        .where(
          and(
            eq(invitations.id, invitationId),
            eq(invitations.householdId, householdId),
            isNull(invitations.acceptedAt),
            isNull(invitations.revokedAt)
          )
        )
        .returning();

      if (!row) {
        throw AppError.notFound("Active invitation not found");
      }

      await auditLogService.record(
        {
          householdId,
          actorUserId,
          action: "invitation.revoked",
          resourceType: "invitation",
          resourceId: invitationId,
          ipAddress: meta.ipAddress,
          userAgent: meta.userAgent,
        },
        tx
      );

      return row;
    });

    return toInvitationDTO(revoked);
  },

  async accept(
    rawToken: string,
    user: { id: string; email: string },
    meta: RequestMeta
  ): Promise<{ householdId: string; role: "owner" | "admin" | "member" }> {
    const tokenHash = sha256Hex(rawToken.trim());
    const now = new Date();
    const userEmail = user.email.trim().toLowerCase();

    const accepted = await db.transaction(async (tx) => {
      const [candidate] = await tx
        .select()
        .from(invitations)
        .where(eq(invitations.tokenHash, tokenHash))
        .for("update")
        .limit(1);

      if (!candidate) {
        throw new AppError(
          "INVITATION_INVALID",
          "Invitation token is invalid",
          404
        );
      }

      if (candidate.invitedEmail.toLowerCase() !== userEmail) {
        throw new AppError(
          "INVITATION_EMAIL_MISMATCH",
          "This invitation was issued for a different email address",
          403
        );
      }

      if (candidate.revokedAt || candidate.acceptedAt) {
        throw new AppError(
          "INVITATION_INVALID",
          "Invitation has already been used or revoked",
          409
        );
      }

      if (candidate.expiresAt.getTime() <= now.getTime()) {
        throw new AppError(
          "INVITATION_EXPIRED",
          "Invitation has expired",
          410
        );
      }

      // HS-01: Require verified email ownership before accepting household invitations
      const [userRow] = await tx
        .select({ emailVerifiedAt: users.emailVerifiedAt })
        .from(users)
        .where(eq(users.id, user.id))
        .limit(1);
      if (!userRow?.emailVerifiedAt) {
        throw AppError.forbidden(
          "Please verify your email address before accepting an invitation"
        );
      }

      const [alreadyMember] = await tx
        .select({ id: householdMembers.id })
        .from(householdMembers)
        .where(
          and(
            eq(householdMembers.householdId, candidate.householdId),
            eq(householdMembers.userId, user.id)
          )
        )
        .limit(1);

      if (alreadyMember) {
        throw AppError.conflict("You are already a member of this household");
      }

      // Atomic single-use claim prevents concurrent double-accept race conditions
      const [claimed] = await tx
        .update(invitations)
        .set({ acceptedAt: now })
        .where(
          and(
            eq(invitations.id, candidate.id),
            isNull(invitations.acceptedAt),
            isNull(invitations.revokedAt),
            gt(invitations.expiresAt, now)
          )
        )
        .returning();

      if (!claimed) {
        throw new AppError(
          "INVITATION_INVALID",
          "Invitation is no longer available",
          409
        );
      }

      const [insertedMember] = await tx
        .insert(householdMembers)
        .values({
          householdId: claimed.householdId,
          userId: user.id,
          role: claimed.role,
        })
        .onConflictDoNothing()
        .returning({ id: householdMembers.id });

      if (!insertedMember) {
        throw AppError.conflict("You are already a member of this household");
      }

      await auditLogService.record(
        {
          householdId: claimed.householdId,
          actorUserId: user.id,
          action: "invitation.accepted",
          resourceType: "invitation",
          resourceId: claimed.id,
          metadata: { role: claimed.role },
          ipAddress: meta.ipAddress,
          userAgent: meta.userAgent,
        },
        tx
      );

      return claimed;
    });

    wsHub.publishToHousehold(accepted.householdId, "household.member.updated", {
      userId: user.id,
      role: accepted.role,
      joined: true,
    });

    return {
      householdId: accepted.householdId,
      role: accepted.role,
    };
  },
};
