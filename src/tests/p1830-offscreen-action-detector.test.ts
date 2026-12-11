/**
 * P1830 Part 1 Done-When: mocked visualViewport — action inside → no event; outside → one event;
 * resize back in → no event. Plus: no visualViewport → no event; input focused → no event; one
 * event per screen per load; route is the caller's pattern, never the live path.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const track = vi.fn();
vi.mock('@/lib/mixpanel', () => ({ analytics: { track: (...a: unknown[]) => track(...a) } }));

import {
  watchPrimaryAction,
  measureOverflow,
  resetOffscreenReportsForTest,
  OFFSCREEN_EVENT,
  RESIZE_GRACE_MS,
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

function addAction(top: number, height = 48, name = 'start') {
  const el = document.createElement('button');
  el.setAttribute('data-primary-action', name);
  el.getBoundingClientRect = () => ({ top, bottom: top + height, left: 16, right: 368, width: 352, height, x: 16, y: top, toJSON: () => ({}) }) as DOMRect;
  document.body.appendChild(el);
  return el;
}

async function settle() {
  // fonts.ready (absent in jsdom → resolved promise) + 2 rAF
  await Promise.resolve();
  await vi.advanceTimersByTimeAsync(50);
}

describe('P1830 offscreen primary-action detector', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => setTimeout(() => cb(0), 16) as unknown as number);
    track.mockReset();
    resetOffscreenReportsForTest();
    document.body.innerHTML = '';
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    // @ts-expect-error test cleanup
    delete window.visualViewport;
  });

  it('action inside the visible area → no event', async () => {
    mockViewport(643);
    addAction(560);
    watchPrimaryAction('practice-entry', '/live/:code');
    await settle();
    await vi.advanceTimersByTimeAsync(RESIZE_GRACE_MS + 10);
    expect(track).not.toHaveBeenCalled();
  });

  it('action below the visible area → exactly one event with pattern route and measurements', async () => {
    mockViewport(643);
    addAction(660); // S22 Ultra: 699 layout vs 643 visible
    watchPrimaryAction('practice-entry', '/live/:code');
    await settle();
    await vi.advanceTimersByTimeAsync(RESIZE_GRACE_MS + 10);
    expect(track).toHaveBeenCalledTimes(1);
    const [event, props] = track.mock.calls[0] as [string, Record<string, unknown>];
    expect(event).toBe(OFFSCREEN_EVENT);
    expect(props).toMatchObject({
      screen: 'practice-entry', action: 'start', route: '/live/:code',
      visual_viewport_height: 643, overflow_edge: 'bottom', overflow_px: 65,
    });
    expect(typeof props.device_class).toBe('string');
    // second watch on the same screen in the same load: still one
    watchPrimaryAction('practice-entry', '/live/:code');
    await settle();
    await vi.advanceTimersByTimeAsync(RESIZE_GRACE_MS + 10);
    expect(track).toHaveBeenCalledTimes(1);
  });

  it('toolbar collapses (resize brings the action back in) → no event', async () => {
    const vv = mockViewport(643);
    addAction(660);
    watchPrimaryAction('practice-entry', '/live/:code');
    await settle();
    vv.height = 760;
    vv.fire();
    await vi.advanceTimersByTimeAsync(RESIZE_GRACE_MS + 10);
    expect(track).not.toHaveBeenCalled();
    expect(vv.listenerCount()).toBe(0);
  });

  it('no visualViewport → no event', async () => {
    addAction(2000);
    watchPrimaryAction('practice-entry', '/live/:code');
    await settle();
    await vi.advanceTimersByTimeAsync(RESIZE_GRACE_MS + 10);
    expect(track).not.toHaveBeenCalled();
  });

  it('input focused (keyboard open) → no event', async () => {
    mockViewport(300);
    addAction(660);
    const input = document.createElement('input');
    document.body.appendChild(input);
    input.focus();
    watchPrimaryAction('practice-entry', '/live/:code');
    await settle();
    await vi.advanceTimersByTimeAsync(RESIZE_GRACE_MS + 10);
    expect(track).not.toHaveBeenCalled();
  });

  it('unmount before the grace period ends → no event', async () => {
    mockViewport(643);
    addAction(660);
    const cancel = watchPrimaryAction('practice-entry', '/live/:code');
    await settle();
    cancel();
    await vi.advanceTimersByTimeAsync(RESIZE_GRACE_MS + 10);
    expect(track).not.toHaveBeenCalled();
  });

  it('measureOverflow tolerates 1px rounding', () => {
    expect(measureOverflow({ top: 600, bottom: 644, left: 0, right: 10 }, { offsetTop: 0, offsetLeft: 0, width: 384, height: 643 }).overflowPx).toBe(0);
  });
});
