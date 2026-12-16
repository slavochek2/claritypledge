/**
 * @file registration-landing.ts
 * @description P1855: where a successful registration lands. ONE answer for every flow, every form answer and every link: the
 * confirmation. A `returnTo` never replaces it; it travels with it and becomes its way on. Used by the event page and by the
 * sign-up callback, so this file stays free of React and of page code.
 */

import { isSafeRedirectPath } from '@/auth/redirect-allowlist';

/** Accepts only a safe relative path under `/events/${slug}/` (rejects open redirects and traversal, encoded ones too). P1746. */
export function safeEventReturnTo(raw: string | null | undefined, slug: string | undefined): string | null {
  if (!raw || !slug) return null;
  if (!raw.startsWith(`/events/${slug}/`)) return null;
  if (!isSafeRedirectPath(raw) || raw.includes('\\') || raw.includes('..') || /[\r\n]/.test(raw)) return null;
  return raw;
}

const withReturnTo = (path: string, slug: string | undefined, rawReturnTo: string | null | undefined, joiner: '?' | '&') => {
  const returnTo = safeEventReturnTo(rawReturnTo, slug);
  return returnTo ? `${path}${joiner}returnTo=${encodeURIComponent(returnTo)}` : path;
};

/** The confirmation, for every successful registration. */
export const registrationLanding = (slug: string | undefined, rawReturnTo?: string | null): string =>
  withReturnTo(`/events/${slug}/confirm`, slug, rawReturnTo, '?');

/** The event page, where a registration the sign-up callback could not finish goes on (the form, the waiting list, the refusal). */
export const registrationContinues = (slug: string, rawReturnTo?: string | null): string =>
  withReturnTo(`/events/${slug}?action=rsvp`, slug, rawReturnTo, '&');

/** The route state of a landing whose registration has just succeeded: the confirmation shows at once, without checking the place. */
export const JUST_REGISTERED = { registered: true } as const;

/** An event address in a sign-in link: its slug, read from the path alone, and the `returnTo` it carries. */
export function eventRedirectParts(redirectPath: string): { slug: string; returnTo: string | null } {
  const url = redirectPath.split('#')[0] ?? '';
  const cut = url.indexOf('?');
  const path = cut < 0 ? url : url.slice(0, cut);
  const slug = path.split('/')[2] ?? '';
  return { slug, returnTo: safeEventReturnTo(cut < 0 ? null : new URLSearchParams(url.slice(cut)).get('returnTo'), slug) };
}
