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
 *
 * P1870 adds what makes an open after a deploy visible: whether either slow notice was on screen (`saw_slow`), whether
 * this browser had run this main file before (`main_file`), and how the main file arrived (`main_file_*`, MainFileTiming).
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

/**
 * P1870: is this browser running this main file for the first time? `new`: a main file other than the one it last
 * ran (a deploy changed it); `same`: the one it last ran; `no_record`: nothing stored, or storage unavailable. A first
 * visit and an existing visitor's first open after this shipped both read `no_record`; they cannot be told apart.
 * Deliberately not P1416's build fingerprint, which ignores deploys that change no app code.
 */
export type MainFileKind = 'new' | 'same' | 'no_record';

export interface AppOpenDeps {
  send: (event: string, props: Record<string, unknown>, beacon: boolean) => void;
  now: () => number;
  /** When the navigation started, on `now`'s clock. */
  startedAt: number;
  screen: () => OpenScreen;
  phase: () => OpenPhase;
  /** P1870: the index.html splash is showing its "taking longer" notice (or did: it never removes the mark). */
  splashSlow: () => boolean;
  surface: OpenSurface;
  route: string;
  onlineAtStart: boolean;
  mainFile: MainFileKind;
  mainFileTiming: MainFileTiming;
}

/**
 * P1870: how the main file arrived, from its Resource Timing entry; each field null when the browser does not say.
 * Measured in Chromium (P1870 D harness): with a service worker in control, which is every returning visitor,
 * `transferSize` is 0 even when the worker downloaded the file from the network, so bytes alone cannot tell a
 * download from a cache. `delivery` can (`cache-storage` = the worker's precache, as after an installed app updated
 * in the background), and `ms` shows a download (6342 ms over a throttled link against 3 ms from the precache).
 */
export interface MainFileTiming {
  /** `transferSize`: bytes over the network; 0 from any cache and whenever a service worker answered. */
  transferBytes: number | null;
  /** `deliveryType`: '' (network), 'cache', 'cache-storage', 'navigational-prefetch'. Chromium only. */
  delivery: string | null;
  /** From the request's start to its last byte. */
  ms: number | null;
}

export function createAppOpen(deps: AppOpenDeps) {
  const spent: Record<OpenPhase, number> = { code: 0, sign_in: 0, data: 0 };
  // Until this runs, the app's own code was what the person waited for.
  let last = deps.startedAt;
  let phase: OpenPhase = 'code';
  let done = false;
  let sawOffline = false;
  let sawSlow = false;

  // P1870: read apart from `screen`. The splash keeps its mark for the rest of the page's life, so as a screen it
  // would read `slow` forever and the open could never end as `content`.
  const lookAtSplash = () => {
    if (deps.splashSlow()) sawSlow = true;
  };

  const finish = (outcome: 'content' | 'left' | 'gave_up', beacon: boolean) => {
    done = true;
    lookAtSplash();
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
        main_file: deps.mainFile,
        main_file_transfer_bytes: deps.mainFileTiming.transferBytes,
        main_file_delivery: deps.mainFileTiming.delivery,
        main_file_ms: deps.mainFileTiming.ms,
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
      lookAtSplash();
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
/** P1870: marks the page loader's slow notice (SlowLoadNotice, src/components/ui/clarity-loader.tsx). */
export const SLOW_LOAD_NOTICE_ATTR = 'data-slow-load-notice';
/** The index.html splash's slow notice: its inline script sets `data-slow` here at 15 s and never removes it. */
export const SPLASH_SLOW_SELECTOR = '#app-shell-loader[data-slow]';

export function readScreen(doc: Document = document): OpenScreen {
  const root = doc.getElementById('root');
  // data-filled: the build's static text, under the splash until React's first paint (P1765).
  if (!root || !root.hasChildNodes() || root.hasAttribute('data-filled')) return 'loading';
  const stuck = doc.querySelector('[data-testid="needs-connection"]');
  if (stuck) return stuck.hasAttribute('data-offline') ? 'offline' : 'slow';
  if (doc.querySelector('[data-page-stuck]')) return 'slow'; // "We could not load your account" is not an opened app
  // P1870: the page loader's "This is taking longer than usual." It goes with the loader, so the open can still end as content.
  if (doc.querySelector(`[${SLOW_LOAD_NOTICE_ATTR}]`)) return 'slow';
  return doc.querySelector(PAGE_LOADING_SELECTOR) ? 'loading' : 'content';
}

export function readSplashSlow(doc: Document = document): boolean {
  return doc.querySelector(SPLASH_SLOW_SELECTOR) !== null;
}

/** Where this browser keeps the path of the last main file it ran. */
export const MAIN_FILE_STORAGE_KEY = 'p1870_main_file';

/**
 * The main file's URL: the module script Vite writes into the built index.html, a hashed file under /assets/ on this
 * page's origin. Anything else (an extension's or another tool's script) is skipped, so it cannot stand in for it.
 */
export function readMainFileUrl(doc: Document = document, origin: string = window.location.origin): string | null {
  for (const s of doc.querySelectorAll<HTMLScriptElement>('script[type="module"][src]')) {
    try {
      const u = new URL(s.src);
      if (u.origin === origin && u.pathname.startsWith('/assets/')) return u.href;
    } catch {
      /* not a URL: skip it */
    }
  }
  return null;
}

/** Compares the main file with the one this browser ran last, and stores it for the next open. Never throws. */
export function noteMainFile(url: string | null, storage: () => Storage): MainFileKind {
  if (!url) return 'no_record';
  let path: string;
  try {
    path = new URL(url).pathname;
  } catch {
    return 'no_record';
  }
  try {
    const store = storage();
    const before = store.getItem(MAIN_FILE_STORAGE_KEY);
    if (before !== path) store.setItem(MAIN_FILE_STORAGE_KEY, path);
    if (before === null) return 'no_record';
    return before === path ? 'same' : 'new';
  } catch {
    return 'no_record'; // storage blocked or full
  }
}

const NO_TIMING: MainFileTiming = { transferBytes: null, delivery: null, ms: null };

/** How the main file arrived, from Resource Timing; all null when the browser has no entry for it. Never throws. */
export function readMainFileTiming(url: string | null, perf: Pick<Performance, 'getEntriesByName'> = performance): MainFileTiming {
  if (!url) return NO_TIMING;
  try {
    const entry = perf.getEntriesByName(url, 'resource')[0] as (PerformanceResourceTiming & { deliveryType?: string }) | undefined;
    if (!entry) return NO_TIMING;
    const num = (n: unknown) => (typeof n === 'number' && Number.isFinite(n) ? Math.round(n) : null);
    return {
      transferBytes: num(entry.transferSize),
      delivery: typeof entry.deliveryType === 'string' ? entry.deliveryType : null,
      ms: num(entry.responseEnd - entry.startTime),
    };
  } catch {
    return NO_TIMING;
  }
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
  // P1870: noted before the checks below, so a load nobody watched (a background tab) still counts as having run
  // this main file, and the next open is not reported as a new one.
  const mainFileUrl = readMainFileUrl();
  const mainFile = noteMainFile(mainFileUrl, () => window.localStorage);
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
    splashSlow: () => readSplashSlow(),
    surface: readSurface(),
    route: reduceRoute(window.location.pathname),
    onlineAtStart: navigator.onLine,
    mainFile,
    // The main file has finished downloading: this code is in it.
    mainFileTiming: readMainFileTiming(mainFileUrl),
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
