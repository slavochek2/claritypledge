/**
 * Which routes search engines may list, and the server headers that keep the private ones out.
 *
 * Every route pattern the app registers in production is marked here as
 *   public     a page we want found (the sitemap pages and other open pages),
 *   private    an address that must send `X-Robots-Tag: noindex, nofollow`,
 *   unchanged  a route whose indexing this release leaves as it was (redirects, pages with
 *              their own SEO or noindex, and the pages that can show names).
 * `src/tests/p1764-search-visibility.test.ts` reads every route from source and fails on a route
 * missing here and on a stale entry. Dev-only `/tree/*` routes are not in production and are not listed.
 *
 * The private addresses below are turned into `vercel.json` header sources by `expectedHeaderSources`,
 * and the test compares that list with the file.
 */

export type Visibility = 'public' | 'private' | 'unchanged';

export const ROUTE_VISIBILITY: Readonly<Record<string, Visibility>> = {
  // App.tsx
  '/': 'unchanged',
  '/home/*': 'private',
  '/letters': 'private',
  '/docs': 'private',
  '/d/:docId': 'private',
  '/org': 'unchanged',
  '/org/*': 'unchanged',
  '/chats/*': 'private',
  '/builders': 'public',
  '/hiring': 'public',
  '/coach': 'public',
  '/pricing': 'public',
  '/login': 'private',
  '/demo-login': 'private',
  '/signup': 'private',
  '/sign-pledge': 'public',
  '/sign-pledge/confirm': 'private',
  '/me/calibration': 'private',
  '/me': 'private',
  '/sessions': 'private',
  '/p/:id/partners': 'private',
  '/p/:id': 'unchanged',
  '/p/:id/badge': 'unchanged',
  '/p/:id/pledge': 'unchanged',
  '/create': 'private',
  '/agreements/new': 'private',
  '/agreements/new/create': 'private',
  '/agreements/confirm-email': 'private',
  '/agreements/:id': 'private',
  '/agreements/:id/accept': 'private',
  '/agreements/:id/declined': 'private',
  '/blog-subscribed': 'private',
  '/story/:id': 'unchanged',
  '/explain-back/:id': 'private',
  '/point/:id': 'unchanged',
  '/compare/:slug': 'private',
  '/admin/users': 'private',
  '/admin/topics': 'private',
  '/admin/reports': 'private',
  '/admin/support': 'private',
  '/support': 'private',
  '/topics': 'unchanged',
  '/pledgers': 'public',
  '/s/:code': 'unchanged',
  '/clarity-champions': 'unchanged',
  '/understanding-champions': 'unchanged',
  '/donate': 'unchanged',
  '/donate/:amount': 'unchanged',
  '/machines': 'unchanged',
  '/about': 'public',
  '/intro': 'unchanged',
  '/auth/callback': 'private',
  '/auth/app-return': 'private',
  '/auth/event-link': 'private',
  // P1748: a meeting link, or the older 8-hex short event link (one route). Unchanged: it can show the host's name.
  '/m/:code': 'unchanged',
  '/auth/meeting-invite': 'private',
  '/auth/verify': 'private',
  '/manifesto': 'public',
  '/article': 'unchanged',
  '/privacy-policy': 'public',
  '/terms-of-service': 'public',
  '/meet': 'unchanged',
  '/ready': 'unchanged',
  '/prepare': 'unchanged',
  '/co-create': 'private',
  '/demo': 'unchanged',
  '/clarity-demo': 'unchanged',
  '/chat': 'private',
  '/clarity-chat': 'private',
  '/feed': 'unchanged',
  '/video/:videoId': 'unchanged',
  '/stake/:tag': 'unchanged',
  '/p/:handle/canvas/:projectTag': 'private',
  '/feed/:tag': 'unchanged',
  '/live': 'unchanged',
  '/live/:code': 'private',
  '/transcribe': 'private',
  '/transcribe/:code': 'private',
  '/artifacts': 'private',
  '/letters/drafts/:docId': 'private',
  '/letter/:docId/compose': 'private',
  '/letter/:docId/preview': 'private',
  '/letter/:id/overview': 'private',
  '/letter/:id/results': 'private',
  '/letter/:letterId/confirm': 'private',
  '/letter/:id': 'private',
  '/founder': 'public',
  '/events/:slug/room': 'private',
  '/events/:slug/ready': 'private',
  '/events/:slug/meet': 'private',
  '/events/:slug/prepare': 'private',
  '/events/:slug/close': 'private',
  '/events/:slug/host': 'private',
  '/events/*': 'unchanged',
  '/cm': 'public',
  '/groups': 'public',
  '/groups/:slug': 'unchanged',
  '/groups/:slug/join': 'private',
  '*': 'unchanged',
  // use-case-landings.ts
  '/hospitals': 'unchanged',
  '/communities': 'public',
  '/change-managers': 'unchanged',
  // landing-redirects.ts
  '/hospital': 'unchanged',
  '/change-leads': 'unchanged',
  '/group-terms': 'unchanged',
  '/program': 'unchanged',
  '/offers': 'unchanged',
  // account-routes.tsx
  '/settings': 'private',
  '/settings/usage': 'private',
  '/emails/stop': 'private', // P1815: carries a stop ticket; never indexed
  '/chats/c/:conversationId/call': 'private',
  '/auth/call-link': 'private',
  // code-routes.tsx
  '/connect/:token': 'private',
  // template-routes.tsx
  '/partner-template': 'public',
  '/game': 'public',
  '/app': 'public',
  // event-routes.tsx
  '/roundtable': 'unchanged',
  '/events/:slug/arriving': 'private',
  // tree-routes.tsx, the one route live in production
  '/meeting-types': 'unchanged',
  // prototypes/events/index.tsx, nested under /events
  '/events': 'unchanged',
  '/events/list': 'unchanged',
  '/events/experiment': 'unchanged',
  '/events/webinar': 'unchanged',
  '/events/new': 'private',
  '/events/:slug': 'unchanged',
  '/events/:slug/edit': 'private',
  '/events/:slug/confirm': 'private',
};

/** "X and below": `/x`, `/x/` and `/x/anything`, in any letter case, never `/xyz`. */
export const PRIVATE_AND_BELOW = [
  'letter', 'letters', 'd', 'docs', 'artifacts', 'explain-back', 'transcribe', 'chat', 'clarity-chat', 'chats', 'home',
  'connect', 'agreements', 'admin', 'auth', 'login', 'demo-login', 'signup', 'settings', 'me', 'sessions', 'create', 'co-create',
  'compare', 'blog-subscribed', 'emails', 'support',
] as const;

/** Exact shape: this path and an optional trailing slash, nothing below it. `:name` is one segment. */
export const PRIVATE_EXACT = [
  '/live/:code',
  '/sign-pledge/confirm',
  '/p/:id/partners',
  '/p/:handle/canvas/:projectTag',
  '/groups/:slug/join',
  '/events/new',
] as const;

/** Under `/events/:slug/`, each exact shape. */
export const PRIVATE_EVENT_CHILDREN = ['room', 'ready', 'arriving', 'meet', 'prepare', 'close', 'host', 'edit', 'confirm'] as const;

/** The routes marked private for an exact-shape address, in the pattern form the route table uses. */
export function privateExactPatterns(): string[] {
  return [...PRIVATE_EXACT, ...PRIVATE_EVENT_CHILDREN.map((child) => `/events/:slug/${child}`)];
}

/** Vercel compiles `source` case-sensitively, so a letter becomes a class: `a` -> `[aA]`. */
function anyCase(text: string): string {
  return text.replace(/[a-zA-Z]/g, (c) => `[${c.toLowerCase()}${c.toUpperCase()}]`);
}

function exactSource(pattern: string): string {
  const body = pattern
    .slice(1)
    .split('/')
    .map((segment) => (segment.startsWith(':') ? '[^/]+' : anyCase(segment)))
    .join('/');
  return `/(${body}/?)`;
}

function belowSource(name: string): string {
  return `/(${anyCase(name)}(?:/.*)?)`;
}

/** The `X-Robots-Tag: noindex, nofollow` sources `vercel.json` must carry for the private addresses. */
export function expectedHeaderSources(): string[] {
  return [...PRIVATE_AND_BELOW.map(belowSource), ...privateExactPatterns().map(exactSource)];
}
