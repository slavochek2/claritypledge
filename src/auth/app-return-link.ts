/**
 * @file app-return-link.ts
 * @description P1738: the link on the Google return page. Chrome keeps a plain link to the same site in Chrome
 * (seen on the phone), so it is an Android intent link that names the app package.
 */
import { STORE_APP_PACKAGE } from '@/lib/store-app';
import { safeLinkHref } from '@/app/prototypes/events/location-utils';

/** The app that opens: the test app on the test site (its package ends in .test), otherwise the store app. */
function appPackage(host: string): string {
  return host.startsWith('app-test.') ? `${STORE_APP_PACKAGE}.test` : STORE_APP_PACKAGE;
}

/** An Android intent link to this same address in the app; Chrome opens the named app instead of staying. */
export function backToAppHref(href: string): string | undefined {
  if (!safeLinkHref(href)) return undefined;
  let u: URL;
  try { u = new URL(href); } catch { return undefined; }
  if (u.protocol !== 'https:') return undefined;
  // The intent link uses the fragment itself, so a fragment (an error from Google) moves into the query.
  const extra = u.hash.slice(1);
  const query = extra ? `${u.search ? `${u.search}&` : '?'}${extra}` : u.search;
  return `intent://${u.host}${u.pathname}${query}#Intent;scheme=https;package=${appPackage(u.hostname)};end`;
}
