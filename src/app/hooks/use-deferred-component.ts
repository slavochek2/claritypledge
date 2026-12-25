/**
 * @file use-deferred-component.ts
 * @description P1587: a component kept out of the file every opening downloads, loaded right after the app opens.
 *
 * Not React.lazy, for two reasons. A lazy component that fails once stays failed and throws to the nearest error
 * boundary, and these are parts of the frame around every page (the call layer, the links sheet), so a failed
 * download must draw nothing rather than break the page. And they should start loading once the page is up, not
 * when first drawn.
 *
 * Loading starts when the page has loaded and gone quiet, or at once when `now` is true (the person asked for it).
 * A failed download is tried again a few times on its own, and when `now` turns true, the connection comes back, or
 * the tab is shown again.
 * Offline, a failure is tried again when the connection or the tab comes back. Online, a failure means this
 * version's file is gone from the server (an installed app opened its version after a deploy, and the file was never
 * saved on the device): only a refresh brings it back, so the app's "New version available" offer is made at once
 * (APP_STALE_FILE_EVENT in src/lib/app-update-check.ts).
 */
import { withDeadline } from '@/lib/load-with-deadline';
import { useEffect, useState, useSyncExternalStore, type ComponentType } from 'react';
import { APP_STALE_FILE_EVENT } from '@/lib/app-update-check';

type Loader<P> = () => Promise<{ default: ComponentType<P> }>;

/** After a failed download, tried again after these waits (and on reconnect, a shown tab or a tap). */
const RETRY_DELAYS_MS = [2000, 10000, 30000];

/** Runs `fn` once the page has loaded and the main thread is idle (at most 2 s after load). */
function afterOpening(fn: () => void): () => void {
  let cancelled = false;
  let idle: number | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const go = () => {
    if (cancelled) return;
    if (typeof window.requestIdleCallback === 'function') idle = window.requestIdleCallback(fn, { timeout: 2000 });
    else timer = setTimeout(fn, 200);
  };
  if (document.readyState === 'complete') go();
  else window.addEventListener('load', go, { once: true });
  return () => {
    cancelled = true;
    window.removeEventListener('load', go);
    if (idle !== undefined) window.cancelIdleCallback?.(idle);
    if (timer !== undefined) clearTimeout(timer);
  };
}

/** A deferred component that remembers it was loaded, for a part whose place is mounted again on every page. */
export interface DeferredPart<P> {
  load: Loader<P>;
  loaded: ComponentType<P> | null;
  subscribe: (changed: () => void) => () => void;
}

/**
 * P1917: the page layout mounts again on every route change. A part that waited for its file each time would vanish and
 * come back on every navigation, so once loaded it is drawn in the first render of every later mount. Whoever loads it
 * (a place it draws in, or the recorder that must not run without it), every place shows it at that moment, not at its
 * own next retry.
 */
export function deferredPart<P>(load: Loader<P>): DeferredPart<P> {
  const listeners = new Set<() => void>();
  const part: DeferredPart<P> = {
    loaded: null,
    load: () => load().then((m) => {
      part.loaded = m.default;
      listeners.forEach((changed) => changed());
      return m;
    }),
    subscribe: (changed) => {
      listeners.add(changed);
      return () => { listeners.delete(changed); };
    },
  };
  return part;
}

export function useDeferredPart<P>(part: DeferredPart<P>, options: { now?: boolean } = {}): ComponentType<P> | null {
  const loaded = useSyncExternalStore(part.subscribe, () => part.loaded);
  return useDeferredComponent(part.load, { ...options, loaded });
}

export function useDeferredComponent<P>(load: Loader<P>, { now = false, loaded = null }: { now?: boolean; loaded?: ComponentType<P> | null } = {}): ComponentType<P> | null {
  const [own, setComponent] = useState<ComponentType<P> | null>(null);
  // Loaded by another place: drawn now, and this place's own tries below end.
  const Component = loaded ?? own;
  const [wanted, setWanted] = useState(now);
  if (now && !wanted) setWanted(true);

  useEffect(() => {
    if (Component || wanted) return;
    return afterOpening(() => setWanted(true));
  }, [Component, wanted]);

  useEffect(() => {
    if (Component || !wanted) return;
    let cancelled = false;
    let inFlight = false;
    let failures = 0;
    let retry: ReturnType<typeof setTimeout> | undefined;
    const attempt = () => {
      // A hidden tab waits to preload; a part already asked for (now) loads anyway, e.g. a call's transcript joiner.
      if (inFlight || (!now && document.visibilityState === 'hidden')) return;
      inFlight = true;
      // Bounded: a download that never answers fails into the retries below instead of a control that never appears.
      withDeadline(load()).then(
        (m) => { if (!cancelled) setComponent(() => m.default); },
        () => {
          inFlight = false;
          if (cancelled) return;
          if (navigator.onLine !== false) window.dispatchEvent(new Event(APP_STALE_FILE_EVENT));
          // One dropped request on a moving phone must not lose the part for the whole visit: a few more tries.
          if (failures < RETRY_DELAYS_MS.length) retry = setTimeout(attempt, RETRY_DELAYS_MS[failures++]);
        },
      );
    };
    attempt();
    window.addEventListener('online', attempt);
    document.addEventListener('visibilitychange', attempt);
    return () => {
      cancelled = true;
      if (retry !== undefined) clearTimeout(retry);
      window.removeEventListener('online', attempt);
      document.removeEventListener('visibilitychange', attempt);
    };
    // `load` is a module-level import() each caller passes inline; it never changes what it loads. `now` is here so a
    // tap after a failed download tries again at once, instead of leaving a button that does nothing.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [Component, wanted, now]);

  return Component;
}
