/** P1908: a message written in a breakout room reaches the host anywhere and the people in that room, and nobody else. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ReactNode } from 'react';
import { act, cleanup, render, renderHook, screen } from '@testing-library/react';
import { readBreakout, resetServerClockForTests, type Breakout } from '@/lib/calls/breakout';
import type { Breakouts } from '@/app/contexts/use-breakouts';
import type { ChatMessage } from '@/app/data/chat-service';
import { ChatContext, type ChatContextValue, type ChatEvent } from '@/app/pages/chat/chat-state';
import { useThreadOnScreen } from '@/app/pages/chat/threads-on-screen';
import { TranscriptRootContent } from '@/app/pages/chat/TranscriptRootContent';
import { parseRoomRoot } from '@/app/data/session-thread-title';
import { clearCallNotices, useCallNotices } from '@/app/components/calls/room/call-notices';
import { fakeBreakouts } from './helpers/p1711-call-fakes';

const h = vi.hoisted(() => ({ since: vi.fn(), authors: vi.fn() }));
vi.mock('@/app/data/chat-thread-replies', () => ({ listRepliesSince: h.since }));
vi.mock('@/app/data/chat-ui-helpers', async (ia) => ({ ...(await ia<object>()), getChatAuthors: h.authors }));

import { forgetRoomMessages, useRoomMessages, useUnseenRoomThreads } from '@/app/components/calls/breakout/room-messages';

const T0 = Date.parse('2026-12-27T10:00:00Z');
const copy = readBreakout({
  session: 's1', rev: 1, open: true, at: new Date(T0).toISOString(), opened_at: new Date(T0).toISOString(), host: 'host',
  rooms: [{ id: 'r1', name: 'Red', root: 'm1' }, { id: 'r2', name: 'Blue', root: 'm2' }], people: {},
}) as Breakout;
const [red, blue] = copy.rooms;
let n = 0;
const message = (over: Partial<ChatMessage> = {}) => ({
  id: `x${++n}`, authorId: 'a', body: 'are we done?', createdAt: new Date(T0 + 5000).toISOString(), threadRootId: 'm1', isDeleted: false, isTranscription: false, systemKind: null, kind: 'text', ...over,
}) as unknown as ChatMessage;

let listeners: Set<(e: ChatEvent) => void>;
let chat: ChatContextValue;
const emit = (e: ChatEvent) => act(async () => { listeners.forEach((l) => l(e)); await Promise.resolve(); });
const arrives = (over: Partial<ChatMessage> = {}, type: 'INSERT' | 'UPDATE' = 'INSERT') => emit({ type: 'message', event: { type, message: message(over) } });
const host = (over: Partial<Breakouts> = {}) => fakeBreakouts({ copy, open: true, isHost: true, ...over });
const guest = (over: Partial<Breakouts> = {}) => fakeBreakouts({ copy, open: true, ...over });
const wrapper = ({ children }: { children: ReactNode }) => <ChatContext.Provider value={chat}>{children}</ChatContext.Provider>;
const listen = (b: Breakouts, me = 'me') => renderHook((now: Breakouts) => {
  useRoomMessages(now, 'call1', 'c1', me);
  return { said: useCallNotices().map((x) => x.text), dot: useUnseenRoomThreads().size };
}, { wrapper, initialProps: b });

beforeEach(() => {
  vi.setSystemTime(T0);
  resetServerClockForTests();
  clearCallNotices();
  forgetRoomMessages(null);
  listeners = new Set();
  chat = { authors: { a: { id: 'a', name: 'Anna Berg' } }, subscribe: (l: (e: ChatEvent) => void) => { listeners.add(l); return () => listeners.delete(l); } } as unknown as ChatContextValue;
  h.since.mockReset().mockResolvedValue([]);
  h.authors.mockReset().mockResolvedValue([{ id: 'b', name: 'Ben Oak' }]);
});
afterEach(() => { cleanup(); vi.useRealTimers(); });

describe('P1908 who is told', () => {
  it('the host, in the main call and in another room', async () => {
    for (const room of [null, blue]) {
      cleanup();
      clearCallNotices();
      forgetRoomMessages(null);
      const { result } = listen(host({ room: room ?? null }));
      await arrives();
      expect(result.current).toEqual({ said: ['Red · Anna: are we done?'], dot: 1 });
    }
  });
  it('the people in that room, and nobody in another one or in the main call', async () => {
    const told = async (room: Breakouts['room']) => {
      cleanup();
      clearCallNotices();
      forgetRoomMessages(null);
      const { result } = listen(guest({ room }));
      await arrives();
      return result.current.said.length;
    };
    expect(await told(red ?? null)).toBe(1);
    expect(await told(blue ?? null)).toBe(0);
    expect(await told(null)).toBe(0);
  });
  it('not of your own message, a transcript line, a line of the app, the mirror, an edit, or another thread', async () => {
    const { result } = listen(host());
    for (const over of [{ authorId: 'me' }, { isTranscription: true }, { systemKind: 'call' }, { kind: 'agent' }, { threadRootId: 'other' }, { threadRootId: null }]) await arrives(over as Partial<ChatMessage>);
    await arrives({}, 'UPDATE');
    expect(result.current).toEqual({ said: [], dot: 0 });
    await arrives(); // control
    expect(result.current.said).toHaveLength(1);
  });
  it('someone whose name is not loaded yet is read once', async () => {
    const { result } = listen(host());
    await arrives({ authorId: 'b' });
    expect(result.current.said).toEqual(['Red · Ben: are we done?']);
    await arrives({ authorId: 'b', body: 'again' });
    expect(result.current.said).toEqual(['Red · Ben: again']);
    expect(h.authors).toHaveBeenCalledOnce();
  });
  it('a hidden page reads no name; the message is said when the page is shown', async () => {
    const see = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
    h.authors.mockResolvedValue([{ id: 'c', name: 'Cleo Fir' }]);
    const { result } = listen(host());
    await arrives({ authorId: 'c' });
    expect([h.authors.mock.calls.length, result.current.said]).toEqual([0, []]);
    see.mockRestore();
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')); await Promise.resolve(); });
    expect(h.authors).toHaveBeenCalledExactlyOnceWith(['c']);
    expect(result.current.said).toEqual(['Red · Cleo: are we done?']);
  });
  it('another account in the same tab and call starts afresh', async () => {
    const first = listen(host());
    await arrives();
    expect(first.result.current.dot).toBe(1);
    first.unmount();
    expect(listen(host(), 'other').result.current.dot).toBe(0);
  });
});

describe('P1908 one notice for each room, and the dot', () => {
  it("a newer message replaces only its own room's", async () => {
    const { result } = listen(host());
    await arrives({ body: 'one' });
    await arrives({ body: 'two', threadRootId: 'm2' });
    await arrives({ body: 'three' });
    expect(result.current).toEqual({ said: ['Blue · Anna: two', 'Red · Anna: three'], dot: 2 });
  });
  it('a thread on screen says nothing; opening one takes its notice and its part of the dot away', async () => {
    const { result } = listen(host());
    await arrives();
    await arrives({ threadRootId: 'm2' });
    const shown = renderHook(({ on }) => useThreadOnScreen('m1', on), { initialProps: { on: true } });
    expect(result.current).toEqual({ said: ['Blue · Anna: are we done?'], dot: 1 });
    await arrives({ body: 'seen as it comes' });
    expect(result.current.dot).toBe(1);
    shown.rerender({ on: false });
    await arrives({ body: 'not seen' });
    expect(result.current).toEqual({ said: ['Blue · Anna: are we done?', 'Red · Anna: not seen'], dot: 2 });
  });
});

it("the room's line in the chat carries the dot until its thread was opened, also when its notice made way", async () => {
  listen(host());
  const line = (id: string) => (
    <div key={id} data-testid={id}>
      <TranscriptRootContent root={parseRoomRoot("'Red' · breakout room", new Date(T0).toISOString())!} server={message({ id })} stat={undefined} authors={{}} viewerId="me" onThread={vi.fn()} onOpen={vi.fn()} />
    </div>
  );
  render(<>{line('m1')}{line('m2')}</>);
  expect(screen.queryByTestId('thread-room-new')).toBeNull();
  await arrives();
  act(() => clearCallNotices());
  expect(screen.getByTestId('m1')).toContainElement(screen.getByTestId('thread-room-new'));
  renderHook(() => useThreadOnScreen('m1', true));
  expect(screen.queryByTestId('thread-room-new')).toBeNull();
});

describe('P1908 after a dropped connection', () => {
  it('the host is told what was written meanwhile, once, by one read of the open rooms', async () => {
    const { result } = listen(host());
    const missed = message({ body: 'missed' });
    h.since.mockResolvedValue([missed]);
    vi.setSystemTime(T0 + 60_000);
    await emit({ type: 'resync' });
    expect(h.since).toHaveBeenCalledExactlyOnceWith('c1', ['m1', 'm2'], new Date(T0).toISOString());
    expect(result.current.said).toEqual(['Red · Anna: missed']);
    clearCallNotices();
    await emit({ type: 'resync' });
    expect(h.since).toHaveBeenLastCalledWith('c1', ['m1', 'm2'], new Date(T0 + 50_000).toISOString());
    await emit({ type: 'message', event: { type: 'INSERT', message: missed } });
    expect(result.current.said).toEqual([]);
  });
  it('the regular re-read of an open chat is no reason to read: nothing is known to be missed', async () => {
    listen(host());
    await emit({ type: 'resync', timer: true });
    expect(h.since).not.toHaveBeenCalled();
  });
  it('a read that failed is made again from the same moment', async () => {
    listen(host());
    h.since.mockRejectedValueOnce(new Error('offline'));
    vi.setSystemTime(T0 + 60_000);
    await emit({ type: 'resync' });
    await emit({ type: 'resync' });
    expect(h.since.mock.calls.map((c) => c[2])).toEqual([new Date(T0).toISOString(), new Date(T0).toISOString()]);
  });
  it('the call itself was lost and is back: read again; a first look at the rooms reads nothing', async () => {
    const first = listen(host());
    expect(h.since).not.toHaveBeenCalled();
    first.unmount();
    await act(async () => { listen(host()); });
    expect(h.since).toHaveBeenCalledOnce();
  });
  it('someone who came into the room meanwhile is not told what was written before that', async () => {
    const { rerender } = listen(guest());
    vi.setSystemTime(T0 + 30_000);
    rerender(guest({ room: red ?? null }));
    vi.setSystemTime(T0 + 60_000);
    await emit({ type: 'resync' });
    expect(h.since).toHaveBeenCalledExactlyOnceWith('c1', ['m1'], new Date(T0 + 30_000).toISOString());
  });
  it('someone in the main call reads nothing', async () => {
    listen(guest());
    await emit({ type: 'resync' });
    expect(h.since).not.toHaveBeenCalled();
  });
});
