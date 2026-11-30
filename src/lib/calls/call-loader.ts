/**
 * @file call-loader.ts
 * @description P1749: loads the call engine (call-runtime.ts, which holds 'livekit-client') with a dynamic import when
 * a call joins, so the app shell never carries it. use-call.ts is in the shell and reaches the engine only through here.
 */
import type { Session } from './call-config';

export type CallRuntime = typeof import('./call-runtime');
let loadedRuntime: CallRuntime | null = null;
let loadingRuntime: Promise<CallRuntime> | null = null;
/** A load on this page has failed. From then on a join asks for its (metered) pass only once the engine is in hand. */
let loadFailed = false;
let warmScheduled = false;

/** Fetches the engine chunk once per page. A failed fetch (offline, or a tab older than the deploy) is forgotten, so
 *  the next join tries again. */
export function loadCallRuntime(): Promise<CallRuntime> {
  if (loadedRuntime) return Promise.resolve(loadedRuntime);
  loadingRuntime ??= import('./call-runtime').then(
    (m) => (loadedRuntime = m),
    (e: unknown) => {
      loadingRuntime = null;
      loadFailed = true;
      throw e;
    },
  );
  return loadingRuntime;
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

/** Starts the engine download when the browser is idle, once per page, for a signed-in person who may call. A failed
 *  download (a tab older than the deploy, or offline) is then known before any join, so no pass is spent on it. */
export function warmCallRuntime(): void {
  if (warmScheduled || loadedRuntime) return;
  warmScheduled = true;
  const start = () => void loadCallRuntime().catch(() => undefined);
  if (typeof window !== 'undefined' && 'requestIdleCallback' in window) window.requestIdleCallback(start, { timeout: 10_000 });
  else setTimeout(start, 2_000);
}

/**
 * The pass and the engine for one join. Normally the pass is asked for at once, alongside the download (warmCallRuntime
 * has usually finished it already), a refused pass is returned without waiting for the engine, and an engine that
 * failed turns a granted pass into `failed`, so the join opens nothing. Once a load has failed on this page, the pass
 * (metered: the server records it and opens a room) is asked for only after the engine is in hand, and not at all when
 * it fails again or the join went stale meanwhile. A pass request that throws still throws.
 */
export async function passWithEngine<R extends { ok: boolean }>(
  load: Promise<CallRuntime>,
  live: () => boolean,
  requestPass: () => Promise<R>,
): Promise<R | { ok: false; reason: 'failed' }> {
  const failed = { ok: false as const, reason: 'failed' as const };
  if (loadFailed && !loadedRuntime) {
    if (!(await settleCallRuntime(load)) || !live()) return failed;
    return requestPass();
  }
  const result = await requestPass();
  if (!result.ok) return result;
  return (await settleCallRuntime(load)) ? result : failed;
}
