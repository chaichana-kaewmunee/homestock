import { createHmac } from "node:crypto";
import { config } from "../config/env";
import { sanitizeErrorMessage } from "./errors";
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
  sendEmailVerificationEmail(opts: {
    to: string;
    verifyToken: string;
    expiresInHours: number;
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
const RESEND_API_URL = "https://api.resend.com/emails";

export type MailFetchLike = (
  input: string | URL | Request,
  init?: RequestInit
) => Promise<Response>;

export async function sendViaResend(
  message: EmailMessage,
  opts: { apiKey: string; from: string; fetchImpl?: MailFetchLike }
): Promise<{ delivered: boolean }> {
  const fetchImpl = opts.fetchImpl ?? fetch;
  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), MAIL_TIMEOUT_MS);
    try {
      const res = await fetchImpl(RESEND_API_URL, {
        method: "POST",
        redirect: "error",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${opts.apiKey}`,
        },
        body: JSON.stringify({
          from: opts.from,
          to: [message.to],
          subject: message.subject,
          text: message.text,
          ...(message.html ? { html: message.html } : {}),
        }),
        signal: controller.signal,
      });
      if (!res.ok) {
        logger.warn("Resend API returned non-2xx", {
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
    logger.warn("Resend API delivery failed", {
      subject: message.subject,
      error: sanitizeErrorMessage(err),
    });
    return { delivered: false };
  }
}

export async function sendViaWebhook(
  message: EmailMessage,
  opts?: {
    url?: string;
    from?: string;
    signingSecret?: string;
    fetchImpl?: MailFetchLike;
  }
): Promise<{ delivered: boolean }> {
  const url = opts?.url ?? config.mailWebhookUrl;
  if (!url) {
    // Do NOT log raw tokens or email body content; log safe delivery metadata only.
    logger.info("Mail provider not configured; skipping outbound email", {
      subject: message.subject,
      hasRecipient: message.to.length > 0,
    });
    return { delivered: false };
  }

  const from = opts?.from ?? config.mailFrom;
  const signingSecret = opts?.signingSecret ?? config.webhookSigningSecret;
  const fetchImpl = opts?.fetchImpl ?? fetch;

  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), MAIL_TIMEOUT_MS);
    try {
      const rawBody = JSON.stringify({
        from,
        to: message.to,
        subject: message.subject,
        text: message.text,
        ...(message.html ? { html: message.html } : {}),
      });
      const headers: Record<string, string> = {
        "Content-Type": "application/json",
      };
      if (signingSecret) {
        const timestamp = String(Math.floor(Date.now() / 1000));
        const sig = createHmac("sha256", signingSecret)
          .update(`${timestamp}.${rawBody}`)
          .digest("hex");
        headers["X-HomeStock-Timestamp"] = timestamp;
        headers["X-HomeStock-Signature"] = `sha256=${sig}`;
      }
      const res = await fetchImpl(url, {
        method: "POST",
        redirect: "error",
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
      error: sanitizeErrorMessage(err),
    });
    return { delivered: false };
  }
}

async function deliverEmail(message: EmailMessage): Promise<{ delivered: boolean }> {
  if (config.resendApiKey) {
    return sendViaResend(message, {
      apiKey: config.resendApiKey,
      from: config.mailFrom,
    });
  }
  return sendViaWebhook(message);
}

export function hasConfiguredMailProvider(): boolean {
  return Boolean(config.resendApiKey || config.mailWebhookUrl);
}

export const mailer: Mailer = {
  send: deliverEmail,

  async sendPasswordResetEmail({ to, resetToken, expiresInMinutes }) {
    const resetUrl = `${config.webOrigin}/reset-password?token=${encodeURIComponent(resetToken)}`;
    return deliverEmail({
      to,
      subject: "Reset your HomeStock password",
      text: `Use the following link to reset your password (expires in ${expiresInMinutes} minutes):\n\n${resetUrl}\n\nIf you did not request this, you can safely ignore this email.`,
    });
  },

  async sendEmailVerificationEmail({ to, verifyToken, expiresInHours }) {
    const verifyUrl = `${config.webOrigin}/verify-email?token=${encodeURIComponent(verifyToken)}`;
    return deliverEmail({
      to,
      subject: "Verify your HomeStock email address",
      text: `Verify your email address using the link below (expires in ${expiresInHours} hours):\n\n${verifyUrl}\n\nIf you did not create this account, you can safely ignore this email.`,
    });
  },

  async sendInvitationEmail({ to, householdId, role, inviteToken, expiresAt }) {
    const inviteUrl = `${config.webOrigin}/households/accept-invite?token=${encodeURIComponent(inviteToken)}`;
    return deliverEmail({
      to,
      subject: "You have been invited to a HomeStock household",
      text: `You have been invited to join a HomeStock household (${householdId}) as ${role}.\n\nAccept link: ${inviteUrl}\nExpires at: ${expiresAt.toISOString()}`,
    });
  },
};
