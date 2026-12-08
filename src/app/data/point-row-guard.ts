import * as Sentry from '@sentry/react';

/** P1804: a logged-out visitor once got a point row without `statement` (the stored row had it) and the
 *  embed crashed. Such a row is "not found"; its key names (never values) go to Sentry so a recurrence
 *  explains itself. Same defence as P1795's event reads. A falsy row is simply not found. */
export function isUsablePointRow(data: unknown): boolean {
  if (!data) return false;
  if (typeof (data as { statement?: unknown }).statement === 'string') return true;
  Sentry.captureMessage('P1804: point row without statement', {
    level: 'warning',
    extra: { keys: typeof data === 'object' ? Object.keys(data as object).slice(0, 50) : [] },
  });
  return false;
}
