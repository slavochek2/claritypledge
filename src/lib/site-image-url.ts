/**
 * P1973: the picture address written into a page's preview tags must be a full address. An app that
 * builds a link preview fetches the picture on its own and has no page to resolve "/banners/x.jpg" against.
 *
 * A value that begins with one "/" is a path on this site and gets the site address in front. Anything else
 * is returned as it is: a full address, and "//host/…", which names another host.
 *
 * The address of an article's author in its search data follows the same rule (P1980).
 *
 * Imports nothing, on purpose: `api/og.ts` loads this file under Node's own resolver (P1201).
 */
export function fullImageUrl(image: string, siteUrl: string): string {
  return /^\/(?!\/)/.test(image) ? `${siteUrl}${image}` : image;
}
