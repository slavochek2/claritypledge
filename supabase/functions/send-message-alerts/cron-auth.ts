/**
 * The cron caller check for send-message-alerts (P1810); kept in this folder so the caller-gate scan (P1207) sees it. The secret may come as
 * `x-cron-secret` (the only header that passes gateway JWT verification) or `Bearer <secret>`.
 */
export function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

/** A 401 Response when the request lacks the cron secret; null when it may proceed. */
export function cronUnauthorized(req: Request, cronSecret: string): Response | null {
  const ok = !!cronSecret &&
    (req.headers.get('Authorization') === `Bearer ${cronSecret}` || req.headers.get('x-cron-secret') === cronSecret);
  return ok ? null : jsonResponse({ error: 'Unauthorized' }, 401);
}
