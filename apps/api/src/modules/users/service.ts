import { and, eq, isNull } from "drizzle-orm";
import type { UserDTO } from "@homestock/shared";
import { config } from "../../config/env";
import { db } from "../../db/client";
import { sessions, users } from "../../db/schema/index";
import { AppError } from "../../lib/errors";
import { generateOpaqueToken, sha256Hex } from "../../security/crypto";
import { wsHub } from "../../websocket/hub";
import { auditLogService } from "../audit-logs/service";

export const userService = {
  async updateProfile(
    userId: string,
    name: string,
    meta: { ipAddress: string | null; userAgent: string | null }
  ): Promise<UserDTO> {
    const [updated] = await db
      .update(users)
      .set({ name: name.trim(), updatedAt: new Date() })
      .where(eq(users.id, userId))
      .returning();

    if (!updated) {
      throw AppError.notFound("User not found");
    }

    await auditLogService.record({
      actorUserId: userId,
      action: "user.profile_updated",
      resourceType: "user",
      resourceId: userId,
      ipAddress: meta.ipAddress,
      userAgent: meta.userAgent,
    });

    return {
      id: updated.id,
      name: updated.name,
      email: updated.email,
      isActive: updated.isActive,
      emailVerifiedAt: updated.emailVerifiedAt
        ? updated.emailVerifiedAt.toISOString()
        : null,
      createdAt: updated.createdAt.toISOString(),
    };
  },

  async changePassword(
    userId: string,
    currentPassword: string,
    newPassword: string,
    meta: { ipAddress: string | null; userAgent: string | null }
  ): Promise<string> {
    const [user] = await db
      .select()
      .from(users)
      .where(eq(users.id, userId))
      .limit(1);

    if (!user) {
      throw AppError.notFound("User not found");
    }

    const valid = await Bun.password.verify(currentPassword, user.passwordHash);
    if (!valid) {
      throw new AppError(
        "INVALID_CREDENTIALS",
        "Current password is incorrect",
        401
      );
    }

    const newHash = await Bun.password.hash(newPassword, {
      algorithm: "argon2id",
    });

    const newSessionToken = generateOpaqueToken(32);
    const tokenHash = sha256Hex(newSessionToken);
    const now = new Date();
    const expiresAt = new Date(now.getTime() + config.sessionMaxAgeSeconds * 1000);

    // HS-12: Atomically update password, revoke old sessions, issue new session, and audit log
    await db.transaction(async (tx) => {
      await tx
        .update(users)
        .set({ passwordHash: newHash, updatedAt: now })
        .where(eq(users.id, userId));

      await tx
        .update(sessions)
        .set({ revokedAt: now })
        .where(and(eq(sessions.userId, userId), isNull(sessions.revokedAt)));

      await tx.insert(sessions).values({
        userId,
        tokenHash,
        ipAddress: meta.ipAddress,
        userAgent: meta.userAgent,
        expiresAt,
      });

      await auditLogService.record(
        {
          actorUserId: userId,
          action: "user.password_changed",
          resourceType: "user",
          resourceId: userId,
          ipAddress: meta.ipAddress,
          userAgent: meta.userAgent,
        },
        tx
      );
    });

    wsHub.disconnectUser(userId);
    return newSessionToken;
  },
};
