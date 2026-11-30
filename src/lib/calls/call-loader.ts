/**
 * @file call-loader.ts
 * @description P1749: loads the call engine (call-runtime.ts, which holds 'livekit-client') with a dynamic import when
 * a call joins, so the app shell never carries it. use-call.ts is in the shell and reaches the engine only through here.
 */
import type { Session } from './call-config';

export type CallRuntime = typeof import('./call-runtime');
let loadedRuntime: CallRuntime | null = null;
let loadingRuntime: Promise<CallRuntime> | null = null;

/** Fetches the engine chunk once per page. A failed fetch (offline, or a tab older than the deploy) is forgotten, so
 *  the next join tries again. */
export function loadCallRuntime(): Promise<CallRuntime> {
  if (loadedRuntime) return Promise.resolve(loadedRuntime);
  loadingRuntime ??= import('./call-runtime').then(
    (m) => (loadedRuntime = m),
    (e: unknown) => {
      loadingRuntime = null;
      throw e;
    },
  );
  return loadingRuntime;
}

/** The engine when it has loaded, else null. Read synchronously so a join after the first takes no extra await. */
export function loadedCallRuntime(): CallRuntime | null {
  return loadedRuntime;
}

/** Waits for a load started earlier; null when it failed. Never rejects. */
export function settleCallRuntime(load: Promise<CallRuntime>): Promise<CallRuntime | null> {
  return load.then(
    (m) => m,
    () => null,
  );
}

/** The engine, for code that runs only once a join has loaded it: a session holds a room, a microphone or a timer
 *  only after the join awaited the engine, so every caller is guarded by one of those. */
export function runtime(): CallRuntime {
  if (!loadedRuntime) throw new Error('call engine used before it was loaded');
  return loadedRuntime;
}

/** Releases a session. A session the engine never loaded for has opened nothing but its pass request (the join awaits
 *  the engine before it opens the microphone), so cancelling that request is its whole teardown. */
export function releaseAny(s: Session): Promise<void> {
  if (loadedRuntime) return loadedRuntime.releaseSession(s);
  s.abort.abort();
  return Promise.resolve();
}

/** releaseLate for an attempt ended mid-wait; before the engine loaded nothing was opened, so the plain release does. */
export async function releaseLateAny(s: Session): Promise<void> {
  if (loadedRuntime) return loadedRuntime.releaseLate(s);
  return releaseAny(s);
}

/** The pass and the engine, awaited together: an engine that failed to load turns a granted pass into `failed`, so the
 *  join opens nothing. A refused pass is returned as it is; a pass request that throws still throws. */
export async function passWithEngine<R extends { ok: boolean }>(
  pass: Promise<R>,
  load: Promise<CallRuntime>,
): Promise<R | { ok: false; reason: 'failed' }> {
  const [result, engine] = await Promise.all([pass, settleCallRuntime(load)]);
  return result.ok && !engine ? { ok: false, reason: 'failed' } : result;
}
