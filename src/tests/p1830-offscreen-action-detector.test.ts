/**
 * P1830 Part 1 Done-When: mocked visualViewport — action inside → no event; outside → one event;
 * resize back in → no event. Plus the review round 1 cases: a watch measures only its own actions,
 * recovers after a loader / focused field / keyboard, ignores scrolled pages, sees a toolbar that
 * expands later, and every route literal a screen passes exists in App.tsx.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

const track = vi.fn();
vi.mock('@/lib/mixpanel', () => ({ analytics: { track: (...a: unknown[]) => track(...a) } }));

import {
  watchPrimaryAction,
  measureOverflow,
  deviceClass,
  resetOffscreenReportsForTest,
  OFFSCREEN_EVENT,
  CONFIRM_MS,
  POLL_MS,
  WATCH_MS,
} from '@/lib/offscreen-action-detector';

type Listener = () => void;
function mockViewport(height: number, width = 384) {
  const listeners = new Set<Listener>();
  const vv = {
    width, height, offsetTop: 0, offsetLeft: 0,
    addEventListener: (_: string, fn: Listener) => listeners.add(fn),
    removeEventListener: (_: string, fn: Listener) => listeners.delete(fn),
    fire() { listeners.forEach(fn => fn()); },
    listenerCount: () => listeners.size,
  };
  Object.defineProperty(window, 'visualViewport', { value: vv, configurable: true });
  return vv;
}

function addAction(name: string, rect: { top: number; height?: number; left?: number; width?: number }) {
  const el = document.createElement('button');
  el.setAttribute('data-primary-action', name);
  const box = { top: rect.top, height: rect.height ?? 48, left: rect.left ?? 16, width: rect.width ?? 352 };
  el.getBoundingClientRect = () => ({
    top: box.top, bottom: box.top + box.height, left: box.left, right: box.left + box.width,
    width: box.width, height: box.height, x: box.left, y: box.top, toJSON: () => ({}),
  }) as DOMRect;
  document.body.appendChild(el);
  return { el, box };
}

const LIVE = ['new-session', 'join-session'] as const;
const run = (ms: number) => vi.advanceTimersByTimeAsync(ms);

describe('P1830 offscreen primary-action detector', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => setTimeout(() => cb(0), 16) as unknown as number);
    track.mockReset();
    resetOffscreenReportsForTest();
    document.body.replaceChildren();
    window.scrollY = 0;
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    Reflect.deleteProperty(window, 'visualViewport');
  });

  it('action inside the visible area → no event', async () => {
    mockViewport(643);
    addAction('new-session', { top: 560 });
    const stop = watchPrimaryAction('live-practice-start', '/live', LIVE);
    await run(WATCH_MS + POLL_MS * 2);
    expect(track).not.toHaveBeenCalled();
    stop();
  });

  it('action below the visible area → exactly one event with pattern route and measurements', async () => {
    mockViewport(643);
    addAction('new-session', { top: 660 }); // S22 Ultra: 699 layout vs 643 visible
    watchPrimaryAction('live-practice-start', '/live/:code', LIVE);
    await run(CONFIRM_MS + POLL_MS);
    expect(track).toHaveBeenCalledTimes(1);
    const [event, props] = track.mock.calls[0] as [string, Record<string, unknown>];
    expect(event).toBe(OFFSCREEN_EVENT);
    expect(props).toMatchObject({
      screen: 'live-practice-start', action: 'new-session', route: '/live/:code',
      visual_viewport_height: 643, overflow_edge: 'bottom', overflow_px: 65,
    });
    watchPrimaryAction('live-practice-start', '/live/:code', LIVE); // same screen, same load
    await run(CONFIRM_MS + POLL_MS * 2);
    expect(track).toHaveBeenCalledTimes(1);
  });

  it('toolbar collapses (resize brings the action back in before confirmation) → no event', async () => {
    const vv = mockViewport(643);
    addAction('new-session', { top: 660 });
    const stop = watchPrimaryAction('live-practice-start', '/live', LIVE);
    await run(100);
    vv.height = 760;
    vv.fire();
    await run(WATCH_MS + POLL_MS * 2);
    expect(track).not.toHaveBeenCalled();
    stop();
  });

  it('horizontal clipping counts', async () => {
    mockViewport(643, 384);
    addAction('new-session', { top: 300, left: 360, width: 80 });
    watchPrimaryAction('live-practice-start', '/live', LIVE);
    await run(CONFIRM_MS + POLL_MS);
    expect(track.mock.calls[0]?.[1]).toMatchObject({ overflow_edge: 'right', overflow_px: 56 });
  });

  it('measures only its own actions: an overlay never reports the page underneath', async () => {
    mockViewport(643);
    addAction('call-control', { top: -200 }); // chat header button scrolled out of view
    addAction('leave', { top: 560 }); // overlay button fits
    const stop = watchPrimaryAction('call-in-call', 'call-overlay', ['leave']);
    await run(WATCH_MS + POLL_MS * 2);
    expect(track).not.toHaveBeenCalled();
    stop();
  });

  it('button that mounts after a loader is still measured', async () => {
    mockViewport(643);
    watchPrimaryAction('live-practice-start', '/live', LIVE);
    await run(POLL_MS * 2); // loader showing, nothing marked
    addAction('new-session', { top: 660 });
    await run(CONFIRM_MS + POLL_MS * 2);
    expect(track).toHaveBeenCalledTimes(1);
  });

  it('focused field pauses counting; after blur the hidden button is reported', async () => {
    mockViewport(643);
    addAction('new-session', { top: 660 });
    const input = document.createElement('input');
    document.body.appendChild(input);
    input.focus();
    watchPrimaryAction('live-practice-start', '/live', LIVE);
    await run(POLL_MS * 3);
    expect(track).not.toHaveBeenCalled();
    input.blur();
    document.dispatchEvent(new FocusEvent('focusout'));
    await run(CONFIRM_MS + POLL_MS * 2);
    expect(track).toHaveBeenCalledTimes(1);
  });

  it('page scrolled away from the top → no event', async () => {
    mockViewport(643);
    addAction('new-session', { top: 660 });
    window.scrollY = 300;
    const stop = watchPrimaryAction('live-practice-start', '/live', LIVE);
    await run(WATCH_MS + POLL_MS * 2);
    expect(track).not.toHaveBeenCalled();
    stop();
  });

  it('toolbar that expands after a passing first check is seen', async () => {
    const vv = mockViewport(760);
    addAction('leave', { top: 660 });
    watchPrimaryAction('call-in-call', 'call-overlay', ['leave']);
    await run(POLL_MS * 2);
    expect(track).not.toHaveBeenCalled();
    vv.height = 643;
    vv.fire();
    await run(CONFIRM_MS + POLL_MS * 2);
    expect(track).toHaveBeenCalledTimes(1);
  });

  it('no visualViewport → no event', async () => {
    addAction('new-session', { top: 2000 });
    watchPrimaryAction('live-practice-start', '/live', LIVE);
    await run(WATCH_MS + POLL_MS * 2);
    expect(track).not.toHaveBeenCalled();
  });

  it('stop before confirmation → no event, listeners removed', async () => {
    const vv = mockViewport(643);
    addAction('new-session', { top: 660 });
    const stop = watchPrimaryAction('live-practice-start', '/live', LIVE);
    await run(100);
    stop();
    await run(WATCH_MS + POLL_MS * 2);
    expect(track).not.toHaveBeenCalled();
    expect(vv.listenerCount()).toBe(0);
  });

  it('measureOverflow tolerates 1px rounding', () => {
    expect(measureOverflow({ top: 600, bottom: 644, left: 0, right: 10 }, { offsetTop: 0, offsetLeft: 0, width: 384, height: 643 }).overflowPx).toBe(0);
  });

  it('deviceClass tells Chromium forks apart', () => {
    const base = 'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) ';
    expect(deviceClass(base + 'SamsungBrowser/25.0 Chrome/121.0 Mobile Safari/537.36', true)).toBe('android-samsung-touch');
    expect(deviceClass(base + 'Chrome/121.0 Mobile Safari/537.36 EdgA/121.0', true)).toBe('android-edge-touch');
    expect(deviceClass(base + 'Chrome/121.0 Mobile Safari/537.36', true)).toBe('android-chrome-touch');
    expect(deviceClass('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Version/18.0 Mobile/15E148 Safari/604.1', true)).toBe('ios-safari-touch');
  });

  it('every route literal passed to usePrimaryActionWatch is a route pattern registered in App.tsx', () => {
    const root = path.resolve(__dirname, '../..');
    const app = fs.readFileSync(path.join(root, 'src/App.tsx'), 'utf8');
    const callers = [
      'src/app/pages/use-live-practice-action-watch.ts',
      'src/app/pages/chat/call/CallControl.tsx',
      'src/app/pages/meeting/MeetingLinkPage.tsx',
    ];
    const literals = callers.flatMap(f => {
      const text = fs.readFileSync(path.join(root, f), 'utf8');
      const call = text.slice(text.indexOf('usePrimaryActionWatch('));
      return [...call.slice(0, call.indexOf(';')).matchAll(/'(\/[^']*)'/g)].map(m => m[1]);
    });
    expect(literals.sort()).toEqual(['/chats/*', '/live', '/live/:code', '/m/:code']); // scan found them all
    for (const p of literals) expect(app, p).toContain(`path="${p}"`);
  });
});
