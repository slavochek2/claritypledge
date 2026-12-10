/**
 * @file app-link-rules.ts
 * @description P1738 Solution 11 (D19, D20), the website's half of `app-link-rules.json`, which the Android app
 * reads too (`LinkRules.java`). Decides whether the "open the app" banner may show for the address the browser
 * first opened, and builds the banner's Chrome intent link.
 */
import rules from './app-link-rules.json';

/** A file of the site, by a known static extension (a dotted slug such as /p/jane.doe is a page). Same list as LinkRules.java. */
const FILE = /\.(html|htm|xml|txt|json|webmanifest|ics|pdf|png|jpe?g|gif|svg|webp|ico|js|mjs|css|map|mp3|mp4|webm|wav|ogg|woff2?|ttf|zip)$/;

/**
 * The comparison form the app uses: escapes decoded, repeated "/" collapsed, "." and ".." resolved, no trailing
 * "/", lower case. Null when the path cannot be decoded or holds an encoded "/", "\" or "%".
 */
export function normalisePath(encodedPath: string): string | null {
  if (!encodedPath) return '/';
  if (encodedPath.includes('\\') || /%(2f|5c|25)/i.test(encodedPath)) return null;
  let decoded: string;
  try {
    decoded = decodeURIComponent(encodedPath);
  } catch {
    return null;
  }
  // eslint-disable-next-line no-control-regex
  if (/[\x00-\x1f\x7f]/.test(decoded)) return null;
  const out: string[] = [];
  for (const seg of decoded.split('/')) {
    if (seg === '' || seg === '.') continue;
    if (seg === '..') out.pop();
    else out.push(seg);
  }
  return `/${out.join('/')}`.toLowerCase();
}

function matches(norm: string, list: { paths: string[]; prefixes: string[] }): boolean {
  return list.paths.includes(norm) || list.prefixes.some((p) => norm.startsWith(p) || `${norm}/` === p);
}

/** True when the app hands this path (with its query, `?a=b`) back to the browser (the same answer `LinkRules.check` gives). */
export function isHandBackPath(encodedPath: string, search = ''): boolean {
  const norm = normalisePath(encodedPath);
  if (norm === null) return false;
  if (matches(norm, rules.handBack)) return true;
  const params = [...new URLSearchParams(search).keys()].map((k) => k.toLowerCase());
  if (rules.handBack.withParam.some((r) => r.split('?')[0] === norm && params.includes(r.split('?')[1]))) return true;
  return rules.handBack.fileExtensions && FILE.test(norm.slice(norm.lastIndexOf('/') + 1));
}

/** True when the banner must not show for this first address (sign-in, payment and hand-back pages). */
export function isBannerSkipped(encodedPath: string, search = ''): boolean {
  const norm = normalisePath(encodedPath);
  if (norm === null) return true;
  return matches(norm, rules.bannerSkip) || isHandBackPath(encodedPath, search);
}

/**
 * The banner's button: a Chrome intent link that opens the store app at `target`, falling back to `fallback`
 * (this page) when the app cannot take it. The intent syntax uses `#`, so the target's own fragment is dropped.
 */
export function appIntentUrl(target: { host: string; pathname: string; search: string }, pkg: string, fallback: string): string {
  return `intent://${target.host}${target.pathname}${target.search}#Intent;scheme=https;package=${pkg};S.browser_fallback_url=${encodeURIComponent(fallback)};end`;
}

let first: { host: string; pathname: string; search: string } | null = null;

/** Records the address the browser first opened. Called from main.tsx before the app renders or forwards. */
export function captureFirstAddress(loc: Pick<Location, 'host' | 'pathname' | 'search'> = window.location): void {
  if (!first) first = { host: loc.host, pathname: loc.pathname, search: loc.search };
}

export function firstAddress(): { host: string; pathname: string; search: string } | null {
  return first;
}

export function __resetFirstAddressForTests(): void {
  first = null;
}
