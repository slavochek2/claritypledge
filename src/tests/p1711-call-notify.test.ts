/**
 * @file p1711-call-notify.test.ts
 * @description P1711 D21, review round 1 (Codex 13): the incoming-call notification closes even when the close crosses a
 * show still in flight (the caller cancels while the browser is putting the notice up), and a show that starts after the
 * close shows nothing. The control: with no close, the notice stays up.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { closeCallNotice, showCallNotice } from '@/lib/calls/call-notify';

interface FakeNote { tag: string; close: () => void }
let notes: FakeNote[] = [];
let finishShow: (() => void) | null = null;

const reg = {
  showNotification: vi.fn((_title: string, opts: NotificationOptions) => new Promise<void>((resolve) => {
    finishShow = () => {
      const note: FakeNote = { tag: opts.tag ?? '', close: () => { notes = notes.filter((x) => x !== note); } };
      notes.push(note);
      resolve();
    };
  })),
  getNotifications: vi.fn(async ({ tag }: { tag: string }) => notes.filter((x) => x.tag === tag)),
};

beforeEach(() => {
  notes = [];
  finishShow = null;
  reg.showNotification.mockClear();
  vi.stubGlobal('Notification', Object.assign(function Notification() {}, { permission: 'granted' }));
  Object.defineProperty(navigator, 'serviceWorker', { configurable: true, value: { getRegistration: async () => reg } });
});
afterEach(() => {
  vi.unstubAllGlobals();
  Reflect.deleteProperty(navigator, 'serviceWorker');
});

const notice = (callId: string) => ({ callId, title: 'Anna is calling', body: 'Audio call', url: '/chat' });
const tick = () => new Promise((r) => setTimeout(r, 0));

describe('P1711 call notification: show and close', () => {
  it('a close that crosses a show in flight still leaves no notice up', async () => {
    const shown = showCallNotice(notice('call-a'));
    await tick();
    expect(reg.showNotification).toHaveBeenCalledTimes(1);
    const closing = closeCallNotice('call-a'); // the ringing ended before the browser finished showing it
    await tick();
    finishShow?.();
    await shown;
    await closing;
    expect(notes).toHaveLength(0);
  });

  it('a show that starts after the close shows nothing', async () => {
    await closeCallNotice('call-b');
    await showCallNotice(notice('call-b'));
    expect(reg.showNotification).not.toHaveBeenCalled();
  });

  it('control: with no close, the notice stays up', async () => {
    const shown = showCallNotice(notice('call-c'));
    await tick();
    finishShow?.();
    await shown;
    expect(notes.map((x) => x.tag)).toEqual(['call-call-c']);
  });
});
