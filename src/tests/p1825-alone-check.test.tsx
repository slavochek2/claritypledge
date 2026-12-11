/**
 * P1825: the alone check covers meeting chats (kind circle) as well as event meetings; a plain group call never shows it.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, render, screen } from '@testing-library/react';
import { ChatContext } from '@/app/pages/chat/chat-state';
import { AloneCheckDialog } from '@/app/components/calls/AloneCheckDialog';
import { ALONE_ASK_MS } from '@/app/components/calls/alone-check-model';
import type { CallTile } from '@/lib/calls/use-call';

vi.mock('@/app/data/chat-calls', () => ({ stillHere: vi.fn(async () => true) }));

const me: CallTile = { identity: 'me', name: 'Me', isLocal: true, isSpeaking: false, micMuted: false, video: null };

function setup(eventMeeting: boolean, meetingChat: boolean) {
  const call = { status: 'in-call' as const, eventMeeting, tiles: [me] };
  render(
    <AloneCheckDialog
      call={call}
      conversationId="conv-1"
      onLeave={vi.fn(async () => {})}
      meetingChat={meetingChat}
      stillHereOverride={vi.fn(async () => true)}
    />,
  );
}
const advance = async (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });

describe('P1825: the alone check in a meeting chat', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('a meeting chat call asks "Are you still there?" after 20 minutes alone', async () => {
    setup(false, true);
    await advance(ALONE_ASK_MS - 1000);
    expect(screen.queryByTestId('alone-check')).toBeNull();
    await advance(1000);
    expect(screen.getByText('Are you still there?')).toBeTruthy();
  });

  it('a plain group call never asks', async () => {
    setup(false, false);
    await advance(ALONE_ASK_MS * 2);
    expect(screen.queryByTestId('alone-check')).toBeNull();
  });

  it('an event meeting still asks', async () => {
    setup(true, false);
    await advance(ALONE_ASK_MS);
    expect(screen.getByText('Are you still there?')).toBeTruthy();
  });
});

/** Production mounts the dialog WITHOUT `meetingChat`: it reads the chat list from ChatContext (use-meeting-chat.ts). */
function setupFromContext(kind: string) {
  const call = { status: 'in-call' as const, eventMeeting: false, tiles: [me] };
  const chat = { chats: [{ conversationId: 'conv-1', kind }] } as never;
  render(
    <ChatContext.Provider value={chat}>
      <AloneCheckDialog call={call} conversationId="conv-1" onLeave={vi.fn(async () => {})} stillHereOverride={vi.fn(async () => true)} />
    </ChatContext.Provider>,
  );
}

describe('P1825: the alone check reads the chat kind from ChatContext when no prop is given', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('a circle chat in the context asks after 20 minutes alone', async () => {
    setupFromContext('circle');
    await advance(ALONE_ASK_MS - 1000);
    expect(screen.queryByTestId('alone-check')).toBeNull();
    await advance(1000);
    expect(screen.getByText('Are you still there?')).toBeTruthy();
  });

  it('a group chat in the context never asks', async () => {
    setupFromContext('group');
    await advance(ALONE_ASK_MS * 2);
    expect(screen.queryByTestId('alone-check')).toBeNull();
  });
});

describe('P1825 /finish round 5: the still-here write goes from a visible tab only', () => {
  const setVisibility = (v: 'visible' | 'hidden') => Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => v });
  const show = () => act(() => { setVisibility('visible'); document.dispatchEvent(new Event('visibilitychange')); });
  const other: CallTile = { ...me, identity: 'you', name: 'You', isLocal: false };
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => { setVisibility('visible'); vi.useRealTimers(); });

  const mount = (stillHere: () => Promise<unknown>, tiles: CallTile[]) => {
    const el = (t: CallTile[]) => (
      <AloneCheckDialog call={{ status: 'in-call' as const, eventMeeting: false, tiles: t }} conversationId="conv-1" onLeave={vi.fn(async () => {})} meetingChat stillHereOverride={stillHere} />
    );
    const r = render(el(tiles));
    return (t: CallTile[]) => r.rerender(el(t));
  };

  it('sends at once from a visible tab', async () => {
    const stillHere = vi.fn(async () => true);
    mount(stillHere, [me]);
    expect(stillHere).toHaveBeenCalledTimes(1);
  });

  // /finish round 6 (Gemini): a write sent when the tab is shown later would move the sweep's end (21 minutes after the
  // later of alone_since and alone_ack_at) out by up to 20 minutes, so a hidden tab never sends it, even when shown.
  it('alone while hidden: no write, not even when the tab is shown later', async () => {
    setVisibility('hidden');
    const stillHere = vi.fn(async () => true);
    mount(stillHere, [me]);
    expect(stillHere).not.toHaveBeenCalled();
    act(() => { vi.advanceTimersByTime(19 * 60_000); });
    show();
    expect(stillHere).not.toHaveBeenCalled();
  });

  it('company returns before the tab is shown: no write', async () => {
    setVisibility('hidden');
    const stillHere = vi.fn(async () => true);
    const rerender = mount(stillHere, [me]);
    rerender([me, other]);
    show();
    expect(stillHere).not.toHaveBeenCalled();
  });
});
