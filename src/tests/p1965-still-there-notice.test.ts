/**
 * P1965: the browser notification itself (still-there-notice.ts), and what a press on it does. The worker's scripts run for
 * real in a fake worker scope, both of them, since both listen for presses on every notification of the site.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { answerWhoHoldsTheCall, closeStillThere, showStillThere } from '@/lib/calls/still-there-notice';

const NOTICE = { conversationId: 'c1', title: 'Are you still there?', body: 'You have been alone in this meeting for 20 minutes.', url: '/chats/c/c1' };

describe('P1965 show and close', () => {
  interface Up { tag: string; options: NotificationOptions; close: () => void }
  let up: Up[];
  let permission: NotificationPermission;
  let showing: Promise<void>;
  const ask = vi.fn();
  const worker = {
    showNotification: vi.fn(async (_t: string, options: NotificationOptions) => {
      await showing;
      const n: Up = { tag: options.tag!, options, close: () => { up = up.filter((x) => x !== n); } };
      up = [...up.filter((x) => x.tag !== n.tag), n];
    }),
    getNotifications: vi.fn(async ({ tag }: { tag: string }) => up.filter((n) => n.tag === tag)),
  };
  beforeEach(() => {
    up = [];
    permission = 'granted';
    showing = Promise.resolve();
    worker.showNotification.mockClear();
    vi.stubGlobal('Notification', Object.defineProperty(Object.assign(function Notification() {}, { requestPermission: ask }), 'permission', { get: () => permission }));
    Object.defineProperty(navigator, 'serviceWorker', { configurable: true, value: { getRegistration: async () => worker } });
  });
  afterEach(() => { vi.unstubAllGlobals(); Reflect.deleteProperty(navigator, 'serviceWorker'); });

  it('is silent, stays up until answered, and carries its own tag', async () => {
    await showStillThere(NOTICE);
    expect(up).toHaveLength(1);
    expect(up[0]!.options).toMatchObject({ tag: 'still-there-c1', silent: true, requireInteraction: true, body: NOTICE.body, data: { url: '/chats/c/c1', conversationId: 'c1' } });
  });

  it('comes back after it was closed (a second question, 20 minutes later)', async () => {
    await showStillThere(NOTICE);
    await closeStillThere('c1');
    expect(up).toHaveLength(0);
    await showStillThere(NOTICE);
    expect(up).toHaveLength(1);
  });

  it('a close that crosses a show on its way leaves nothing up', async () => {
    let finish: () => void = () => {};
    showing = new Promise((r) => { finish = r; });
    void showStillThere(NOTICE);
    const closed = closeStillThere('c1');
    finish();
    await closed;
    expect(worker.showNotification).toHaveBeenCalledTimes(1);
    expect(up).toHaveLength(0);
  });

  it('a page that is being closed takes it away without waiting for any answer of the browser', async () => {
    await showStillThere(NOTICE);
    void closeStillThere('c1');
    expect(up).toHaveLength(0);
  });

  it('not allowed: nothing is shown and nothing is asked', async () => {
    permission = 'default';
    await showStillThere(NOTICE);
    permission = 'denied';
    await showStillThere(NOTICE);
    expect(worker.showNotification).not.toHaveBeenCalled();
    expect(ask).not.toHaveBeenCalled();
  });

  it('a notification the browser refuses breaks neither the caller nor the next one', async () => {
    worker.showNotification.mockRejectedValueOnce(new TypeError('refused'));
    await expect(showStillThere(NOTICE)).resolves.toBeUndefined();
    await showStillThere(NOTICE);
    expect(up).toHaveLength(1);
  });
});

describe('P1965 a press on it', () => {
  const ORIGIN = 'https://clarity.test';
  interface Tab { url: string; focus: ReturnType<typeof vi.fn>; postMessage: (m: unknown, ports?: MessagePort[]) => void }
  let tabs: Tab[];
  let openWindow: ReturnType<typeof vi.fn>;
  let listeners: Array<(e: unknown) => void>;
  const tab = (url: string, answers: (m: { type?: string; conversationId?: string }, port: MessagePort) => void = () => {}): Tab => {
    const t: Tab = { url: `${ORIGIN}${url}`, focus: vi.fn(async () => t), postMessage: vi.fn((m: unknown, ports?: MessagePort[]) => answers(m as { type?: string }, ports![0]!)) };
    return t;
  };
  const holds = (m: { type?: string; conversationId?: string }, port: MessagePort) => { if (m.type === 'cp-holds-call' && m.conversationId === 'c1') port.postMessage(true); };

  beforeEach(() => {
    tabs = [];
    listeners = [];
    openWindow = vi.fn(async () => null);
    const self = {
      location: { origin: ORIGIN },
      addEventListener: (type: string, fn: (e: unknown) => void) => { if (type === 'notificationclick') listeners.push(fn); },
      registration: { pushManager: { getSubscription: async () => null }, showNotification: vi.fn(), getNotifications: async () => [] },
      clients: { matchAll: async () => tabs, openWindow },
    };
    for (const f of ['call-notify-sw.js', 'push-sw.js']) new Function('self', readFileSync(resolve(process.cwd(), 'public', f), 'utf8'))(self);
  });
  async function press(tag = 'still-there-c1', data: unknown = { url: '/chats/c/c1', conversationId: 'c1' }) {
    const close = vi.fn();
    const waits: Promise<unknown>[] = [];
    for (const fn of listeners) fn({ notification: { tag, data, close }, waitUntil: (p: Promise<unknown>) => waits.push(p) });
    await Promise.all(waits);
    return { close, handled: waits.length };
  }

  it('focuses the tab that holds the call, wherever it is, and waits for no other', async () => {
    tabs = [tab('/chats/c/c1'), tab('/events', holds), tab('/me')]; // the first never answers; the call is minimised on /events
    const from = Date.now();
    const { close, handled } = await press();
    expect(tabs[1]!.focus).toHaveBeenCalledTimes(1);
    expect(tabs[0]!.focus).not.toHaveBeenCalled();
    expect(Date.now() - from).toBeLessThan(500);
    expect(handled).toBe(1); // exactly one listener acts on it
    expect(close).toHaveBeenCalledTimes(1);
    expect(openWindow).not.toHaveBeenCalled();
  });

  it('a tab that cannot be asked does not keep the others from answering', async () => {
    const closing = tab('/closing', () => { throw new Error('gone'); });
    tabs = [closing, tab('/events', holds)];
    await press();
    expect(tabs[1]!.focus).toHaveBeenCalledTimes(1);
  });

  it('no tab says yes: an open tab comes forward after a short wait; with none, the chat opens', async () => {
    tabs = [tab('/me')];
    await press();
    expect(tabs[0]!.focus).toHaveBeenCalledTimes(1);
    tabs = [];
    await press();
    expect(openWindow).toHaveBeenCalledExactlyOnceWith('/chats/c/c1');
  });

  it('a path to another site is never opened', async () => {
    await press('still-there-c1', { url: '//evil.test', conversationId: 'c1' });
    expect(openWindow).toHaveBeenCalledExactlyOnceWith('/');
  });

  it('a ring\'s notification is not asked about (control)', async () => {
    tabs = [tab('/me', holds)];
    await press('call-k1', { url: '/chats/c/c1' });
    expect(tabs[0]!.postMessage).not.toHaveBeenCalledWith(expect.objectContaining({ type: 'cp-holds-call' }), expect.anything());
  });
});

describe('P1965 the page answers for its own call only', () => {
  it('yes for its conversation, silence for another, and silence after the question closed', () => {
    const worker = new EventTarget();
    Object.defineProperty(navigator, 'serviceWorker', { configurable: true, value: worker });
    const stop = answerWhoHoldsTheCall('c1');
    const ask = (conversationId: string) => {
      const port = { postMessage: vi.fn() };
      worker.dispatchEvent(Object.assign(new Event('message'), { data: { type: 'cp-holds-call', conversationId }, ports: [port] }));
      return port.postMessage.mock.calls;
    };
    expect(ask('c1')).toEqual([[true]]);
    expect(ask('c2')).toEqual([]);
    stop();
    expect(ask('c1')).toEqual([]);
    Reflect.deleteProperty(navigator, 'serviceWorker');
  });
});
