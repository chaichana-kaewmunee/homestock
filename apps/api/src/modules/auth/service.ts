import { and, eq, isNull } from "drizzle-orm";
import type { UserDTO } from "@homestock/shared";
import { config } from "../../config/env";
import { db } from "../../db/client";
import { sessions, users } from "../../db/schema/index";
import { AppError, isPgErrorCode } from "../../lib/errors";
import { generateOpaqueToken, sha256Hex } from "../../security/crypto";
import { wsHub } from "../../websocket/hub";
import { auditLogService } from "../audit-logs/service";

interface RequestMeta {
  ipAddress: string | null;
  userAgent: string | null;
}

let dummyPasswordHashPromise: Promise<string> | null = null;
function getDummyPasswordHash(): Promise<string> {
  if (!dummyPasswordHashPromise) {
    dummyPasswordHashPromise = Bun.password.hash(
      "homestock-dummy-timing-guard",
      { algorithm: "argon2id" }
    );
  }
  return dummyPasswordHashPromise;
}

function toUserDTO(user: typeof users.$inferSelect): UserDTO {
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    isActive: user.isActive,
    createdAt: user.createdAt.toISOString(),
  };
}

async function createSession(userId: string, meta: RequestMeta): Promise<string> {
  const rawToken = generateOpaqueToken(32);
  const tokenHash = sha256Hex(rawToken);
  const expiresAt = new Date(Date.now() + config.sessionMaxAgeSeconds * 1000);

  await db.insert(sessions).values({
    userId,
    tokenHash,
    ipAddress: meta.ipAddress,
    userAgent: meta.userAgent,
    expiresAt,
  });

  return rawToken;
}

export const authService = {
  async register(
    input: { name: string; email: string; password: string },
    meta: RequestMeta
  ): Promise<{ user: UserDTO; sessionToken: string }> {
    const email = input.email.trim().toLowerCase();
    const passwordHash = await Bun.password.hash(input.password, {
      algorithm: "argon2id",
    });

    try {
      const [created] = await db
        .insert(users)
        .values({
          name: input.name.trim(),
          email,
          passwordHash,
          isActive: true,
        })
        .returning();

      if (!created) {
        throw AppError.internal("Unable to create user");
      }

      const sessionToken = await createSession(created.id, meta);

      await auditLogService.record({
        actorUserId: created.id,
        action: "auth.register",
        resourceType: "user",
        resourceId: created.id,
        metadata: { email: created.email },
        ipAddress: meta.ipAddress,
        userAgent: meta.userAgent,
      });

      return { user: toUserDTO(created), sessionToken };
    } catch (err: unknown) {
      if (isPgErrorCode(err, "23505")) {
        throw AppError.conflict("An account with this email already exists");
      }
      throw err;
    }
  },

  async login(
    input: { email: string; password: string },
    meta: RequestMeta
  ): Promise<{ user: UserDTO; sessionToken: string }> {
    const email = input.email.trim().toLowerCase();
    const [user] = await db
      .select()
      .from(users)
      .where(eq(users.email, email))
      .limit(1);

    if (!user) {
      // Mitigate login timing side-channel by executing Argon2id verify on unknown emails
      await Bun.password.verify(input.password, await getDummyPasswordHash());
      await auditLogService.record({
        action: "auth.login_failed",
        resourceType: "auth",
        metadata: { reason: "unknown_email" },
        ipAddress: meta.ipAddress,
        userAgent: meta.userAgent,
      });
      throw AppError.invalidCredentials();
    }

    const passwordValid = await Bun.password.verify(
      input.password,
      user.passwordHash
    );
    if (!passwordValid) {
      await auditLogService.record({
        actorUserId: user.id,
        action: "auth.login_failed",
        resourceType: "auth",
        metadata: { reason: "invalid_password" },
        ipAddress: meta.ipAddress,
        userAgent: meta.userAgent,
      });
      throw AppError.invalidCredentials();
    }

    if (!user.isActive) {
      await auditLogService.record({
        actorUserId: user.id,
        action: "auth.login_blocked_disabled",
        resourceType: "auth",
        ipAddress: meta.ipAddress,
        userAgent: meta.userAgent,
      });
      throw new AppError(
        "ACCOUNT_DISABLED",
        "This account has been disabled",
        403
      );
    }

    // Rotate / issue a brand new session on every login (prevents session fixation)
    const sessionToken = await createSession(user.id, meta);

    await auditLogService.record({
      actorUserId: user.id,
      action: "auth.login_success",
      resourceType: "session",
      ipAddress: meta.ipAddress,
      userAgent: meta.userAgent,
    });

    return { user: toUserDTO(user), sessionToken };
  },

  async logout(sessionId: string, userId: string, meta: RequestMeta): Promise<void> {
    await db
      .update(sessions)
      .set({ revokedAt: new Date() })
      .where(and(eq(sessions.id, sessionId), isNull(sessions.revokedAt)));

    wsHub.disconnectSession(sessionId);

    await auditLogService.record({
      actorUserId: userId,
      action: "auth.logout",
      resourceType: "session",
      resourceId: sessionId,
      ipAddress: meta.ipAddress,
      userAgent: meta.userAgent,
    });
  },

  async logoutAll(userId: string, meta: RequestMeta): Promise<void> {
    await db
      .update(sessions)
      .set({ revokedAt: new Date() })
      .where(and(eq(sessions.userId, userId), isNull(sessions.revokedAt)));

    wsHub.disconnectUser(userId);

    await auditLogService.record({
      actorUserId: userId,
      action: "auth.logout_all",
      resourceType: "user",
      resourceId: userId,
      ipAddress: meta.ipAddress,
      userAgent: meta.userAgent,
    });
  },

  async rotateSessionAfterPasswordChange(
    userId: string,
    meta: RequestMeta
  ): Promise<string> {
    await db
      .update(sessions)
      .set({ revokedAt: new Date() })
      .where(and(eq(sessions.userId, userId), isNull(sessions.revokedAt)));

    wsHub.disconnectUser(userId);
    return createSession(userId, meta);
  },
};
