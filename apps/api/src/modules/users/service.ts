import { eq } from "drizzle-orm";
import type { UserDTO } from "@homestock/shared";
import { db } from "../../db/client";
import { users } from "../../db/schema/index";
import { AppError } from "../../lib/errors";
import { auditLogService } from "../audit-logs/service";
import { authService } from "../auth/service";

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

    await db
      .update(users)
      .set({ passwordHash: newHash, updatedAt: new Date() })
      .where(eq(users.id, userId));

    const newSessionToken = await authService.rotateSessionAfterPasswordChange(
      userId,
      meta
    );

    await auditLogService.record({
      actorUserId: userId,
      action: "user.password_changed",
      resourceType: "user",
      resourceId: userId,
      ipAddress: meta.ipAddress,
      userAgent: meta.userAgent,
    });

    return newSessionToken;
  },
};
