import type { StatusLevel } from '../types';

/** Whole days left, or null when the date is missing or unreadable. */
export function expirationDays(expiresAt: string | null | undefined, now = new Date()): number | null {
  if (!expiresAt) {
    return null;
  }

  const expires = new Date(expiresAt).getTime();

  if (!Number.isFinite(expires)) {
    return null;
  }

  return Math.ceil((expires - now.getTime()) / 86_400_000);
}

export function expirationStatus(days: number | null): StatusLevel {
  if (days === null) {
    return 'unknown';
  }

  if (days < 7) {
    return 'failed';
  }

  if (days < 30) {
    return 'warning';
  }

  return 'healthy';
}
