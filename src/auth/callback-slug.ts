/** Profile handle helpers of the sign-in callback. */
import { isGuestSlug } from '@/app/data/guest-account';

/** Escape special characters for use in regex patterns */
export function escapeRegex(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** Escape special characters for use in PostgreSQL LIKE patterns */
export function escapeLikePattern(str: string): string {
  return str.replace(/[%_\\]/g, '\\$&');
}

/** The handle a returning person keeps. P1809: a guest's placeholder handle is not kept, so signing up gives a real one. */
export function keptSlug(slug: string | null | undefined): string | null {
  return slug && !isGuestSlug(slug) ? slug : null;
}
