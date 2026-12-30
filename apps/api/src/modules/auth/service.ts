import { and, eq, gt, isNull } from "drizzle-orm";
import type { UserDTO } from "@homestock/shared";
import { config } from "../../config/env";
import { db } from "../../db/client";
import {
  emailVerificationTokens,
  passwordResetTokens,
  sessions,
  users,
} from "../../db/schema/index";
import { AppError, isPgErrorCode } from "../../lib/errors";
import { mailer } from "../../lib/mailer";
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
    emailVerifiedAt: user.emailVerifiedAt
      ? user.emailVerifiedAt.toISOString()
      : null,
    createdAt: user.createdAt.toISOString(),
  };
}

const EMAIL_VERIFICATION_TTL_HOURS = 24;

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

      // Best-effort email verification token issuance (HS-01)
      const verifyToken = generateOpaqueToken(32);
      const verifyHash = sha256Hex(verifyToken);
      const verifyExpiresAt = new Date(
        Date.now() + EMAIL_VERIFICATION_TTL_HOURS * 3_600_000
      );
      await db.insert(emailVerificationTokens).values({
        userId: created.id,
        tokenHash: verifyHash,
        expiresAt: verifyExpiresAt,
      });
      void mailer.sendEmailVerificationEmail({
        to: created.email,
        verifyToken,
        expiresInHours: EMAIL_VERIFICATION_TTL_HOURS,
      });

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
      .where(
        and(
          eq(sessions.id, sessionId),
          eq(sessions.userId, userId),
          isNull(sessions.revokedAt)
        )
      );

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

  /**
   * Issues a single-use, hashed password reset token with short TTL (CW-09).
   * Always succeeds silently for unknown/disabled emails to prevent account enumeration.
   */
  async requestPasswordReset(
    emailInput: string,
    meta: RequestMeta
  ): Promise<{ resetToken?: string }> {
    const email = emailInput.trim().toLowerCase();
    const [user] = await db
      .select({ id: users.id, email: users.email, isActive: users.isActive })
      .from(users)
      .where(eq(users.email, email))
      .limit(1);

    if (!user?.isActive) {
      return {};
    }

    const rawToken = generateOpaqueToken(32);
    const tokenHash = sha256Hex(rawToken);
    const expiresAt = new Date(
      Date.now() + config.passwordResetTtlMinutes * 60_000
    );

    await db.transaction(async (tx) => {
      await tx
        .update(passwordResetTokens)
        .set({ usedAt: new Date() })
        .where(
          and(
            eq(passwordResetTokens.userId, user.id),
            isNull(passwordResetTokens.usedAt)
          )
        );
      await tx.insert(passwordResetTokens).values({
        userId: user.id,
        tokenHash,
        expiresAt,
      });
      await auditLogService.record(
        {
          actorUserId: user.id,
          action: "auth.password_reset_requested",
          resourceType: "user",
          resourceId: user.id,
          ipAddress: meta.ipAddress,
          userAgent: meta.userAgent,
        },
        tx
      );
    });

    void mailer.sendPasswordResetEmail({
      to: user.email,
      resetToken: rawToken,
      expiresInMinutes: config.passwordResetTtlMinutes,
    });

    // Only returned internally for tests/non-prod debugging; route NEVER exposes it.
    return config.isProduction ? {} : { resetToken: rawToken };
  },

  /**
   * Consumes a single-use password reset token, updates password, and revokes
   * all active sessions + WebSocket connections (CW-09).
   */
  async resetPassword(
    rawToken: string,
    newPassword: string,
    meta: RequestMeta
  ): Promise<void> {
    const tokenHash = sha256Hex(rawToken.trim());
    const now = new Date();
    const newPasswordHash = await Bun.password.hash(newPassword, {
      algorithm: "argon2id",
    });

    const userId = await db.transaction(async (tx) => {
      const [consumed] = await tx
        .update(passwordResetTokens)
        .set({ usedAt: now })
        .where(
          and(
            eq(passwordResetTokens.tokenHash, tokenHash),
            isNull(passwordResetTokens.usedAt),
            gt(passwordResetTokens.expiresAt, now)
          )
        )
        .returning({ userId: passwordResetTokens.userId });

      if (!consumed) {
        throw AppError.validation("Invalid or expired password reset token");
      }

      await tx
        .update(users)
        .set({ passwordHash: newPasswordHash, updatedAt: now })
        .where(eq(users.id, consumed.userId));

      await tx
        .update(sessions)
        .set({ revokedAt: now })
        .where(and(eq(sessions.userId, consumed.userId), isNull(sessions.revokedAt)));

      await auditLogService.record(
        {
          actorUserId: consumed.userId,
          action: "auth.password_reset_completed",
          resourceType: "user",
          resourceId: consumed.userId,
          ipAddress: meta.ipAddress,
          userAgent: meta.userAgent,
        },
        tx
      );

      return consumed.userId;
    });

    wsHub.disconnectUser(userId);
  },

  /**
   * Issues a single-use, hashed email verification token (HS-01).
   */
  async requestEmailVerification(
    userId: string,
    meta: RequestMeta
  ): Promise<{ verifyToken?: string }> {
    const [user] = await db
      .select({
        id: users.id,
        email: users.email,
        isActive: users.isActive,
        emailVerifiedAt: users.emailVerifiedAt,
      })
      .from(users)
      .where(eq(users.id, userId))
      .limit(1);

    if (!user?.isActive || user.emailVerifiedAt) {
      return {};
    }

    const rawToken = generateOpaqueToken(32);
    const tokenHash = sha256Hex(rawToken);
    const expiresAt = new Date(
      Date.now() + EMAIL_VERIFICATION_TTL_HOURS * 3_600_000
    );

    await db.transaction(async (tx) => {
      await tx
        .update(emailVerificationTokens)
        .set({ usedAt: new Date() })
        .where(
          and(
            eq(emailVerificationTokens.userId, user.id),
            isNull(emailVerificationTokens.usedAt)
          )
        );
      await tx.insert(emailVerificationTokens).values({
        userId: user.id,
        tokenHash,
        expiresAt,
      });
      await auditLogService.record(
        {
          actorUserId: user.id,
          action: "auth.email_verification_requested",
          resourceType: "user",
          resourceId: user.id,
          ipAddress: meta.ipAddress,
          userAgent: meta.userAgent,
        },
        tx
      );
    });

    void mailer.sendEmailVerificationEmail({
      to: user.email,
      verifyToken: rawToken,
      expiresInHours: EMAIL_VERIFICATION_TTL_HOURS,
    });

    // Only returned internally for tests/non-prod; route NEVER exposes it.
    return config.isProduction ? {} : { verifyToken: rawToken };
  },

  /**
   * Consumes a single-use email verification token and marks users.email_verified_at (HS-01).
   */
  async verifyEmail(rawToken: string, meta: RequestMeta): Promise<UserDTO> {
    const tokenHash = sha256Hex(rawToken.trim());
    const now = new Date();

    const updated = await db.transaction(async (tx) => {
      const [consumed] = await tx
        .update(emailVerificationTokens)
        .set({ usedAt: now })
        .where(
          and(
            eq(emailVerificationTokens.tokenHash, tokenHash),
            isNull(emailVerificationTokens.usedAt),
            gt(emailVerificationTokens.expiresAt, now)
          )
        )
        .returning({ userId: emailVerificationTokens.userId });

      if (!consumed) {
        throw AppError.validation("Invalid or expired email verification token");
      }

      const [user] = await tx
        .update(users)
        .set({ emailVerifiedAt: now, updatedAt: now })
        .where(eq(users.id, consumed.userId))
        .returning();

      if (!user) {
        throw AppError.notFound("User not found");
      }

      await auditLogService.record(
        {
          actorUserId: user.id,
          action: "auth.email_verified",
          resourceType: "user",
          resourceId: user.id,
          ipAddress: meta.ipAddress,
          userAgent: meta.userAgent,
        },
        tx
      );

      return user;
    });

    return toUserDTO(updated);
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
