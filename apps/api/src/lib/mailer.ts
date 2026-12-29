import { createHmac } from "node:crypto";
import { config } from "../config/env";
import { logger } from "./logger";

export interface EmailMessage {
  to: string;
  subject: string;
  text: string;
  html?: string;
}

export interface Mailer {
  send(message: EmailMessage): Promise<{ delivered: boolean }>;
  sendPasswordResetEmail(opts: {
    to: string;
    resetToken: string;
    expiresInMinutes: number;
  }): Promise<{ delivered: boolean }>;
  sendInvitationEmail(opts: {
    to: string;
    householdId: string;
    role: "admin" | "member";
    inviteToken: string;
    expiresAt: Date;
  }): Promise<{ delivered: boolean }>;
}

const MAIL_TIMEOUT_MS = 5000;

async function sendViaWebhook(message: EmailMessage): Promise<{ delivered: boolean }> {
  const url = config.mailWebhookUrl;
  if (!url) {
    // Do NOT log raw tokens or email body content; log safe delivery metadata only.
    logger.info("Mail webhook not configured; skipping outbound email", {
      subject: message.subject,
      hasRecipient: message.to.length > 0,
    });
    return { delivered: false };
  }

  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), MAIL_TIMEOUT_MS);
    try {
      const rawBody = JSON.stringify({
        from: config.mailFrom,
        to: message.to,
        subject: message.subject,
        text: message.text,
        ...(message.html ? { html: message.html } : {}),
      });
      const headers: Record<string, string> = {
        "Content-Type": "application/json",
      };
      if (config.webhookSigningSecret) {
        const sig = createHmac("sha256", config.webhookSigningSecret)
          .update(rawBody)
          .digest("hex");
        headers["X-HomeStock-Signature"] = `sha256=${sig}`;
      }
      const res = await fetch(url, {
        method: "POST",
        headers,
        body: rawBody,
        signal: controller.signal,
      });
      if (!res.ok) {
        logger.warn("Mail webhook returned non-2xx", {
          status: res.status,
          subject: message.subject,
        });
        return { delivered: false };
      }
      return { delivered: true };
    } finally {
      clearTimeout(timeout);
    }
  } catch (err: unknown) {
    logger.warn("Mail webhook delivery failed", {
      subject: message.subject,
      error: err instanceof Error ? err.message : String(err),
    });
    return { delivered: false };
  }
}

export const mailer: Mailer = {
  send: sendViaWebhook,

  async sendPasswordResetEmail({ to, resetToken, expiresInMinutes }) {
    const resetUrl = `${config.webOrigin}/reset-password?token=${encodeURIComponent(resetToken)}`;
    return sendViaWebhook({
      to,
      subject: "Reset your HomeStock password",
      text: `Use the following link to reset your password (expires in ${expiresInMinutes} minutes):\n\n${resetUrl}\n\nIf you did not request this, you can safely ignore this email.`,
    });
  },

  async sendInvitationEmail({ to, householdId, role, inviteToken, expiresAt }) {
    const inviteUrl = `${config.webOrigin}/households/accept-invite?token=${encodeURIComponent(inviteToken)}`;
    return sendViaWebhook({
      to,
      subject: "You have been invited to a HomeStock household",
      text: `You have been invited to join a HomeStock household (${householdId}) as ${role}.\n\nAccept link: ${inviteUrl}\nExpires at: ${expiresAt.toISOString()}`,
    });
  },
};
