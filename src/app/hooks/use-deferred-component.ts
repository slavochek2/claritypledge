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
 * Offline, a failure is tried again when the connection or the tab comes back. Online, a failure means this
 * version's file is gone from the server (an installed app opened its version after a deploy, and the file was never
 * saved on the device): only a refresh brings it back, so the app's "New version available" offer is made at once
 * (APP_STALE_FILE_EVENT in src/lib/app-update-check.ts).
 */
import { useEffect, useState, type ComponentType } from 'react';
import { APP_STALE_FILE_EVENT } from '@/lib/app-update-check';

type Loader<P> = () => Promise<{ default: ComponentType<P> }>;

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

export function useDeferredComponent<P>(load: Loader<P>, { now = false }: { now?: boolean } = {}): ComponentType<P> | null {
  const [Component, setComponent] = useState<ComponentType<P> | null>(null);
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
    const attempt = () => {
      if (inFlight || document.visibilityState === 'hidden') return;
      inFlight = true;
      load().then(
        (m) => { if (!cancelled) setComponent(() => m.default); },
        () => {
          inFlight = false;
          if (!cancelled && navigator.onLine !== false) window.dispatchEvent(new Event(APP_STALE_FILE_EVENT));
        },
      );
    };
    attempt();
    window.addEventListener('online', attempt);
    document.addEventListener('visibilitychange', attempt);
    return () => {
      cancelled = true;
      window.removeEventListener('online', attempt);
      document.removeEventListener('visibilitychange', attempt);
    };
    // `load` is a module-level import() each caller passes inline; it never changes what it loads.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [Component, wanted]);

  return Component;
}
