/**
 * @file app-open.ts
 * @description P1848: one analytics event per page load, saying how long the app took to show content and what it
 * waited for. Measurement only: it reads the screen and changes nothing.
 *
 * Sent once, at the first of: content on screen, the page hidden or left (the person gave up), or GIVE_UP_MS.
 * A load that starts hidden (a tab restored in the background) sends nothing: nobody was waiting.
 *
 * The wait is split into phases, sampled every SAMPLE_MS:
 *   - code:    the app or this page's code is still downloading;
 *   - sign_in: the stored session is still being checked;
 *   - data:    everything else, until no page-level loader is on screen.
 */
import { getStoreAppInfo } from './store-app';
import { heartbeatAllowed, sendToMixpanel } from './engagement';
import { reduceRoute } from './reduce-route';

export const APP_OPEN_EVENT = 'app_open';
export const SAMPLE_MS = 100;
export const GIVE_UP_MS = 60_000;

export type OpenPhase = 'code' | 'sign_in' | 'data';
export type OpenSurface = 'website' | 'pwa' | 'android_app';
/** What is on screen: a page-level loader, "You're offline", the "taking longer" page, or the page itself. */
export type OpenScreen = 'loading' | 'offline' | 'slow' | 'content';

let codePending = 0;
let authSettled = false;

/** A lazy page's code started downloading; call the result when it arrived. */
export function noteCodePending(): () => void {
  codePending += 1;
  return () => {
    codePending -= 1;
  };
}

/** The stored session was checked, whatever the answer. */
export function noteAuthSettled(): void {
  authSettled = true;
}

export interface AppOpenDeps {
  send: (event: string, props: Record<string, unknown>, beacon: boolean) => void;
  now: () => number;
  /** When the navigation started, on `now`'s clock. */
  startedAt: number;
  screen: () => OpenScreen;
  phase: () => OpenPhase;
  surface: OpenSurface;
  route: string;
  onlineAtStart: boolean;
}

export function createAppOpen(deps: AppOpenDeps) {
  const spent: Record<OpenPhase, number> = { code: 0, sign_in: 0, data: 0 };
  // Until this runs, the app's own code was what the person waited for.
  let last = deps.startedAt;
  let phase: OpenPhase = 'code';
  let done = false;
  let sawOffline = false;
  let sawSlow = false;

  const finish = (outcome: 'content' | 'left' | 'gave_up', beacon: boolean) => {
    done = true;
    const total = Math.round(deps.now() - deps.startedAt);
    const longest = (Object.keys(spent) as OpenPhase[]).reduce((a, b) => (spent[b] > spent[a] ? b : a));
    deps.send(
      APP_OPEN_EVENT,
      {
        outcome,
        duration_ms: total,
        waited_for: longest,
        code_ms: Math.round(spent.code),
        sign_in_ms: Math.round(spent.sign_in),
        data_ms: Math.round(spent.data),
        saw_offline: sawOffline,
        saw_slow: sawSlow,
        surface: deps.surface,
        start_route: deps.route,
        navigator_online_start: deps.onlineAtStart,
      },
      beacon,
    );
  };

  const account = () => {
    const now = deps.now();
    spent[phase] += now - last;
    last = now;
    phase = deps.phase();
  };

  return {
    /** One look at the screen. Returns true once the event is sent. */
    sample(): boolean {
      if (done) return true;
      account();
      const screen = deps.screen();
      if (screen === 'offline') sawOffline = true;
      if (screen === 'slow') sawSlow = true;
      if (screen === 'content') finish('content', false);
      else if (deps.now() - deps.startedAt >= GIVE_UP_MS) finish('gave_up', false);
      return done;
    },
    left(): void {
      if (done) return;
      account();
      finish('left', true);
    },
  };
}

/** Page-level loaders only: a skeleton inside a page that already shows its content is not "opening". */
export const PAGE_LOADING_SELECTOR = '.clarity-page-loader, [data-page-skeleton]';

export function readScreen(doc: Document = document): OpenScreen {
  const root = doc.getElementById('root');
  // data-filled: the build's static text, under the splash until React's first paint (P1765).
  if (!root || !root.hasChildNodes() || root.hasAttribute('data-filled')) return 'loading';
  const stuck = doc.querySelector('[data-testid="needs-connection"]');
  if (stuck) return stuck.hasAttribute('data-offline') ? 'offline' : 'slow';
  if (doc.querySelector('[data-page-stuck]')) return 'slow'; // "We could not load your account" is not an opened app
  return doc.querySelector(PAGE_LOADING_SELECTOR) ? 'loading' : 'content';
}

export function readSurface(): OpenSurface {
  if (getStoreAppInfo()) return 'android_app';
  const standalone =
    window.matchMedia?.('(display-mode: standalone)').matches ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true;
  return standalone ? 'pwa' : 'website';
}

export function startAppOpenTracking(): void {
  if (!import.meta.env.PROD || typeof window === 'undefined') return;
  if (!heartbeatAllowed(window.__p1669Bot) || document.visibilityState !== 'visible') return;
  const open = createAppOpen({
    send: sendToMixpanel,
    now: () => performance.now(),
    startedAt: 0, // performance.now() counts from the navigation's start
    screen: () => readScreen(),
    phase: () => {
      const root = document.getElementById('root');
      if (codePending > 0 || !root?.hasChildNodes() || root.hasAttribute('data-filled')) return 'code';
      return authSettled ? 'data' : 'sign_in';
    },
    surface: readSurface(),
    route: reduceRoute(window.location.pathname),
    onlineAtStart: navigator.onLine,
  });
  const watch = new AbortController();
  const { signal } = watch;
  const timer = window.setInterval(() => {
    if (open.sample()) watch.abort();
  }, SAMPLE_MS);
  signal.addEventListener('abort', () => clearInterval(timer));
  const leave = () => {
    open.left();
    watch.abort();
  };
  document.addEventListener('visibilitychange', () => document.visibilityState === 'hidden' && leave(), { signal });
  window.addEventListener('pagehide', leave, { signal });
}
