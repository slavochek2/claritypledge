/**
 * @file sentry-release.ts
 * @description P1870 B1: the Sentry release this page belongs to, read from index.html. The build writes it there
 * (src/pwa/sentry-release.ts) rather than into the JS files, so a deploy that changes no app code renames no file.
 */

/** Must equal SENTRY_RELEASE_META_NAME in src/pwa/sentry-release.ts (asserted by test). */
export const SENTRY_RELEASE_META_NAME = 'sentry-release';

/** The release named in the page, or undefined (local builds name none; Sentry then reports no release). */
export function readSentryRelease(doc: Document = document): string | undefined {
  const content = doc.querySelector<HTMLMetaElement>(`meta[name="${SENTRY_RELEASE_META_NAME}"]`)?.content?.trim();
  return content || undefined;
}
