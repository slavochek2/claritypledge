/**
 * P1857 round 5: D69 (the ask pair above a desktop's tray), D70 (Your Mirror's list), D72 (the request notice and the
 * host's knock), D74 (the "ended the round" words once).
 */
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ChatSummary } from '@/app/data/chat-service';
import type { ListeningRound } from '@/app/data/call-listening-types';

const h = vi.hoisted(() => ({
  toast: vi.fn(),
  conv: { value: { status: 'ready', server: [] as unknown[], messages: [] as unknown[], hasMore: false, loadingEarlier: false, loadEarlier: () => Promise.resolve() } },
  count: { value: 2 },
}));
vi.mock('sonner', () => ({ toast: Object.assign(h.toast, { error: vi.fn() }) }));
vi.mock('@/app/contexts/room-capture-context', () => ({ useRoomCapture: () => ({ roomId: 'r1', phase: 'capturing', conversationId: 'c1' }) }));
vi.mock('@/app/pages/chat/use-clarify-availability', () => ({ useClarifyDraftAvailability: () => true, useClarifyAvailable: () => true }));
vi.mock('@/app/pages/chat/use-clarify-recording', () => ({ useClarifyRecording: () => ({ press: vi.fn(), pending: false }) }));
vi.mock('@/app/pages/chat/call/RoundTopic', () => ({ RoundTopicCard: () => <div data-testid="topic-card">the point</div> }));
vi.mock('@/app/pages/chat/call/use-topic-preview', () => ({ useTopicPreview: () => ({ text: 'the point' }) }));
vi.mock('@/app/pages/chat/use-conversation', async (importActual) => ({ ...(await importActual<typeof import('@/app/pages/chat/use-conversation')>()), useConversationMessages: () => h.conv.value }));
vi.mock('@/app/data/clarify-thread-read', async (importActual) => ({ ...(await importActual<typeof import('@/app/data/clarify-thread-read')>()), countClarifiesBefore: () => Promise.resolve(h.count.value) }));
vi.mock('@/app/pages/chat/use-conversation-read', () => ({ useConversationRead: () => undefined }));
vi.mock('@/app/pages/chat/mirror-state', async (importActual) => ({ ...(await importActual<typeof import('@/app/pages/chat/mirror-state')>()), useRestoreMirrorStatuses: () => undefined }));
vi.mock('@/app/pages/chat/ClarifyCountsScope', () => ({ ClarifyCountsScope: ({ children }: { children: ReactNode }) => <>{children}</> }));
vi.mock('@/app/pages/chat/use-message-actions', () => ({ useMessageActions: () => ({ actions: {}, dialogs: null }) }));
vi.mock('@/app/pages/chat/MessageList', () => ({
  MessageList: ({ conv }: { conv: { messages: { id: string }[] } }) => <ul>{conv.messages.map((m) => <li key={m.id} data-msg={m.id}><p>{m.id}</p><button type="button" aria-label={`menu ${m.id}`} /></li>)}</ul>,
}));

import { usePhoneRoundOver } from '@/app/components/calls/use-phone-round-over';
import { RoomAskPair } from '@/app/components/calls/room/RoomAskPair';
import { RequestNotice } from '@/app/components/calls/room/RequestNotice';
import { MirrorThreads } from '@/app/components/calls/room/MirrorThreads';
import { MeetingWaitingPopup } from '@/app/pages/chat/meeting/MeetingWaitingPopup';
import { wantsToJoinText } from '@/app/pages/chat/meeting/meeting-copy';
import { ChatContext, type ChatContextValue } from '@/app/pages/chat/chat-state';
import { applyRoundSideEffects } from '@/app/hooks/use-listening-round-events';
import { LISTENING_GAME_UI } from '@/app/pages/chat/call/call-listening-copy';
import type { TranscribeAction } from '@/app/components/calls/CallControls';
import type { CallMirror } from '@/app/components/calls/use-call-mirror';
import { clearCallNotices, useCallNotices } from '@/app/components/calls/room/call-notices';
import { QUIET_ATTR, makeFillKeeper } from '@/app/components/calls/room/one-filled';

afterEach(() => { cleanup(); document.body.innerHTML = ''; });
beforeEach(() => { h.toast.mockClear(); clearCallNotices(); });

/** D110: a filled button that was on screen first, and the keeper that decides the look of what arrives after it. */
const otherFilledFirst = () => {
  const other = document.createElement('button');
  other.className = 'bg-blue-600';
  other.textContent = 'Other';
  document.body.appendChild(other);
  const keeper = makeFillKeeper(document.body);
  keeper.settle();
  return { other, keeper };
};
const said = () => renderHook(() => useCallNotices()).result.current.map((n) => n.text);

const transcribe = (over: Partial<TranscribeAction> = {}): TranscribeAction => ({ on: true, starting: false, start: vi.fn(), askStart: vi.fn(), tryAgain: vi.fn(), stop: vi.fn(), ...over }) as TranscribeAction;

describe('D69: Clarify has one fixed place; the ask or the way back stands beside it, never both', () => {
  const slots = {
    ask: { kind: 'ask', onAsk: vi.fn(), optedIn: true, busy: false },
    back: { kind: 'back', state: 'waiting', onReturn: vi.fn() },
    none: null,
  } as const;
  it.each([['ask', slots.ask], ['back', slots.back], ['none', slots.none]])('slot %s: Clarify is there', (_name, slot) => {
    render(<RoomAskPair slot={slot as never} onClarify={vi.fn()} transcribe={transcribe()} />);
    expect(screen.getByTestId('call-clarify')).toHaveTextContent(LISTENING_GAME_UI.clarify);
  });
  it('the ask slot has only the ask, the back slot only "Back to round · state", the empty slot neither', () => {
    const has = () => [screen.queryByTestId('call-request-to-listen'), screen.queryByTestId('call-round-return')].map(Boolean);
    const view = render(<RoomAskPair slot={slots.ask} onClarify={vi.fn()} transcribe={transcribe()} />);
    expect(has()).toEqual([true, false]);
    view.rerender(<RoomAskPair slot={slots.back} onClarify={vi.fn()} transcribe={transcribe()} />);
    expect(has()).toEqual([false, true]);
    expect(screen.getByTestId('call-round-return')).toHaveTextContent(`${LISTENING_GAME_UI.backToRound} · waiting`);
    view.rerender(<RoomAskPair slot={slots.none} onClarify={vi.fn()} transcribe={transcribe()} />);
    expect(has()).toEqual([false, false]);
  });
  it('Clarify stays in the same place in the pair whatever the slot holds (D39: nothing moves when the slot changes)', () => {
    const view = render(<RoomAskPair slot={slots.ask} onClarify={vi.fn()} transcribe={transcribe()} />);
    const columnOf = () => Array.from(screen.getByTestId('call-ask-pair').children).findIndex((c) => c.contains(screen.getByTestId('call-clarify')));
    const first = columnOf();
    view.rerender(<RoomAskPair slot={slots.back} onClarify={vi.fn()} transcribe={transcribe()} />);
    expect(columnOf()).toBe(first);
    view.rerender(<RoomAskPair slot={slots.none} onClarify={vi.fn()} transcribe={transcribe()} />);
    expect(columnOf()).toBe(first);
  });
  it('D78: nobody to ask (alone, or no listening here): the one button stands in the middle, with no empty place beside it', () => {
    const view = render(<RoomAskPair slot={null} solo onClarify={vi.fn()} transcribe={transcribe()} />);
    expect(screen.getByTestId('call-ask-pair').children).toHaveLength(1);
    expect(screen.getByTestId('call-ask-pair').className).toContain('justify-center');
    view.rerender(<RoomAskPair slot={slots.ask} onClarify={vi.fn()} transcribe={transcribe()} />);
    expect(screen.getByTestId('call-ask-pair').children).toHaveLength(2);
  });
  // D110 replaced the quiet prop: the way back is drawn filled, and arrives blue-bordered when another button is filled (D19).
  it('D110: the way back is filled, and arrives blue-bordered when something else has the filled button', () => {
    const view = render(<RoomAskPair slot={slots.back} onClarify={vi.fn()} transcribe={null} />);
    makeFillKeeper(document.body).settle();
    expect(screen.getByTestId('call-round-return').className).toContain('bg-blue-600');
    expect(screen.getByTestId('call-round-return')).not.toHaveAttribute(QUIET_ATTR);
    view.unmount();
    const { keeper } = otherFilledFirst();
    render(<RoomAskPair slot={slots.back} onClarify={vi.fn()} transcribe={null} />);
    keeper.settle();
    expect(screen.getByTestId('call-round-return')).toHaveAttribute(QUIET_ATTR);
  });
  it('without listening or Clarify (no slot, no transcribe) there is nothing to press', () => {
    render(<RoomAskPair slot={null} onClarify={vi.fn()} transcribe={null} />);
    expect(screen.queryByTestId('call-clarify')).toBeNull();
    expect(screen.queryByTestId('call-transcribe')).toBeNull();
  });
});

describe('D72: the request notice', () => {
  const round = (over: Partial<ListeningRound> = {}) => ({ id: 'r1', speakerId: 'u2', partnerId: 'u1', pointId: null, storyId: null, status: 'pending', ...over }) as ListeningRound;
  const game = (over: { selfOptedIn?: boolean } = {}) => ({
    listening: { busyAction: null, selfOptedIn: true, rosterLoaded: true, ...over },
    authorNames: { u2: 'Ben Okri' },
    ask: { acceptRequest: vi.fn(), declineRequest: vi.fn() },
  });
  const show = (r: ListeningRound, g = game()) => render(<RequestNotice round={r} game={g as never} userId="u1" />);

  it('reads "{name} asks you to listen" with Accept and Not now side by side', () => {
    const g = game();
    show(round(), g);
    const notice = screen.getByTestId('listening-request-notice');
    expect(notice).toHaveAccessibleName('Ben asks you to listen');
    expect(notice).toHaveTextContent('Ben asks you to listen');
    fireEvent.click(screen.getByTestId('listening-accept'));
    expect(g.ask.acceptRequest).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByTestId('listening-not-now'));
    expect(g.ask.declineRequest).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('listening-accept').parentElement).toBe(screen.getByTestId('listening-not-now').parentElement);
  });
  // Round 8, D107: "About a story" + "Show all" became the one control "See the story".
  it('D107: with no point or story there is no topic line; with one there is "See the story" / "See the point"', () => {
    const view = show(round());
    expect(screen.queryByTestId('request-topic')).toBeNull();
    view.unmount();
    const story = show(round({ storyId: 's1' }));
    expect(screen.getByTestId('request-topic')).toHaveTextContent(LISTENING_GAME_UI.seeTheStory);
    story.unmount();
    show(round({ pointId: 'p1' }));
    expect(screen.getByTestId('request-topic')).toHaveTextContent(LISTENING_GAME_UI.seeThePoint);
  });
  it('the topic line opens the point inside the notice, with its own scroll, and closes again', () => {
    show(round({ pointId: 'p1' }));
    const toggle = screen.getByTestId('request-topic');
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByTestId('request-topic-body')).toBeNull();
    fireEvent.click(toggle);
    const body = screen.getByTestId('request-topic-body');
    expect(screen.getByTestId('listening-request-notice')).toContainElement(body);
    expect(body.className).toContain('overflow-y-auto');
    expect(screen.getByTestId('listening-request-notice').className).toContain('max-h-[50dvh]');
    expect(screen.getByTestId('topic-card')).toBeInTheDocument();
    fireEvent.click(toggle);
    expect(screen.queryByTestId('request-topic-body')).toBeNull();
  });
  // Round 8, D108: the button itself says it, and the explaining line is gone.
  it('D108: the filled button reads "Review principle" only to someone who has not opted in', () => {
    const view = show(round(), game({ selfOptedIn: false }));
    expect(screen.getByTestId('listening-accept')).toHaveTextContent(LISTENING_GAME_UI.reviewPrinciple);
    expect(screen.queryByTestId('listening-accept-order')).toBeNull();
    view.unmount();
    show(round(), game({ selfOptedIn: true }));
    expect(screen.getByTestId('listening-accept')).toHaveTextContent(LISTENING_GAME_UI.accept);
  });
  // D110 replaced D93: Accept's look is decided when it appears and stays; it is not taken away or given back later.
  it('D110: Accept arrives blue-bordered while another filled button shows and stays so; otherwise it is filled', () => {
    const view = show(round(), game());
    makeFillKeeper(document.body).settle();
    expect(screen.getByTestId('listening-accept').className).toContain('bg-blue-600');
    expect(screen.getByTestId('listening-accept')).not.toHaveAttribute(QUIET_ATTR);
    view.unmount();
    const { other, keeper } = otherFilledFirst();
    show(round(), game());
    keeper.settle();
    expect(screen.getByTestId('listening-accept')).toHaveAttribute(QUIET_ATTR);
    expect(screen.getByTestId('listening-not-now').className).not.toContain('bg-blue-600');
    other.remove();
    keeper.settle();
    expect(screen.getByTestId('listening-accept')).toHaveAttribute(QUIET_ATTR);
  });
});

describe('D72: the host\'s "wants to join" card stands in the same place, its Admit always filled', () => {
  const state = (over: object = {}) => ({ popup: { people: [{ name: 'Cleo Park' }], line: null }, close: vi.fn(), view: vi.fn(), admitFirst: vi.fn(), stillWaiting: true, busy: false, ...over }) as never;
  it('says who wants to join, with Admit filled when nothing else has the filled button', () => {
    render(<MeetingWaitingPopup state={state()} />);
    expect(screen.getByRole('group')).toHaveAccessibleName(wantsToJoinText([{ name: 'Cleo Park' }]));
    expect(screen.getByRole('button', { name: 'Admit' }).className).toContain('bg-blue-600');
  });
  // Round 12, D130 replaced D110's blue-bordered Admit: always filled, and it takes nobody's fill.
  it('D130: Admit arrives filled beside another filled button, takes nobody\'s fill, and does not count for what comes after it', () => {
    const { other, keeper } = otherFilledFirst();
    render(<MeetingWaitingPopup state={state()} />);
    keeper.settle();
    const admit = screen.getByRole('button', { name: 'Admit' });
    expect(admit.className).toContain('bg-blue-600');
    expect(admit).not.toHaveAttribute(QUIET_ATTR);
    expect(other).not.toHaveAttribute(QUIET_ATTR);
    other.remove();
    keeper.settle();
    const later = document.createElement('button');
    later.className = 'bg-blue-600';
    later.textContent = 'Submit';
    document.body.appendChild(later);
    keeper.settle();
    expect(later).not.toHaveAttribute(QUIET_ATTR);
    expect(admit).not.toHaveAttribute(QUIET_ATTR);
  });
});

describe('D74: "ended the round" once: the notice only when the round\'s view is not on screen', () => {
  const round = (over: Partial<ListeningRound> = {}) => ({ id: 'r1', threadRootId: 'root1', speakerId: 'u1', partnerId: 'u2', listenerId: 'u2', starterId: 'u1', endedBy: 'u2', status: 'cancelled', ...over }) as ListeningRound;
  const apply = (incoming: ListeningRound, prevStatus: ListeningRound['status'], isRoundShown?: (root: string) => boolean) =>
    applyRoundSideEffects({ incoming, prevStatus, userId: 'u1', authorNames: { u2: 'Ben Okri' }, clearDraft: vi.fn(), closeDeclineForm: vi.fn(), clearPendingSlider: vi.fn(), isRoundShown });
  // D113: these are call notices at the top, no longer toasts.
  it('D113: an active round the other person ends (stored as cancelled): "ended the round" in a notice when its view is not on screen', () => {
    apply(round(), 'active', () => false);
    expect(said()).toEqual([LISTENING_GAME_UI.endedNotice('Ben Okri')]);
    expect(h.toast).not.toHaveBeenCalled();
  });
  it('the same while the round is on screen: no notice (its own panel says it)', () => {
    apply(round(), 'active', (root) => root === 'root1');
    expect(said()).toEqual([]);
    expect(h.toast).not.toHaveBeenCalled();
  });
  it('D113: a request the other person withdrew before it began: the "cancelled" notice, not "ended"', () => {
    apply(round(), 'pending', () => false);
    expect(said()).toEqual([LISTENING_GAME_UI.cancelledNotice]);
    expect(h.toast).not.toHaveBeenCalled();
  });
  it('your own press ends it without a notice (control)', () => {
    apply(round({ endedBy: 'u1' }), 'active', () => false);
    expect(said()).toEqual([]);
    expect(h.toast).not.toHaveBeenCalled();
  });
  it('D113: an ended round the other person ended: the notice off screen, none on screen', () => {
    apply(round({ status: 'ended' }), 'active', () => false);
    expect(said()).toHaveLength(1);
    act(() => clearCallNotices());
    apply(round({ status: 'ended' }), 'active', () => true);
    expect(said()).toEqual([]);
    expect(h.toast).not.toHaveBeenCalled();
  });
});

describe('D74: a phone keeps the round the other person ended on its sheet', () => {
  type P = Parameters<typeof usePhoneRoundOver>[0];
  const r = (status: string, endedBy: string | null = null, root = 'root-1') => ({ id: `id-${root}`, threadRootId: root, status, endedBy }) as unknown as ListeningRound;
  const run = (first: Partial<P>) => renderHook((p: P) => usePhoneRoundOver(p), { initialProps: { inView: true, ownRoot: 'root-1', rounds: [r('active')], userId: 'me', ...first } });
  const over = (round: ListeningRound): P => ({ inView: false, ownRoot: null, rounds: [round], userId: 'me' });

  it('on screen when they ended or withdrew it: it stays until closed', () => {
    for (const s of ['ended', 'cancelled']) {
      const { result, rerender } = run({});
      expect(result.current).toBeNull();
      rerender(over(r(s, 'them')));
      expect(result.current?.round.status).toBe(s);
      act(() => result.current?.close());
      expect(result.current).toBeNull();
    }
  });
  it('D81: a request answered Not now is not kept on the sheet; the other person ending the round still is (D74)', () => {
    const { result, rerender } = run({ rounds: [r('pending')] });
    rerender(over(r('declined', 'them')));
    expect(result.current).toBeNull();
    const ended = run({});
    ended.rerender(over(r('ended', 'them')));
    expect(ended.result.current?.round.status).toBe('ended');
  });
  it('folded or covered then, or ended by you: nothing stays', () => {
    const covered = run({});
    covered.rerender({ inView: false, ownRoot: 'root-1', rounds: [r('active')], userId: 'me' });
    covered.rerender(over(r('ended', 'them')));
    expect(covered.result.current).toBeNull();
    const own = run({});
    own.rerender(over(r('ended', 'me')));
    expect(own.result.current).toBeNull();
  });
  it('your next round takes its place', () => {
    const { result, rerender } = run({});
    rerender(over(r('ended', 'them')));
    rerender({ inView: true, ownRoot: 'root-2', rounds: [r('ended', 'them'), r('pending', null, 'root-2')], userId: 'me' });
    expect(result.current).toBeNull();
  });
});

describe('D70: Your Mirror lists this call\'s Clarifies', () => {
  const SINCE = '2026-12-18T09:00:00Z';
  const summary = { conversationId: 'mirror-1', kind: 'mirror', unreadCount: 0 } as unknown as ChatSummary;
  const clarify = (id: string, createdAt: string) => ({ id, threadRootId: null, kind: 'clarify', createdAt, isDeleted: false });
  const mirror = (over: Partial<CallMirror> = {}): CallMirror => ({ summary, rootId: null, open: vi.fn(), back: vi.fn(), since: SINCE, earlierOpen: false, setEarlierOpen: vi.fn(), ...over });
  const show = async (m: CallMirror, withButton = false) => {
    render(
      <ChatContext.Provider value={{ chats: [summary], userId: 'user-id-1', authors: {} } as unknown as ChatContextValue}>
        <MemoryRouter>
          <MirrorThreads summary={summary} mirror={m} visible intro={(centred) => <div data-testid="intro" data-centred={String(centred)}>what Clarify does{withButton && <button type="button" data-testid="mirror-clarify">Clarify</button>}</div>} above={null} top={null} />
        </MemoryRouter>
      </ChatContext.Provider>,
    );
    await act(async () => { await new Promise((r) => setTimeout(r, 30)); });
  };
  beforeEach(() => {
    h.count.value = 2;
    h.conv.value = { ...h.conv.value, messages: [clarify('earlier-a', '2026-12-01T10:00:00Z'), clarify('earlier-b', '2026-12-02T10:00:00Z'), clarify('now-a', '2026-12-18T10:00:00Z'), clarify('now-b', '2026-12-18T11:00:00Z')] };
  });

  it('only those made since the call started, in order, newest at the bottom; the older ones are folded under "Earlier (n)", closed', async () => {
    await show(mirror());
    expect(screen.getAllByRole('listitem').map((li) => li.textContent)).toEqual(['now-a', 'now-b']);
    await waitFor(() => expect(screen.getByTestId('mirror-earlier')).toHaveTextContent('Earlier (2)'));
    expect(screen.getByTestId('mirror-earlier')).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByTestId('intro')).toBeNull();
  });
  it('pressing "Earlier (n)" asks to open it; open, the older ones come first and this call\'s last', async () => {
    const m = mirror();
    await show(m);
    fireEvent.click(screen.getByTestId('mirror-earlier'));
    expect(m.setEarlierOpen).toHaveBeenCalledWith(true);
    cleanup();
    await show(mirror({ earlierOpen: true }));
    expect(screen.getAllByRole('listitem').map((li) => li.textContent)).toEqual(['earlier-a', 'earlier-b', 'now-a', 'now-b']);
    expect(screen.getByTestId('mirror-earlier')).toHaveAttribute('aria-expanded', 'true');
    fireEvent.click(screen.getByTestId('mirror-earlier'));
  });
  it('a press on a Clarify goes inside; its own buttons keep their own press', async () => {
    const m = mirror();
    await show(m);
    fireEvent.click(screen.getByRole('button', { name: 'menu now-a' }));
    expect(m.open).not.toHaveBeenCalled();
    fireEvent.click(screen.getByText('now-a'));
    expect(m.open).toHaveBeenCalledWith('now-a');
  });
  it('none in this call: the sentence stands in the middle and there is no list; only older ones leave the line', async () => {
    h.conv.value = { ...h.conv.value, messages: [clarify('earlier-a', '2026-12-01T10:00:00Z')] };
    await show(mirror());
    expect(screen.getByTestId('intro')).toHaveAttribute('data-centred', 'true');
    expect(screen.queryByTestId('call-mirror-threads')).toBeNull();
    expect(screen.getByTestId('mirror-earlier')).toBeInTheDocument();
  });
  it('a desktop has no Clarify button in the Mirror (it is above the tray); a phone has one under the sentence', async () => {
    h.conv.value = { ...h.conv.value, messages: [] };
    await show(mirror(), false);
    expect(screen.queryByTestId('mirror-clarify')).toBeNull();
    cleanup();
    await show(mirror(), true);
    expect(screen.getAllByTestId('mirror-clarify')).toHaveLength(1);
  });
  it('"Earlier" reads on until an older Clarify is in; a page that fails is asked for once, and "Load earlier" stays in reach', async () => {
    const loadEarlier = vi.fn(() => Promise.resolve());
    const reply = { id: 'reply', threadRootId: 'x', kind: 'text', createdAt: '2026-12-10T10:00:00Z', isDeleted: false };
    h.conv.value = { ...h.conv.value, messages: [reply], hasMore: true, loadEarlier };
    await show(mirror());
    expect(loadEarlier).not.toHaveBeenCalled(); // closed: nothing older is wanted
    cleanup();
    await show(mirror({ earlierOpen: true }));
    expect(loadEarlier).toHaveBeenCalledTimes(1); // the page did not come: no loop
    expect(screen.getByTestId('call-mirror-threads')).toBeInTheDocument();
    cleanup();
    h.conv.value = { ...h.conv.value, messages: [clarify('earlier-a', '2026-12-01T10:00:00Z'), reply] };
    await show(mirror({ earlierOpen: true }));
    expect(loadEarlier).toHaveBeenCalledTimes(1); // found one: the rest is for the list's own button
    h.conv.value = { ...h.conv.value, hasMore: false, loadEarlier: () => Promise.resolve() };
  });
  it('a reload keeps the same list: the split is by the server\'s start time, not by when this page opened', async () => {
    await show(mirror({ since: '2026-12-18T10:30:00Z' }));
    expect(screen.getAllByRole('listitem').map((li) => li.textContent)).toEqual(['now-b']);
    cleanup();
    await show(mirror({ since: '2026-12-18T09:00:00Z' }));
    expect(screen.getAllByRole('listitem').map((li) => li.textContent)).toEqual(['now-a', 'now-b']);
  });
});
