import { and, desc, eq, gt, isNull } from "drizzle-orm";
import type { InvitationDTO } from "@homestock/shared";
import { db } from "../../db/client";
import { householdMembers, invitations } from "../../db/schema/index";
import { AppError } from "../../lib/errors";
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
  async list(householdId: string, actorUserId: string): Promise<InvitationDTO[]> {
    await authorizationService.requirePermission(
      householdId,
      actorUserId,
      "members:invite"
    );

    const rows = await db
      .select()
      .from(invitations)
      .where(eq(invitations.householdId, householdId))
      .orderBy(desc(invitations.createdAt));

    return rows.map(toInvitationDTO);
  },

  async create(
    householdId: string,
    actorUserId: string,
    input: { invitedEmail: string; role: "admin" | "member"; expiresInDays: number },
    meta: RequestMeta
  ): Promise<{ invitation: InvitationDTO; inviteToken: string }> {
    await authorizationService.requirePermission(
      householdId,
      actorUserId,
      "members:invite"
    );

    const limit = await distributedRateLimiter.check(
      `invite:create:${householdId}`,
      20,
      3600
    );
    if (!limit.allowed) {
      throw AppError.rateLimited("Invitation limit reached; please try again later");
    }

    const rawToken = generateOpaqueToken(32);
    const tokenHash = sha256Hex(rawToken);
    const expiresAt = new Date(Date.now() + input.expiresInDays * 86_400_000);
    const invitedEmail = input.invitedEmail.trim().toLowerCase();

    const [created] = await db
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

    if (!created) {
      throw AppError.internal("Failed to create invitation");
    }

    await auditLogService.record({
      householdId,
      actorUserId,
      action: "invitation.created",
      resourceType: "invitation",
      resourceId: created.id,
      metadata: { invitedEmail, role: input.role, expiresAt: expiresAt.toISOString() },
      ipAddress: meta.ipAddress,
      userAgent: meta.userAgent,
    });

    return {
      invitation: toInvitationDTO(created),
      inviteToken: rawToken,
    };
  },

  async revoke(
    householdId: string,
    invitationId: string,
    actorUserId: string,
    meta: RequestMeta
  ): Promise<InvitationDTO> {
    await authorizationService.requirePermission(
      householdId,
      actorUserId,
      "members:invite"
    );

    const [revoked] = await db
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

    if (!revoked) {
      throw AppError.notFound("Active invitation not found");
    }

    await auditLogService.record({
      householdId,
      actorUserId,
      action: "invitation.revoked",
      resourceType: "invitation",
      resourceId: invitationId,
      ipAddress: meta.ipAddress,
      userAgent: meta.userAgent,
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
        .limit(1);

      if (!candidate) {
        throw new AppError(
          "INVITATION_INVALID",
          "Invitation token is invalid",
          404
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

      if (candidate.invitedEmail.toLowerCase() !== userEmail) {
        throw new AppError(
          "INVITATION_EMAIL_MISMATCH",
          "This invitation was issued for a different email address",
          403
        );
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

      await tx
        .insert(householdMembers)
        .values({
          householdId: claimed.householdId,
          userId: user.id,
          role: claimed.role,
        })
        .onConflictDoNothing();

      return claimed;
    });

    await auditLogService.record({
      householdId: accepted.householdId,
      actorUserId: user.id,
      action: "invitation.accepted",
      resourceType: "invitation",
      resourceId: accepted.id,
      metadata: { role: accepted.role },
      ipAddress: meta.ipAddress,
      userAgent: meta.userAgent,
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
