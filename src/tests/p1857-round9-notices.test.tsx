/**
 * P1857 round 9, D113: what someone else did is said for a few seconds in one place at the top of the call: at most three,
 * all for the same time (longer when there is more to read), staying while the pointer or the keyboard rests on them.
 */
import { act, cleanup, fireEvent, render, renderHook, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ChatSummary } from '@/app/data/chat-service';
import type { CallTile } from '@/lib/calls/call-config';

const h = vi.hoisted(() => ({
  waiting: {
    conversationId: 'c1',
    people: [{ profileId: 'user-id-1234', name: 'Test Guest' }],
    allBusy: false,
    busy: new Set<string>(),
    admit: vi.fn(),
  },
  fresh: [] as { profileId: string; name: string }[],
}));
vi.mock('@/app/pages/chat/meeting/use-host-waiting', () => ({ useHostWaiting: () => h.waiting }));
vi.mock('@/app/pages/chat/meeting/meeting-waiting-store', async (orig) => ({
  ...(await orig<typeof import('@/app/pages/chat/meeting/meeting-waiting-store')>()),
  takeUnannounced: () => h.fresh.splice(0),
}));
vi.mock('@/lib/calls/call-sounds', async (orig) => ({ ...(await orig<typeof import('@/lib/calls/call-sounds')>()), playKnockTone: vi.fn() }));

import { CallNoticeList } from '@/app/components/calls/room/CallNoticeList';
import { NOTICE_MS, clearCallNotices, noticeMs, sayInCall, useCallNotices, type CallNoticeKind } from '@/app/components/calls/room/call-notices';
import { usePeopleNotices, PEOPLE_SETTLE_MS } from '@/app/components/calls/room/use-people-notices';
import { useMessageNotice } from '@/app/components/calls/room/use-call-notice-sources';
import { useWaitingPopup } from '@/app/pages/chat/meeting/use-waiting-popup';
import { MeetingWaitingPopup } from '@/app/pages/chat/meeting/MeetingWaitingPopup';
import { ChatContext, type ChatContextValue } from '@/app/pages/chat/chat-state';
import { CALL_SCREEN_COPY } from '@/app/pages/chat/call/call-screen-copy';

const pass = (ms: number) => act(() => { vi.advanceTimersByTime(ms); });
const say = (text: string, kind: CallNoticeKind = 'people', id = text) => act(() => sayInCall({ id, kind, text }));
const cards = () => [...document.querySelectorAll('[data-call-notice]')] as HTMLElement[];
const shown = () => cards().map((c) => c.textContent);
const list = (props: { knocking?: boolean; onOpenChat?: () => void } = {}) =>
  render(<CallNoticeList knocking={props.knocking} onOpenChat={props.onOpenChat ?? (() => {})} onOpenThread={() => {}} />);

function setVisibility(state: 'visible' | 'hidden') {
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => state });
  document.dispatchEvent(new Event('visibilitychange'));
}

beforeEach(() => {
  vi.useFakeTimers();
  clearCallNotices();
});
afterEach(() => {
  cleanup();
  clearCallNotices();
  setVisibility('visible');
  vi.useRealTimers();
});

describe('D113: how long', () => {
  it('8 seconds, and one more for every 15 characters over 60', () => {
    expect(NOTICE_MS).toBe(8000);
    expect(noticeMs('a'.repeat(60))).toBe(8000);
    expect(noticeMs('a'.repeat(61))).toBe(9000);
    expect(noticeMs('a'.repeat(75))).toBe(9000);
    expect(noticeMs('a'.repeat(76))).toBe(10000);
  });

  it('it is shown for that time and then goes', () => {
    list();
    say('Test Guest joined');
    pass(7999);
    expect(shown()).toEqual(['Test Guest joined']);
    pass(1);
    expect(shown()).toEqual([]);
  });

  it('the pointer resting on it keeps it, and it stays at least 2 seconds after the pointer leaves', () => {
    list();
    say('Test Guest joined');
    pass(7500);
    fireEvent.pointerEnter(cards()[0]!);
    pass(60_000);
    expect(shown()).toHaveLength(1);
    fireEvent.pointerLeave(cards()[0]!);
    pass(1999);
    expect(shown()).toHaveLength(1);
    pass(1);
    expect(shown()).toEqual([]);
  });

  it('the keyboard\'s focus in it keeps it the same way', () => {
    list();
    say('Test Guest joined');
    pass(7500);
    const close = screen.getByRole('button', { name: CALL_SCREEN_COPY.close });
    act(() => close.focus());
    pass(60_000);
    expect(shown()).toHaveLength(1);
    act(() => close.blur());
    pass(1999);
    expect(shown()).toHaveLength(1);
    pass(1);
    expect(shown()).toEqual([]);
  });

  it('new words for the same event keep its time', () => {
    list();
    say('Someone joined', 'people', 'one');
    pass(5000);
    say('Test Guest joined', 'people', 'one');
    expect(shown()).toEqual(['Test Guest joined']);
    pass(3000);
    expect(shown()).toEqual([]);
  });

  it('a hidden page does not use up its time', () => {
    list();
    act(() => setVisibility('hidden'));
    say('Test Guest joined');
    pass(60_000);
    expect(shown()).toHaveLength(1);
    act(() => setVisibility('visible'));
    pass(7999);
    expect(shown()).toHaveLength(1);
    pass(1);
    expect(shown()).toEqual([]);
  });
});

describe('D113: which are shown', () => {
  it('× closes one and leaves the others', () => {
    list();
    say('One');
    say('Two');
    fireEvent.click(screen.getAllByRole('button', { name: CALL_SCREEN_COPY.close })[0]!);
    expect(shown()).toEqual(['Two']);
  });

  it('three at most, the oldest first and first to go', () => {
    list();
    for (const t of ['One', 'Two', 'Three', 'Four']) say(t);
    expect(shown()).toEqual(['Two', 'Three', 'Four']);
  });

  it('a guest who wants to join takes one of the three places', () => {
    list({ knocking: true });
    for (const t of ['One', 'Two', 'Three']) say(t);
    expect(shown()).toEqual(['Two', 'Three']);
  });

  it("who joined or left goes before a breakout room's message, however many join (P1908)", () => {
    list();
    say('Red: are we done?', 'room-message');
    for (const t of ['One', 'Two', 'Three', 'Four']) say(t, 'people');
    expect(shown()).toEqual(['Red: are we done?', 'Three', 'Four']);
  });

  it("a guest at the door does not push out a breakout room's message either (P1908)", () => {
    list({ knocking: true });
    say('Red: are we done?', 'room-message');
    for (const t of ['One', 'Two']) say(t, 'people');
    expect(shown()).toEqual(['Red: are we done?', 'Two']);
  });

  it.each(['reminder', 'message'] as const)('one %s at a time: the newer one takes its place', (kind) => {
    list();
    say('Older', kind);
    say('Newer', kind);
    expect(shown()).toEqual(['Newer']);
  });

  it('a screen reader line is mounted before there is anything to say', () => {
    list();
    const status = screen.getByRole('status');
    expect(status).toHaveClass('sr-only');
    expect(status.textContent).toBe('');
    say('Test Guest joined');
    expect(screen.getByRole('status')).toBe(status);
    expect(status).toHaveTextContent('Test Guest joined');
  });
});

describe('D113: who joined and who left', () => {
  const tile = (identity: string, name: string, isLocal = false) => ({ identity, name, isLocal }) as unknown as CallTile;
  const me = tile('user-id-0000', 'Me Tester', true);
  const ada = tile('user-id-1111', 'Ada Tester');
  const bo = tile('user-id-2222', 'Bo Tester');
  const cy = tile('user-id-3333', 'Cy Tester');
  const call = (tiles: CallTile[], on = true) => {
    const said = renderHook(() => useCallNotices());
    const view = renderHook(({ t }) => usePeopleNotices(t, on), { initialProps: { t: tiles } });
    pass(PEOPLE_SETTLE_MS);
    const now = (next: CallTile[], wait = PEOPLE_SETTLE_MS) => { view.rerender({ t: next }); pass(wait); };
    return { now, texts: () => said.result.current.map((n) => n.text) };
  };

  it('nothing for the people already there', () => {
    expect(call([me, ada]).texts()).toEqual([]);
  });

  it('someone joins, then leaves', () => {
    const c = call([me, ada]);
    c.now([me, ada, bo]);
    expect(c.texts()).toEqual([CALL_SCREEN_COPY.joinedCall(['Bo'])]);
    clearCallNotices();
    c.now([me, ada]);
    expect(c.texts()).toEqual([CALL_SCREEN_COPY.leftCall(['Bo'])]);
  });

  it('several at once are one line', () => {
    const c = call([me, ada]);
    c.now([me, ada, bo, cy]);
    expect(c.texts()).toEqual([CALL_SCREEN_COPY.joinedCall(['Bo', 'Cy'])]);
  });

  it('gone and back within the settle time says nothing', () => {
    const c = call([me, ada, bo]);
    c.now([me, ada], PEOPLE_SETTLE_MS - 500);
    c.now([me, ada, bo]);
    expect(c.texts()).toEqual([]);
  });

  it('nothing where it is off (a call of two)', () => {
    const c = call([me], false);
    c.now([me, ada]);
    expect(c.texts()).toEqual([]);
  });
});

describe('D113: a message', () => {
  const chat = (unread: number) => ({
    conversationId: 'c1', kind: 'dm', other: { name: 'Test Partner' }, unreadCount: unread,
    lastMessage: { id: `m${unread}`, senderId: 'user-id-2222', body: 'hello there', isDeleted: false, createdAt: '' },
  }) as unknown as ChatSummary;
  function Said({ c }: { c: ChatSummary }) {
    useMessageNotice(c, false);
    return null;
  }

  it('its notice opens the chat, goes, and is not a filled button', () => {
    const onOpenChat = vi.fn();
    const tree = (c: ChatSummary) => (
      <ChatContext.Provider value={{ userId: 'user-id-1234' } as unknown as ChatContextValue}>
        <Said c={c} />
        <CallNoticeList onOpenChat={onOpenChat} onOpenThread={() => {}} />
      </ChatContext.Provider>
    );
    const view = render(tree(chat(0)));
    expect(screen.queryByTestId('call-chat-notice')).toBeNull();
    view.rerender(tree(chat(1)));
    const notice = screen.getByTestId('call-chat-notice');
    expect(notice).toHaveTextContent('hello there');
    expect(notice.className).not.toContain('bg-blue-600');
    fireEvent.click(notice);
    expect(onOpenChat).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('call-chat-notice')).toBeNull();
  });
});

describe('D113: "wants to join" rests like the other notices', () => {
  function Popup() {
    return <MeetingWaitingPopup state={useWaitingPopup('c1', false)} />;
  }
  const popup = () => screen.queryByTestId('meeting-waiting-popup');

  beforeEach(() => { h.fresh.push(...h.waiting.people); });

  it('left alone it goes after its time', () => {
    render(<Popup />);
    pass(7999);
    expect(popup()).not.toBeNull();
    pass(1);
    expect(popup()).toBeNull();
  });

  it('under the pointer it stays, and at least 2 seconds after the pointer leaves', () => {
    render(<Popup />);
    pass(7500);
    fireEvent.pointerEnter(popup()!);
    pass(60_000);
    expect(popup()).not.toBeNull();
    fireEvent.pointerLeave(popup()!);
    pass(1999);
    expect(popup()).not.toBeNull();
    pass(1);
    expect(popup()).toBeNull();
  });

  it('a hidden tab does not use up its time: the host who comes back still finds it, for what was left', () => {
    render(<Popup />);
    pass(3000);
    act(() => setVisibility('hidden'));
    pass(60_000);
    expect(popup()).not.toBeNull();
    act(() => setVisibility('visible'));
    pass(4999);
    expect(popup()).not.toBeNull();
    pass(1);
    expect(popup()).toBeNull();
  });
});
