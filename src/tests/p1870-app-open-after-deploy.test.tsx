/**
 * P1870 A: the app-open event sees the slow notices and the open after a deploy.
 *   A1 the page loader's "taking longer" notice reads as `slow` and goes with the loader;
 *   A2 the index.html splash's notice sets saw_slow, set before tracking starts or after, and the open still ends as content;
 *   A3 whether this browser ran this main file before, and how many bytes it transferred.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render } from '@testing-library/react';
import { ClarityPageLoader } from '@/components/ui/clarity-loader';
import {
  createAppOpen,
  MAIN_FILE_STORAGE_KEY,
  noteMainFile,
  readMainFileTiming,
  readMainFileUrl,
  readScreen,
  readSplashSlow,
  startAppOpenTracking,
  type AppOpenDeps,
  type OpenScreen,
} from '@/lib/app-open';

const DEADLINE_MS = 15_000;

/** A Storage backed by a Map, so each test starts with nothing stored. */
function memoryStorage(seed: Record<string, string> = {}): Storage {
  const m = new Map(Object.entries(seed));
  return {
    get length() { return m.size; },
    clear: () => m.clear(),
    getItem: (k: string) => (m.has(k) ? (m.get(k) as string) : null),
    key: (i: number) => [...m.keys()][i] ?? null,
    removeItem: (k: string) => { m.delete(k); },
    setItem: (k: string, v: string) => { m.set(k, String(v)); },
  };
}

describe('A1: the page loader\'s slow notice', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    document.body.innerHTML = '';
  });

  const mountInRoot = () => {
    const root = document.createElement('div');
    root.id = 'root';
    document.body.appendChild(root);
    return render(<ClarityPageLoader />, { container: root });
  };

  it('reads `loading` before the deadline and `slow` once the notice shows', () => {
    mountInRoot();
    act(() => { vi.advanceTimersByTime(DEADLINE_MS - 1); });
    expect(readScreen()).toBe('loading');
    act(() => { vi.advanceTimersByTime(1); });
    expect(document.querySelector('[data-slow-load-notice]')?.textContent).toContain('taking longer');
    expect(readScreen()).toBe('slow');
  });

  it('goes with the loader, so the open can still end as content', () => {
    const view = mountInRoot();
    act(() => { vi.advanceTimersByTime(DEADLINE_MS); });
    expect(readScreen()).toBe('slow');
    view.rerender(<main>The page</main>);
    expect(readScreen()).toBe('content');
  });

  it.each([
    ['a section skeleton', '<main>Page<div data-page-skeleton></div></main>', 'loading'],
    ['a small loader inside a shown page', '<main>Page<svg role="img" aria-label="Loading"></svg></main>', 'content'],
  ])('a section wait is not slow: %s', (_name, html, expected) => {
    document.body.innerHTML = `<div id="root">${html}</div>`;
    expect(readScreen()).toBe(expected);
  });
});

describe('A2: the splash\'s slow notice', () => {
  let now = 0;
  let shown: OpenScreen = 'loading';
  let splash = false;
  const send = vi.fn();
  const open = () =>
    createAppOpen({
      send, now: () => now, startedAt: 0, screen: () => shown, phase: () => 'code', splashSlow: () => splash,
      surface: 'website', route: '/', onlineAtStart: true, mainFile: 'new', mainFileTiming: { transferBytes: 1234, delivery: '', ms: 6342 },
    } satisfies AppOpenDeps);
  const run = (o: ReturnType<typeof open>, until: number) => {
    while (now < until) {
      now += 100;
      o.sample();
    }
  };
  const props = () => send.mock.calls[0]?.[1] as Record<string, unknown>;
  beforeEach(() => {
    now = 0;
    shown = 'loading';
    splash = false;
    send.mockClear();
  });

  it('set before tracking starts: saw_slow, and the open still ends as content', () => {
    splash = true;
    const o = open();
    run(o, 1_000);
    shown = 'content';
    run(o, 1_100);
    expect(send).toHaveBeenCalledTimes(1);
    expect(props()).toMatchObject({ outcome: 'content', saw_slow: true });
  });

  it('set after tracking starts: saw_slow, and the open still ends as content', () => {
    const o = open();
    run(o, 15_000);
    splash = true;
    run(o, 16_000);
    shown = 'content';
    run(o, 16_100);
    expect(props()).toMatchObject({ outcome: 'content', saw_slow: true });
  });

  it('set between the last sample and the person leaving still counts', () => {
    const o = open();
    run(o, 500);
    splash = true;
    o.left();
    expect(props()).toMatchObject({ outcome: 'left', saw_slow: true });
  });

  it('never set: saw_slow stays false', () => {
    const o = open();
    run(o, 500);
    shown = 'content';
    run(o, 600);
    expect(props()).toMatchObject({ outcome: 'content', saw_slow: false });
  });

  it('the event carries the main file kind and how the main file arrived', () => {
    const o = open();
    shown = 'content';
    run(o, 100);
    expect(props()).toMatchObject({ main_file: 'new', main_file_transfer_bytes: 1234, main_file_delivery: '', main_file_ms: 6342 });
  });

  it('readSplashSlow reads the index.html splash mark', () => {
    document.body.innerHTML = '<div id="app-shell-loader"></div>';
    expect(readSplashSlow()).toBe(false);
    document.getElementById('app-shell-loader')?.setAttribute('data-slow', '');
    expect(readSplashSlow()).toBe(true);
    document.body.innerHTML = '';
  });
});

describe('A3: the open after a deploy', () => {
  // On the page's own origin: readMainFileUrl only accepts the app's own /assets/ script.
  const A = `${window.location.origin}/assets/index-AAAA.js`;
  const B = `${window.location.origin}/assets/index-BBBB.js`;

  it('nothing stored: no_record, then the same file reads same and another reads new', () => {
    const s = memoryStorage();
    expect(noteMainFile(A, () => s)).toBe('no_record');
    expect(s.getItem(MAIN_FILE_STORAGE_KEY)).toBe('/assets/index-AAAA.js');
    expect(noteMainFile(A, () => s)).toBe('same');
    expect(noteMainFile(B, () => s)).toBe('new');
    expect(s.getItem(MAIN_FILE_STORAGE_KEY)).toBe('/assets/index-BBBB.js');
    expect(noteMainFile(B, () => s)).toBe('same');
  });

  it('storage that throws, on access or on read or on write, reads no_record and does not throw', () => {
    expect(noteMainFile(A, () => { throw new DOMException('blocked', 'SecurityError'); })).toBe('no_record');
    const readFails = { ...memoryStorage(), getItem: () => { throw new Error('nope'); } } as Storage;
    expect(noteMainFile(A, () => readFails)).toBe('no_record');
    const writeFails = { ...memoryStorage({ [MAIN_FILE_STORAGE_KEY]: '/assets/index-AAAA.js' }) } as Storage;
    writeFails.setItem = () => { throw new DOMException('full', 'QuotaExceededError'); };
    expect(noteMainFile(B, () => writeFails)).toBe('no_record');
  });

  it('reads the app\'s own /assets/ module script, not one an extension or another origin put first', () => {
    const doc = document.implementation.createHTMLDocument('t');
    doc.head.innerHTML = [
      '<script type="module" src="chrome-extension://abcdef/inject.js"></script>',
      '<script type="module" src="https://cdn.example.com/assets/x.js"></script>',
      `<script type="module" src="${window.location.origin}/registerSW.js"></script>`,
      `<script type="module" crossorigin src="${A}"></script>`,
    ].join('');
    expect(readMainFileUrl(doc)).toBe(A);
    doc.head.innerHTML = '<script type="module" src="chrome-extension://abcdef/inject.js"></script>';
    expect(readMainFileUrl(doc)).toBeNull();
  });

  it('no main file found, or an unreadable URL: no_record', () => {
    expect(noteMainFile(null, () => memoryStorage())).toBe('no_record');
    expect(noteMainFile('not a url', () => memoryStorage())).toBe('no_record');
  });

  it('a deploy that renames the main file without changing P1416\'s fingerprint is a new main file', () => {
    const page = (src: string) => {
      const doc = document.implementation.createHTMLDocument('x');
      doc.head.innerHTML = `<meta name="app-build" content="0123456789abcdef"><script type="module" crossorigin src="${src}"></script>`;
      return doc;
    };
    const s = memoryStorage();
    expect(noteMainFile(readMainFileUrl(page(A)), () => s)).toBe('no_record');
    expect(noteMainFile(readMainFileUrl(page(B)), () => s)).toBe('new');
  });

  it('reads how the main file arrived from Resource Timing; all null when there is no entry', () => {
    // Values as measured in Chromium (P1870 D): a download through a service worker reports 0 bytes, so only the
    // delivery type and the time tell it from the worker's precache.
    const entry = (e: Record<string, number | string>) => [e as unknown as PerformanceEntry];
    const perf = {
      getEntriesByName: (n: string) =>
        n === A
          ? entry({ transferSize: 0, deliveryType: 'cache-storage', startTime: 100.2, responseEnd: 103.4 })
          : n === B
            ? entry({ transferSize: 0, deliveryType: 'cache', startTime: 157, responseEnd: 6499.4 })
            : [],
    };
    expect(readMainFileTiming(A, perf)).toEqual({ transferBytes: 0, delivery: 'cache-storage', ms: 3 });
    expect(readMainFileTiming(B, perf)).toEqual({ transferBytes: 0, delivery: 'cache', ms: 6342 });
    const none = { transferBytes: null, delivery: null, ms: null };
    expect(readMainFileTiming(`${window.location.origin}/assets/other.js`, perf)).toEqual(none);
    expect(readMainFileTiming(null, perf)).toEqual(none);
    expect(readMainFileTiming(A, { getEntriesByName: () => { throw new Error('x'); } })).toEqual(none);
  });

  it('a browser without deliveryType (Safari, Firefox) still reports bytes and time', () => {
    const perf = { getEntriesByName: () => [{ transferSize: 300_000, startTime: 0, responseEnd: 900 } as unknown as PerformanceEntry] };
    expect(readMainFileTiming(A, perf)).toEqual({ transferBytes: 300_000, delivery: null, ms: 900 });
  });

  describe('startAppOpenTracking', () => {
    const realVisibility = Object.getOwnPropertyDescriptor(Document.prototype, 'visibilityState');
    beforeEach(() => {
      vi.stubEnv('PROD', true);
      window.localStorage.removeItem(MAIN_FILE_STORAGE_KEY);
      document.head.innerHTML = `<script type="module" src="${A}"></script>`;
    });
    afterEach(() => {
      vi.unstubAllEnvs();
      document.head.innerHTML = '';
      window.localStorage.removeItem(MAIN_FILE_STORAGE_KEY);
      if (realVisibility) Object.defineProperty(document, 'visibilityState', realVisibility);
      Reflect.deleteProperty(document, 'visibilityState');
    });

    it('a load nobody watched still records the main file, so the next open is not reported as new', () => {
      Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
      startAppOpenTracking();
      expect(window.localStorage.getItem(MAIN_FILE_STORAGE_KEY)).toBe('/assets/index-AAAA.js');
    });

    it('a watched open sends the main file, how it arrived, and the splash notice, read from the real page', () => {
      Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'visible' });
      const track = vi.fn();
      const w = window as unknown as { mixpanel?: { track: typeof track } };
      w.mixpanel = { track };
      document.body.innerHTML = '<div id="root"></div><div id="app-shell-loader" data-slow=""></div>';
      const timing = [{ transferSize: 0, deliveryType: 'cache', startTime: 157, responseEnd: 6499 } as unknown as PerformanceEntry];
      const spy = vi.spyOn(performance, 'getEntriesByName').mockImplementation((n: string) => (n === A ? timing : []));
      try {
        startAppOpenTracking();
        window.dispatchEvent(new Event('pagehide'));
        expect(track).toHaveBeenCalledTimes(1);
        expect(track.mock.calls[0][0]).toBe('app_open');
        expect(track.mock.calls[0][1]).toMatchObject({
          outcome: 'left',
          saw_slow: true,
          main_file: 'no_record',
          main_file_transfer_bytes: 0,
          main_file_delivery: 'cache',
          main_file_ms: 6342,
        });
      } finally {
        spy.mockRestore();
        delete w.mixpanel;
        document.body.innerHTML = '';
      }
    });
  });
});
