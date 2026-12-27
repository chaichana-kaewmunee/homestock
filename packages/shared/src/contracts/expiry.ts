import type { ExpiryStatus } from "../enums/index";

/**
 * Returns today's calendar date (YYYY-MM-DD) in the specified IANA timezone.
 */
export function getLocalDateString(timezone: string, now: Date = new Date()): string {
  const formatter = new Intl.DateTimeFormat("en-CA", {
    timeZone: timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });
  return formatter.format(now);
}

/**
 * Difference in calendar days: (targetDate - baseDate).
 * Both arguments MUST be valid YYYY-MM-DD strings.
 */
export function diffCalendarDays(targetDate: string, baseDate: string): number {
  const targetMs = Date.parse(`${targetDate}T00:00:00Z`);
  const baseMs = Date.parse(`${baseDate}T00:00:00Z`);
  return Math.round((targetMs - baseMs) / 86_400_000);
}

export function calculateExpiryStatus(
  expiryDate: string | null,
  timezone: string,
  expiringSoonDays: number,
  now: Date = new Date()
): { status: ExpiryStatus; daysUntilExpiry: number | null } {
  if (!expiryDate) {
    return { status: "no_expiry", daysUntilExpiry: null };
  }
  const today = getLocalDateString(timezone, now);
  const daysUntilExpiry = diffCalendarDays(expiryDate, today);

  if (daysUntilExpiry < 0) {
    return { status: "expired", daysUntilExpiry };
  }
  if (daysUntilExpiry <= expiringSoonDays) {
    return { status: "expiring_soon", daysUntilExpiry };
  }
  return { status: "normal", daysUntilExpiry };
}

export function roundQuantity(value: number): number {
  return Math.round(value * 1000) / 1000;
}
