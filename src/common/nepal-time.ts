export const NEPAL_TZ = 'Asia/Kathmandu';

/**
 * Returns YYYY-MM-DD in Nepal time (UTC+5:45).
 */
export function getNepalDate(date: Date = new Date()): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: NEPAL_TZ,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date);

  const year = parts.find((p) => p.type === 'year')?.value;
  const month = parts.find((p) => p.type === 'month')?.value;
  const day = parts.find((p) => p.type === 'day')?.value;
  return `${year}-${month}-${day}`;
}

/**
 * Returns a human-readable Nepal date/time string.
 */
export function formatNepalDateTime(date: Date = new Date()): string {
  return new Intl.DateTimeFormat('en-GB', {
    timeZone: NEPAL_TZ,
    dateStyle: 'medium',
    timeStyle: 'short',
    hour12: true,
  }).format(date);
}

/**
 * Rounds numeric/Prisma Decimal values to 2 decimal places (NPR).
 */
export function toMoney(value: unknown): number {
  if (value === null || value === undefined) return 0;
  const n = typeof value === 'object' && value !== null && 'toNumber' in value
    ? (value as { toNumber: () => number }).toNumber()
    : Number(value);
  if (!Number.isFinite(n)) return 0;
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

export function isValidDateStr(dateStr?: string): boolean {
  return typeof dateStr === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(dateStr);
}

export function resolveBusinessDate(dateStr?: string): string {
  return isValidDateStr(dateStr) ? dateStr! : getNepalDate();
}
