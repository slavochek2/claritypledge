/**
 * The cron caller check for send-message-alerts (P1810); kept in this folder so the caller-gate scan (P1207) sees it. The secret may come as
 * `x-cron-secret` (the only header that passes gateway JWT verification) or `Bearer <secret>`.
 */
import { secretMatches } from '../_shared/secret-matches.ts';

export function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

/** A 401 Response when the request lacks the cron secret; null when it may proceed. */
export function cronUnauthorized(req: Request, cronSecret: string): Response | null {
  // Compared in equal time; an unset secret matches nothing (_shared/secret-matches.ts).
  const authHeader = req.headers.get('Authorization');
  const bearer = authHeader?.startsWith('Bearer ') ? authHeader.slice('Bearer '.length) : null;
  if (!secretMatches(req.headers.get('x-cron-secret'), cronSecret) && !secretMatches(bearer, cronSecret)) {
    return jsonResponse({ error: 'Unauthorized' }, 401);
  }
  return null;
}
