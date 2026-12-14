/**
 * @file sent-as-nobody.ts
 * @description P1848: a signed-in person's data request that went out without their sign-in.
 *
 * When the token refresh fails on the network, auth-js keeps the stored session but hands out no token for up to a
 * minute, and supabase-js then sends the public key instead. The server answers for an anonymous reader: a private
 * story reads as "not found", a registration as "not registered". The server was reached, so this is not "offline";
 * but it is not this person's answer either. readThrough never stores it, and reads again once the sign-in is back.
 */
import { hasStoredAuthToken } from '@/auth/stored-session';
import { networkFailedSince, networkMark, serverTroubleSince } from './network-outcome';

/** Marks of recent requests sent that way (bounded). */
let sent: number[] = [];
const MAX_SENT = 500;
/** One per resource: opening the same page again replaces its earlier wait. */
let waiting = new Map<string, () => Promise<void>>();

/** Did a request that started after `mark` go out without the person's sign-in? */
export function sentAsNobodySince(mark: number): boolean {
  return (sent[sent.length - 1] ?? 0) > mark;
}

/**
 * Read again, once, when the sign-in next works, and hand over a clean answer. Dropped when the session ends instead.
 * `since()` is taken as the read starts and passed along with its answer.
 */
export function readAgainSignedIn<T>(
  resource: string,
  fetcher: () => Promise<T>,
  since: () => number,
  accept: (data: T, since: number) => Promise<void>,
): void {
  waiting.set(resource, async () => {
    const started = since();
    const mark = networkMark();
    const data = await fetcher();
    if (networkFailedSince(mark) || serverTroubleSince(mark) || sentAsNobodySince(mark)) return;
    await accept(data, started);
  });
}

/** AuthProvider reports every auth event: a session (signed in, refreshed), or none. */
export function noteSignIn(hasSession: boolean): void {
  const run = waiting;
  waiting = new Map();
  if (!hasSession) return;
  // After auth-js has finished telling its subscribers: these reads ask it for the new token.
  for (const again of run.values()) setTimeout(() => void again().catch(() => undefined), 0);
}

export function withSentAsNobody(baseFetch: typeof fetch, publicKey: string): typeof fetch {
  return (input, init) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    if (
      !url.includes('/auth/v1/') &&
      new Headers(init?.headers).get('Authorization') === `Bearer ${publicKey}` &&
      hasStoredAuthToken()
    ) {
      sent = [...sent.slice(-MAX_SENT), networkMark()];
    }
    return baseFetch(input, init);
  };
}

/** Test-only. */
export function _resetSentAsNobodyForTesting(): void {
  sent = [];
  waiting = new Map();
}
