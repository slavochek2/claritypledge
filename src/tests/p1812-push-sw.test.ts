/**
 * @file p1812-push-sw.test.ts
 * @description P1812: public/push-sw.js (and the click handler of call-notify-sw.js) run for real in a fake worker scope.
 * Every "shows nothing" has a control next to it that shows something.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const ORIGIN = 'https://clarity.test';
const read = (f: string) => readFileSync(resolve(process.cwd(), 'public', f), 'utf-8');

interface Note { title: string; tag: string; body?: string; silent?: boolean; renotify?: boolean; requireInteraction?: boolean; icon?: string; data?: { url?: string; kind?: string }; close: () => void }
interface Win { url: string; focused: boolean; visibilityState: string; focus: ReturnType<typeof vi.fn>; postMessage: ReturnType<typeof vi.fn> }

let notes: Note[];
let wins: Win[];
let openWindow: ReturnType<typeof vi.fn>;
let subscribed: boolean;
let listeners: Record<string, Array<(e: unknown) => void>>;

function win(url: string, over: Partial<Win> = {}): Win {
  const w: Win = { url: `${ORIGIN}${url}`, focused: false, visibilityState: 'hidden', focus: vi.fn(async () => w), postMessage: vi.fn((_m: unknown, ports?: MessagePort[]) => { ports?.[0]?.postMessage(true); }), ...over };
  return w;
}

function loadScripts(...files: string[]) {
  notes = [];
  wins = [];
  listeners = {};
  openWindow = vi.fn(async () => null);
  subscribed = true;
  const self = {
    location: { origin: ORIGIN },
    addEventListener: (type: string, fn: (e: unknown) => void) => { (listeners[type] ??= []).push(fn); },
    registration: {
      pushManager: { getSubscription: vi.fn(async () => (subscribed ? {} : null)) },
      showNotification: vi.fn(async (title: string, o: Omit<Note, 'title' | 'close'>) => {
        notes = notes.filter((n) => n.tag !== o.tag); // same tag replaces
        const n: Note = { title, ...o, close: () => { notes = notes.filter((x) => x !== n); } };
        notes.push(n);
      }),
      getNotifications: vi.fn(async (f?: { tag?: string }) => notes.filter((n) => !f?.tag || n.tag === f.tag)),
    },
    clients: { matchAll: vi.fn(async () => wins), openWindow },
  };
  for (const f of files) new Function('self', read(f))(self);
  return self;
}

async function push(payload: unknown, kind: 'json' | 'garbage' | 'empty' = 'json') {
  const data = kind === 'empty' ? null : { json: () => { if (kind === 'garbage') throw new SyntaxError('bad'); return payload; } };
  const waits: Promise<unknown>[] = [];
  listeners.push!.forEach((fn) => fn({ data, waitUntil: (p: Promise<unknown>) => waits.push(p) }));
  await Promise.all(waits);
}

async function click(n: { tag: string; data?: unknown }) {
  const close = vi.fn();
  const waits: Promise<unknown>[] = [];
  listeners.notificationclick!.forEach((fn) => fn({ notification: { tag: n.tag, data: n.data, close }, waitUntil: (p: Promise<unknown>) => waits.push(p) }));
  await Promise.all(waits);
  return close;
}

const message = (over: Record<string, unknown> = {}) => ({ type: 'message', conv: 'c1', title: 'Anna', body: 'I am late', url: '/chats/c/c1', ...over });
const ring = (over: Record<string, unknown> = {}) => ({ type: 'ring', call: 'k1', conv: 'c1', title: 'Anna is calling you', body: 'Audio call', url: '/chats/c/c1', ...over });
const stop = (reason: string, over: Record<string, unknown> = {}) => ({ type: 'stop', call: 'k1', conv: 'c1', reason, title: 'Call ended', body: '', url: '/chats/c/c1', ...over });

beforeEach(() => { loadScripts('call-notify-sw.js', 'push-sw.js'); });

describe('P1812 message push', () => {
  it('control: no window open shows the notice with the chat tag, renotify and the url', async () => {
    await push(message());
    expect(notes).toHaveLength(1);
    expect(notes[0]).toMatchObject({ title: 'Anna', body: 'I am late', tag: 'chat-c1', renotify: true, icon: '/icons/icon-192.png', data: { url: '/chats/c/c1', kind: 'message' } });
  });
  it('shows nothing when a focused, visible window is on that chat (query and trailing slash ignored)', async () => {
    wins = [win('/chats/c/c1/?x=1#top', { focused: true, visibilityState: 'visible' })];
    await push(message());
    expect(notes).toHaveLength(0);
  });
  it('controls: a focused window on another chat, an unfocused one, and a hidden one on that chat all still show it', async () => {
    for (const w of [
      win('/chats/c/c2', { focused: true, visibilityState: 'visible' }),
      win('/chats/c/c1', { focused: false, visibilityState: 'visible' }),
      win('/chats/c/c1', { focused: true, visibilityState: 'hidden' }),
    ]) {
      notes = [];
      wins = [w];
      await push(message());
      expect(notes).toHaveLength(1);
    }
  });
  it('a second message in the same chat replaces the first (one notice per chat)', async () => {
    await push(message({ body: 'one' }));
    await push(message({ body: 'two' }));
    expect(notes.map((n) => n.body)).toEqual(['two']);
  });
});

describe('P1812 ring push', () => {
  it('control: no window shows the ring, held until answered, with the call tag', async () => {
    await push(ring());
    expect(notes[0]).toMatchObject({ tag: 'call-k1', requireInteraction: true, data: { url: '/chats/c/c1', kind: 'ring' } });
  });
  it('shows nothing when a focused, visible window of the site exists (any page)', async () => {
    wins = [win('/feed', { focused: true, visibilityState: 'visible' })];
    await push(ring());
    expect(notes).toHaveLength(0);
  });
  it('control: a visible but unfocused window, or a hidden one, still gets the ring', async () => {
    wins = [win('/feed', { focused: false, visibilityState: 'visible' }), win('/x', { focused: true, visibilityState: 'hidden' })];
    await push(ring());
    expect(notes).toHaveLength(1);
  });
  it('a ring that arrives after its ending re-shows the ending silently, never the ring', async () => {
    await push(stop('missed', { title: 'Missed call from Anna' }));
    await push(ring());
    expect(notes).toHaveLength(1);
    expect(notes[0]).toMatchObject({ title: 'Missed call from Anna', tag: 'call-k1', silent: true, data: { kind: 'ended' } });
    expect(notes[0]!.requireInteraction).toBeUndefined();
  });
  it('control: a ring over an earlier ring (not ended) shows the ring', async () => {
    await push(ring({ title: 'first' }));
    await push(ring({ title: 'second' }));
    expect(notes.map((n) => [n.title, n.data?.kind])).toEqual([['second', 'ring']]);
  });
});

describe('P1812 stop push', () => {
  it('missed: shown silent, replacing the ring banner, even with a visible window', async () => {
    await push(ring());
    wins = [win('/feed', { focused: true, visibilityState: 'visible' })];
    await push(stop('missed', { title: 'Missed call from Anna' }));
    expect(notes).toHaveLength(1);
    expect(notes[0]).toMatchObject({ title: 'Missed call from Anna', silent: true, data: { kind: 'ended' } });
  });
  it.each(['answered', 'declined', 'ended'])('%s: with a visible window the banner is only closed, nothing is shown', async (reason) => {
    await push(ring());
    wins = [win('/feed', { visibilityState: 'visible' })];
    await push(stop(reason));
    expect(notes).toHaveLength(0);
  });
  it.each(['answered', 'declined', 'ended'])('%s control: with no visible window the banner is replaced by a silent notice', async (reason) => {
    await push(ring());
    wins = [win('/feed', { visibilityState: 'hidden' })];
    await push(stop(reason, { title: 'Call ended' }));
    expect(notes).toHaveLength(1);
    expect(notes[0]).toMatchObject({ title: 'Call ended', silent: true, data: { kind: 'ended' } });
  });
});

describe('P1812 malformed payloads show something neutral', () => {
  const neutral = { title: 'ClarityPledge', body: 'Open ClarityPledge to see what is new', data: { url: '/chats' } };
  it('control: a good payload is not neutral', async () => {
    await push(message());
    expect(notes[0]!.title).toBe('Anna');
  });
  it.each([
    ['not JSON', undefined, 'garbage'],
    ['no data', undefined, 'empty'],
    ['an array', [1, 2], 'json'],
    ['an unknown type', { type: 'weird' }, 'json'],
    ['a message without a chat', message({ conv: undefined }), 'json'],
    ['a message with an off-site url', message({ url: 'https://evil.test/x' }), 'json'],
    ['a protocol-relative url', message({ url: '//evil.test/x' }), 'json'],
    ['a ring without a call', ring({ call: undefined }), 'json'],
    ['a stop with a backslash url', stop('missed', { url: '/\\evil.test' }), 'json'],
  ] as const)('%s', async (_name, payload, kind) => {
    await push(payload, kind);
    expect(notes).toHaveLength(1);
    expect(notes[0]).toMatchObject(neutral);
    expect(notes[0]!.tag.startsWith('chat-')).toBe(true);
  });
});

describe('P1812 notification clicks', () => {
  const data = (kind: string, url = '/chats/c/c1') => ({ url, kind });
  it('closes the notice; with a tab already on that path it only focuses it', async () => {
    const w = win('/chats/c/c1/');
    wins = [win('/feed'), w];
    const close = await click({ tag: 'chat-c1', data: data('message') });
    expect(close).toHaveBeenCalledTimes(1);
    expect(w.focus).toHaveBeenCalled();
    expect(w.postMessage).not.toHaveBeenCalled();
    expect(openWindow).not.toHaveBeenCalled();
  });
  it('another tab open: focuses it and tells it where to go (no reload)', async () => {
    const w = win('/feed');
    wins = [w];
    await click({ tag: 'chat-c1', data: data('message') });
    expect(w.focus).toHaveBeenCalled();
    expect(w.postMessage.mock.calls[0]![0]).toEqual({ type: 'cp-open', url: '/chats/c/c1' });
    expect(openWindow).not.toHaveBeenCalled();
  });
  it('a first tab that stays does not stop a second one from moving, and no new window opens', async () => {
    const answer = (goes: boolean) => ((_m: unknown, t: MessagePort[]) => t[0]!.postMessage(goes)) as never;
    const live = win('/live/abc');
    const feed = win('/feed');
    live.postMessage.mockImplementation(answer(false));
    feed.postMessage.mockImplementation(answer(true));
    wins = [live, feed];
    await click({ tag: 'chat-c1', data: data('message') });
    expect(feed.focus).toHaveBeenCalledTimes(1);
    expect(live.focus).not.toHaveBeenCalled();
    expect(openWindow).not.toHaveBeenCalled();
  });
  it('no tab open: opens one on the path', async () => {
    await click({ tag: 'chat-c1', data: data('message') });
    expect(openWindow).toHaveBeenCalledWith('/chats/c/c1');
  });
  it('the neutral notice opens /chats; an off-site url in the data is ignored', async () => {
    await click({ tag: 'chat-neutral', data: data('neutral', '/chats') });
    expect(openWindow).toHaveBeenLastCalledWith('/chats');
    await click({ tag: 'chat-c1', data: data('message', '//evil.test') });
    expect(openWindow).toHaveBeenLastCalledWith('/chats');
  });
  it('an ended call notice is handled by push-sw.js alone', async () => {
    const w = win('/feed');
    wins = [w];
    const close = await click({ tag: 'call-k1', data: data('ended') });
    expect(close).toHaveBeenCalledTimes(1);
    expect(w.postMessage).toHaveBeenCalledTimes(1);
  });
  it('a ringing call notice is handled by call-notify-sw.js alone, which only focuses the tab: its page shows the call itself', async () => {
    const w = win('/feed');
    wins = [w];
    const close = await click({ tag: 'call-k1', data: data('ring') });
    expect(close).toHaveBeenCalledTimes(1);
    expect(w.focus).toHaveBeenCalledTimes(1);
    expect(w.postMessage).not.toHaveBeenCalled();
    expect(openWindow).not.toHaveBeenCalled();
  });
  it('a page-raised call notice (data without kind) still goes to call-notify-sw.js, and with no tab opens the chat', async () => {
    const close = await click({ tag: 'call-k2', data: { url: '/chats/c/c9' } });
    expect(close).toHaveBeenCalledTimes(1);
    expect(openWindow).toHaveBeenCalledTimes(1);
    expect(openWindow).toHaveBeenCalledWith('/chats/c/c9');
  });
  it('other tags are left alone by both scripts', async () => {
    wins = [win('/feed')];
    const close = await click({ tag: 'other-1', data: data('message') });
    expect(close).not.toHaveBeenCalled();
    expect(wins[0]!.focus).not.toHaveBeenCalled();
  });
  it('pushsubscriptionchange: nothing is registered for it', () => {
    expect(listeners.pushsubscriptionchange).toBeUndefined();
  });
});

describe('P1812 review round 1', () => {
  it.each([
    ['declines', (_m: unknown, ports?: MessagePort[]) => { ports?.[0]?.postMessage(false); }],
    ['never answers', () => undefined],
  ])('an open tab that %s is left where it is, and the chat opens in a new window', async (_name, answer) => {
    const w = win('/live/abc', { postMessage: vi.fn(answer as () => void) });
    wins = [w];
    await click({ tag: 'chat-c1', data: { url: '/chats/c/c1', kind: 'message' } });
    expect(w.focus).not.toHaveBeenCalled();
    expect(openWindow).toHaveBeenCalledWith('/chats/c/c1');
  });
  it('an ending that arrives while its ring is still being shown wins', async () => {
    const self = loadScripts('push-sw.js');
    const real = self.registration.getNotifications.getMockImplementation()!;
    let go!: () => void;
    const held = new Promise<void>((r) => { go = r; });
    self.registration.getNotifications.mockImplementationOnce(async (f) => { const before = await real(f); await held; return before; });
    const first = push(ring());
    const second = push(stop('missed', { title: 'Missed call from Anna' }));
    await new Promise((r) => setTimeout(r, 5));
    go();
    await Promise.all([first, second]);
    expect(notes.map((n) => n.title)).toEqual(['Missed call from Anna']);
  });
  it('a ring after an answer that closed its notice does not ring (control: another call does)', async () => {
    wins = [win('/feed', { visibilityState: 'visible' })];
    await push(stop('answered', { title: 'Answered on another device' }));
    expect(notes).toHaveLength(0);
    await push(ring());
    expect(notes).toHaveLength(1);
    expect(notes[0]).toMatchObject({ title: 'Answered on another device', silent: true, data: { kind: 'ended' } });
    await push(ring({ call: 'k2' }));
    expect(notes.find((n) => n.tag === 'call-k2')!.requireInteraction).toBe(true);
  });
  it('nothing that names a person is shown once the subscription has ended (the earlier tests are the control)', async () => {
    subscribed = false;
    await push(message());
    await push(ring());
    await push(stop('missed', { title: 'Missed call from Anna' }));
    expect(notes).toHaveLength(0);
  });
  it('a notice still on its way when the subscription ends is withdrawn', async () => {
    const self = loadScripts('push-sw.js');
    const real = self.registration.showNotification.getMockImplementation()!;
    self.registration.showNotification.mockImplementationOnce(async (t, o) => { subscribed = false; await real(t, o); });
    await push(message());
    expect(self.registration.showNotification).toHaveBeenCalledTimes(1);
    expect(notes).toHaveLength(0);
  });
});
