/**
 * @file reduce-route.ts
 * @description A path reduced to its known top-level route, for analytics events that must never carry a raw path
 * (ids, room codes). Moved out of offline-strip-episodes.ts (P1848) so app-open.ts can use it without the React tree.
 */
/** Every first path segment the app's top-level routes use. A test checks it against src/App.tsx. */
export const KNOWN_TOP_LEVEL_SEGMENTS: readonly string[] = [
  'about', 'admin', 'agreements', 'app', 'article', 'artifacts', 'auth', 'blog-subscribed', 'builders', 'chat', 'chats',
  'clarity-champions', 'clarity-chat', 'clarity-demo', 'cm', 'co-create', 'coach', 'compare', 'create', 'd', 'demo', 'demo-login',
  'docs', 'donate', 'emails', 'events', 'explain-back', 'feed', 'founder', 'groups', 'hiring', 'home', 'intro', 'letter',
  'letters', 'live', 'login', 'm', 'machines', 'manifesto', 'me', 'meet', 'org', 'p', 'pledgers', 'point', 'prepare',
  'pricing', 'privacy-policy', 'ready', 's', 'sessions', 'settings', 'sign-pledge', 'signup', 'stake', 'story', 'support',
  'terms-of-service', 'topics', 'transcribe', 'understanding-champions', 'video',
  // Declared outside App.tsx: src/app/routes/code-routes.tsx, template-routes.tsx, use-case-landings.ts.
  'connect', 'game', 'partner-template', 'hospitals', 'communities', 'change-managers',
];

/** First path segment if it is a known top-level route, `/` for the root, else `other`. */
export function reduceRoute(pathname: string): string {
  const segment = pathname.split('/')[1] ?? '';
  if (segment === '') return '/';
  return KNOWN_TOP_LEVEL_SEGMENTS.includes(segment) ? `/${segment}` : 'other';
}
