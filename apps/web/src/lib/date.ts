function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

const DATE_ONLY_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;

/**
 * Formats a YYYY-MM-DD date string or ISO timestamp as DD/MM/YYYY.
 * Date-only strings are parsed literally to avoid timezone off-by-one shifts.
 */
export function formatDate(
  value: string | Date | null | undefined,
  fallback = "—"
): string {
  if (!value) return fallback;
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (!trimmed) return fallback;
    const match = DATE_ONLY_PATTERN.exec(trimmed);
    if (match) {
      return `${match[3]}/${match[2]}/${match[1]}`;
    }
    const parsed = new Date(trimmed);
    if (Number.isNaN(parsed.getTime())) return trimmed;
    return `${pad2(parsed.getDate())}/${pad2(parsed.getMonth() + 1)}/${parsed.getFullYear()}`;
  }
  if (Number.isNaN(value.getTime())) return fallback;
  return `${pad2(value.getDate())}/${pad2(value.getMonth() + 1)}/${value.getFullYear()}`;
}

/**
 * Formats an ISO timestamp or Date as DD/MM/YYYY HH:mm (24-hour local time).
 */
export function formatDateTime(
  value: string | Date | null | undefined,
  fallback = "—"
): string {
  if (!value) return fallback;
  const parsed = typeof value === "string" ? new Date(value) : value;
  if (Number.isNaN(parsed.getTime())) {
    return typeof value === "string" ? value : fallback;
  }
  return `${pad2(parsed.getDate())}/${pad2(parsed.getMonth() + 1)}/${parsed.getFullYear()} ${pad2(parsed.getHours())}:${pad2(parsed.getMinutes())}`;
}
