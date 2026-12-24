/**
 * @file auth-refresh-limit.ts
 * @description P1848: a time limit on the one request the whole app waits for at startup, the sign-in token
 * refresh. Every data read waits for it inside supabase-js, which sets no limit, so an unanswered refresh (a phone
 * waking up its connection) kept the app on its loading screen without end.
 *
 * Cut off, it is rejected as an AbortError: auth-js treats that as a retryable network error, keeps the stored
 * session, and tries again within its own 30 s window. Nobody is signed out. If the server had already used the
 * token, the retry presents the parent of the newest token, which Supabase answers with that newest session
 * (the same case as a response lost on the way).
 *
 * AbortError also means network-outcome does not count it as a failed request: silence is not an outage.
 */
import { storedAuthEntry } from '@/auth/stored-session';

export const AUTH_REFRESH_LIMIT_MS = 8_000;
/** Each cut-off attempt in a row gets longer, so a connection that needs more than 8 s still gets through. */
const LATER_LIMITS_MS = [12_000, 20_000];
/** A rate-limited refresh waits this long before auth-js may retry: two more tries in its window, not a burst. */
export const RATE_LIMITED_PAUSE_MS = 10_000;

/** Attempts cut off since the last answer. */
let cutOffInARow = 0;

/** P1912: the server's latest refusal of a refresh in this tab. Read when a session is lost, which auth-js reports right
 *  after the refusal; an older one belongs to an earlier session. */
export interface RefreshRefusal { status: number; code: string | null }
export const REFUSAL_EXPLAINS_MS = 60_000;
let lastRefusal: (RefreshRefusal & { at: number }) | null = null;
/** A new sign-in: an earlier refusal is not about this session. */
export function forgetRefreshRefusal(): void {
  lastRefusal = null;
}
export function lastRefreshRefusal(): RefreshRefusal | null {
  if (!lastRefusal || Date.now() - lastRefusal.at > REFUSAL_EXPLAINS_MS) return null;
  return { status: lastRefusal.status, code: lastRefusal.code };
}

function noteRefreshAnswer(status: number, body: ArrayBuffer): void {
  if (status < 400) lastRefusal = null;
  // 409 and 429 mean busy, not refused.
  if (status < 400 || status >= 500 || status === 409 || status === 429) return;
  let code: string | null = null;
  try {
    const parsed = JSON.parse(new TextDecoder().decode(body)) as { code?: unknown; error_code?: unknown } | null;
    const found = parsed?.error_code ?? parsed?.code;
    if (typeof found === 'string') code = found;
  } catch { /* not JSON: the status alone */ }
  lastRefusal = { status, code, at: Date.now() };
}

/**
 * 409 ("too many concurrent token refresh requests": our cut-off attempt can still hold the session on the server)
 * and 429 say nothing about the session, but auth-js removes an expired session on either. Reported as no answer
 * instead, so it is kept and tried again. While the access token still works auth-js keeps the session by itself, and
 * every read would wait for our pause: then the answer passes through.
 */
function storedTokenStillValid(): boolean {
  try {
    const expiresAt = (JSON.parse(storedAuthEntry() ?? 'null') as { expires_at?: number } | null)?.expires_at;
    return typeof expiresAt === 'number' && expiresAt * 1000 > Date.now();
  } catch {
    return false;
  }
}

async function rejectIfBusy(status: number, pauseMs: number): Promise<void> {
  if ((status !== 409 && status !== 429) || storedTokenStillValid()) return;
  if (status === 429) await new Promise((r) => setTimeout(r, pauseMs));
  throw new DOMException('The sign-in server was busy', 'AbortError');
}

function isTokenRefresh(input: RequestInfo | URL): boolean {
  const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
  return url.includes('/auth/v1/token') && url.includes('grant_type=refresh_token');
}

/** Only the refresh is limited: a sign-in code exchange is single-use and must not be cut off. */
export function withAuthRefreshLimit(
  baseFetch: typeof fetch,
  limitMs = AUTH_REFRESH_LIMIT_MS,
  rateLimitedPauseMs = RATE_LIMITED_PAUSE_MS,
): typeof fetch {
  return async (input, init) => {
    if (!isTokenRefresh(input)) return baseFetch(input, init);
    const controller = new AbortController();
    const limit = cutOffInARow === 0 ? limitMs : (LATER_LIMITS_MS[Math.min(cutOffInARow, LATER_LIMITS_MS.length) - 1] ?? limitMs);
    const timer = setTimeout(() => {
      cutOffInARow += 1;
      controller.abort(new DOMException('The sign-in refresh got no answer in time', 'AbortError'));
    }, limit);
    const outer = init?.signal;
    const forward = () => controller.abort(outer?.reason);
    if (outer?.aborted) forward();
    else outer?.addEventListener('abort', forward, { once: true });
    try {
      const res = await baseFetch(input, { ...init, signal: controller.signal });
      // The limit covers the body too: headers can arrive and the rest never.
      const body = await res.arrayBuffer();
      clearTimeout(timer);
      cutOffInARow = 0;
      await rejectIfBusy(res.status, rateLimitedPauseMs);
      noteRefreshAnswer(res.status, body);
      return new Response(body.byteLength ? body : null, { status: res.status, statusText: res.statusText, headers: res.headers });
    } finally {
      clearTimeout(timer);
      outer?.removeEventListener('abort', forward);
    }
  };
}

/** Test-only. */
export function _resetAuthRefreshLimitForTesting(): void {
  cutOffInARow = 0;
  lastRefusal = null;
}
