/**
 * P1965 parts 1 and 4: which sounds and which notification an open question brings, where the person is, and what ends them.
 * What the browser and Android really do with them is measured outside these tests.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  app: false,
  floating: false,
  floatListeners: new Set<() => void>(),
  play: vi.fn(),
  stopSound: vi.fn(),
  show: vi.fn(async () => undefined),
  close: vi.fn(async () => undefined),
  stopAnswering: vi.fn(),
  setApp: vi.fn(async (_s: number | null, _quiet?: boolean) => false),
}));
vi.mock('@/lib/calls/call-sounds', () => ({ playStillThere: (d: number[]) => { h.play(d); return h.stopSound; } }));
vi.mock('@/lib/calls/still-there-notice', () => ({ showStillThere: h.show, closeStillThere: h.close, answerWhoHoldsTheCall: () => h.stopAnswering }));
vi.mock('@/lib/store-app', () => ({ isStoreApp: () => h.app }));
vi.mock('@/lib/store-app-still-there', () => ({ setAppStillThere: h.setApp }));
vi.mock('@/lib/store-app-call-view', () => ({
  appFloating: () => h.floating,
  subscribeAppFloating: (l: () => void) => { h.floatListeners.add(l); return () => h.floatListeners.delete(l); },
}));

import { startAloneSignals } from '@/app/components/calls/alone-signals';
import { AWAY_AFTER_MS } from '@/app/components/calls/at-the-call';
import { setFloatingWindow } from '@/app/components/calls/floating-window-store';

let visible = true;
let focused = true;
const place = async (v: boolean, f: boolean, settle = AWAY_AFTER_MS) => {
  visible = v;
  focused = f;
  document.dispatchEvent(new Event('visibilitychange'));
  window.dispatchEvent(new Event(f ? 'focus' : 'blur'));
  await vi.advanceTimersByTimeAsync(settle);
};
const start = (seconds = 120) => startAloneSignals({ conversationId: 'c1', endsAt: Date.now() + seconds * 1000 });
/** A floating call window whose focus the test sets. */
function smallWindow() {
  const state = { focus: false };
  const win = Object.assign(new EventTarget(), { document: { hasFocus: () => state.focus } }) as unknown as Window;
  return { win, focus: (on: boolean) => { state.focus = on; win.dispatchEvent(new Event(on ? 'focus' : 'blur')); } };
}

let stop: (() => void) | null = null;
beforeEach(() => {
  vi.useFakeTimers();
  for (const m of [h.play, h.stopSound, h.show, h.close, h.stopAnswering, h.setApp]) m.mockClear();
  h.setApp.mockImplementation(async () => false);
  Object.assign(h, { app: false, floating: false });
  visible = true;
  focused = true;
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => (visible ? 'visible' : 'hidden') });
  document.hasFocus = () => focused;
});
afterEach(() => { stop?.(); stop = null; setFloatingWindow(null); vi.useRealTimers(); });

describe('P1965 in a browser', () => {
  it('at the call: both sounds, no notification', async () => {
    stop = start();
    await vi.advanceTimersByTimeAsync(1000);
    expect(h.play.mock.calls).toEqual([[[0, 90]]]);
    expect(h.show).not.toHaveBeenCalled();
  });

  it('opening with 30 seconds or less left: only the first sound', () => {
    stop = start(30);
    expect(h.play.mock.calls).toEqual([[[0]]]);
  });

  it('opening in a hidden page: the sounds, and the notification at once', () => {
    visible = focused = false;
    stop = start();
    expect(h.play.mock.calls).toEqual([[[0, 90]]]);
    expect(h.show).toHaveBeenCalledExactlyOnceWith({
      conversationId: 'c1', title: 'Are you still there?', body: 'You have been alone in this meeting for 20 minutes.', url: '/chats/c/c1',
    });
  });

  it('opening beside another app in use: the notification too', () => {
    focused = false;
    stop = start();
    expect(h.show).toHaveBeenCalledTimes(1);
  });

  it('leaving the page shows it, coming back removes it, and no sound repeats', async () => {
    stop = start();
    await place(false, false);
    expect(h.show).toHaveBeenCalledTimes(1);
    expect(h.close).not.toHaveBeenCalled();
    await place(true, true);
    expect(h.close).toHaveBeenCalledTimes(1);
    expect(h.play).toHaveBeenCalledTimes(1);
  });

  it('pressing in the pop-out is being at the call; the pop-out merely open is not', async () => {
    const small = smallWindow();
    setFloatingWindow(small.win);
    visible = focused = false;
    stop = start();
    expect(h.show).toHaveBeenCalledTimes(1);
    small.focus(true);
    expect(h.close).toHaveBeenCalledTimes(1);
    small.focus(false);
    await vi.advanceTimersByTimeAsync(AWAY_AFTER_MS);
    expect(h.show).toHaveBeenCalledTimes(2);
  });

  it('going from the page into the pop-out shows nothing on the way', async () => {
    const small = smallWindow();
    setFloatingWindow(small.win);
    stop = start();
    await place(true, false, 50);
    small.focus(true);
    await vi.advanceTimersByTimeAsync(5000);
    expect(h.show).not.toHaveBeenCalled();
  });

  it('the end of the question ends all of it, once, and nothing comes after', async () => {
    visible = focused = false;
    const end = start();
    end();
    end();
    expect(h.stopSound).toHaveBeenCalledTimes(1);
    expect(h.close).toHaveBeenCalledExactlyOnceWith('c1');
    expect(h.stopAnswering).toHaveBeenCalledTimes(1);
    await place(true, true);
    await place(false, false);
    expect(h.show).toHaveBeenCalledTimes(1);
    expect(h.setApp).not.toHaveBeenCalled();
  });

  it('a page that is closed takes its notification along', () => {
    visible = focused = false;
    stop = start();
    window.dispatchEvent(new Event('pagehide'));
    expect(h.close).toHaveBeenCalledTimes(1);
  });
});

describe('P1965 in the Android app', () => {
  beforeEach(() => { h.app = true; });
  const float = async (on: boolean) => {
    h.floating = on;
    h.floatListeners.forEach((l) => l());
    await vi.advanceTimersByTimeAsync(AWAY_AFTER_MS);
  };

  it('in the app: the page sounds, the app is not asked, and a lost focus (the keyboard) is not leaving', async () => {
    stop = start();
    await place(true, false);
    expect(h.play.mock.calls).toEqual([[[0, 90]]]);
    expect(h.setApp).not.toHaveBeenCalled();
  });

  it('away, and the app shows it with sound: the page plays nothing', async () => {
    h.setApp.mockImplementation(async (s) => s !== null);
    visible = false;
    stop = start();
    await vi.advanceTimersByTimeAsync(100_000);
    expect(h.setApp.mock.calls).toEqual([[120, false]]);
    expect(h.play).not.toHaveBeenCalled();
    expect(h.show).not.toHaveBeenCalled();
  });

  it('away, and the app cannot (older version, notifications off): the page plays both', async () => {
    visible = false;
    stop = start();
    await vi.advanceTimersByTimeAsync(0);
    expect(h.play.mock.calls).toEqual([[[0, 90]]]);
  });

  it('away, and the app does not answer: the page plays after a short wait', async () => {
    h.setApp.mockImplementation(() => new Promise<boolean>(() => {}));
    visible = false;
    stop = start();
    expect(h.play).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(2000);
    expect(h.play.mock.calls).toEqual([[[0, 88]]]);
  });

  it('shrunk to the small window after the first sound: the app takes over, the page\'s second sound is off', async () => {
    h.setApp.mockImplementation(async (s) => s !== null);
    stop = start();
    await float(true);
    expect(h.setApp.mock.calls).toEqual([[120, true]]); // the first sound was heard: the app sounds only the second
    expect(h.stopSound).toHaveBeenCalledTimes(1);
    expect(h.play).toHaveBeenCalledTimes(1);
  });

  it('leaving twice in one question: the first alert is not played again', async () => {
    h.setApp.mockImplementation(async (s) => s !== null);
    visible = false;
    stop = start();
    await vi.advanceTimersByTimeAsync(5_000);
    await place(true, true);
    await place(false, false);
    expect(h.setApp.mock.calls.filter(([s]) => s !== null).map(([, quiet]) => quiet)).toEqual([false, true]);
  });

  it('back in the app: its notification goes, and the page owes only the second sound', async () => {
    h.setApp.mockImplementation(async (s) => s !== null);
    visible = false;
    stop = start();
    await vi.advanceTimersByTimeAsync(40_000);
    await place(true, true);
    expect(h.setApp).toHaveBeenLastCalledWith(null);
    expect(h.play).toHaveBeenCalledTimes(1);
    expect(h.play.mock.calls[0]![0]).toHaveLength(1);
    expect(h.play.mock.calls[0]![0][0]).toBeCloseTo(50, 0);
  });

  it('the question closes while the app has not answered: its late answer starts nothing, and its notification is taken back', async () => {
    let answer: (sounded: boolean) => void = () => {};
    h.setApp.mockImplementation((s) => (s === null ? Promise.resolve(false) : new Promise<boolean>((r) => { answer = r; })));
    visible = false;
    start()();
    answer(false);
    await vi.advanceTimersByTimeAsync(5000);
    expect(h.play).not.toHaveBeenCalled();
    expect(h.setApp).toHaveBeenLastCalledWith(null);
  });
});
