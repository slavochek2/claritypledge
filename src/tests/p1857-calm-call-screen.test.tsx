/**
 * @file p1857-calm-call-screen.test.tsx
 * @description P1857: the pieces that are new with the calm call screen. One-tap asking and the principle that may stand
 * in its way (D5, D6), what may be said before both have answered (D7), a request that goes away under the finger, and a
 * round's own chat line not passing for a message. The real calls are in e2e/p1857-*.spec.ts.
 */
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ChatSummary } from '@/app/data/chat-service';
import type { ListeningCheck, ListeningRound } from '@/app/data/call-listening-game';
import type { ListeningGameState } from '@/app/hooks/use-listening-game';

const h = vi.hoisted(() => ({ toast: Object.assign(vi.fn(), { error: vi.fn(), success: vi.fn() }), accept: vi.fn(), decline: vi.fn() }));
vi.mock('sonner', () => ({ toast: h.toast }));
vi.mock('@/app/data/call-listening-game', async (orig) => ({
  ...(await orig<typeof import('@/app/data/call-listening-game')>()),
  acceptListeningRound: h.accept,
  declineListeningRound: h.decline,
}));

import { CallChatNotice } from '@/app/components/calls/CallChatNotice';
import { RoomAskPair } from '@/app/components/calls/room/RoomAskPair';
import { finishedRounds, foldedRoundLine, roomStep, roundState, roundWord } from '@/app/components/calls/room/room-step';
import { useRoomAsk } from '@/app/components/calls/use-room-ask';
import { useListeningActions } from '@/app/hooks/use-listening-actions';
import { LISTENING_GAME_UI } from '@/app/pages/chat/call/call-listening-copy';
import { ChatContext, type ChatContextValue } from '@/app/pages/chat/chat-state';

const ME = 'u1';
const NAMES: Record<string, string> = { u1: 'Elif Example', u2: 'Tessa Example', u3: 'Oskar Example' };
const nameOf = (id: string) => NAMES[id];

const round = (over: Partial<ListeningRound> = {}): ListeningRound => ({
  id: 'r1', conversationId: 'c1', status: 'active', starterId: ME, partnerId: 'u2', speakerId: ME, listenerId: 'u2',
  speakerSlider: null, listenerSlider: null, threadRootId: 'm1', createdAt: '2026-01-01T00:00:00Z', ringSeq: 0, stateVersion: 1,
  ...over,
}) as unknown as ListeningRound;

const check = (over: Partial<ListeningCheck> = {}): ListeningCheck => ({
  id: 'k1', roundId: 'r1', conversationId: 'c1', checkIndex: 1, speakerAnswered: false, listenerAnswered: false,
  speakerRating: null, listenerRating: null, revealedAt: null, ...over,
}) as unknown as ListeningCheck;

const game = (over: Partial<ListeningGameState> = {}): ListeningGameState => ({
  enabled: true, openRound: null, activeRound: null, rounds: [], checksByRound: new Map(), busyAction: null, selfOptedIn: true,
  askToListen: vi.fn().mockResolvedValue(true), accept: vi.fn().mockResolvedValue(true), decline: vi.fn().mockResolvedValue(true),
  setOptInChoice: vi.fn().mockResolvedValue(true), ...over,
}) as unknown as ListeningGameState;

beforeEach(() => { vi.clearAllMocks(); });
afterEach(cleanup);

describe('the one next step (D4)', () => {
  it('is nothing without the game, nobody to ask alone, asking with someone, and the round once there is one', () => {
    expect(roomStep(game({ enabled: false }), ME, [ME, 'u2']).kind).toBe('off');
    expect(roomStep(game(), ME, [ME]).kind).toBe('alone');
    expect(roomStep(game(), ME, [ME, 'u2']).kind).toBe('idle');
    expect(roomStep(game({ openRound: round() }), ME, [ME, 'u2']).kind).toBe('round');
    expect(roomStep(game({ openRound: round() }), 'u3', [ME, 'u2', 'u3']).kind).toBe('others');
  });

  it('never says a number before both have answered, not even your own (D7)', () => {
    const r = round({ speakerSlider: 7 });
    const answered = game({ openRound: r, checksByRound: new Map([['r1', [check({ speakerAnswered: true, speakerRating: 7 })]]]) });
    expect(roundState(answered, r, ME)).toBe('answered');
    expect(roundState(answered, r, 'u2')).toBe('number-needed');
    for (const who of [ME, 'u2']) {
      expect(foldedRoundLine(answered, r, who, nameOf)).not.toMatch(/\d/);
      expect(roundWord(answered, r, who, nameOf)).not.toMatch(/\d/);
    }
  });

  it('says the lower of the two numbers once both are shown', () => {
    const r = round({ speakerSlider: 7, listenerSlider: 4 });
    const shown = game({ checksByRound: new Map([['r1', [check({ speakerAnswered: true, listenerAnswered: true, speakerRating: 7, listenerRating: 4, revealedAt: 'x' })]]]) });
    expect(roundState(shown, r, ME)).toBe(4);
    expect(foldedRoundLine(shown, r, ME, nameOf)).toContain('4/10');
  });

  it('lists only your own rounds that reached their numbers, newest first', () => {
    const seen = (id: string) => [id, [check({ roundId: id, speakerAnswered: true, listenerAnswered: true, speakerRating: 7, listenerRating: 4, revealedAt: 'x' })]] as [string, ListeningCheck[]];
    const rounds = [
      round({ id: 'old', status: 'ended', createdAt: '2026-01-01T00:00:00Z' }),
      round({ id: 'new', status: 'ended', createdAt: '2026-01-02T00:00:00Z' }),
      round({ id: 'no-numbers', status: 'ended' }),
      round({ id: 'theirs', status: 'ended', speakerId: 'u2', listenerId: 'u3', starterId: 'u2', partnerId: 'u3' }),
    ];
    const g = game({ rounds, checksByRound: new Map([seen('old'), seen('new'), seen('theirs')]) });
    expect(finishedRounds(g, ME).map((r) => r.id)).toEqual(['new', 'old']);
  });
});

describe('asking and accepting (D5, D6)', () => {
  const setup = (first: ListeningGameState, here = [ME, 'u2']) => {
    const onActed = vi.fn();
    const view = renderHook(({ listening, participantIds }) => {
      const [principleOpen, setPrincipleOpen] = useState(false);
      return { principleOpen, setPrincipleOpen, ...useRoomAsk({ listening, userId: ME, participantIds, authorNames: NAMES, principleOpen, setPrincipleOpen, onActed }) };
    }, { initialProps: { listening: first, participantIds: here } });
    return { ...view, onActed };
  };

  it('one tap asks the only other person', () => {
    const g = game();
    const { result, onActed } = setup(g);
    act(() => result.current.requestToListen());
    expect(g.askToListen).toHaveBeenCalledWith('u2', {});
    expect(onActed).toHaveBeenCalled();
    expect(result.current.principleOpen).toBe(false);
  });

  it('with more people it asks who first, and that question goes when someone else\'s round begins', () => {
    const g = game();
    const { result, rerender } = setup(g, [ME, 'u2', 'u3']);
    act(() => result.current.requestToListen());
    expect(g.askToListen).not.toHaveBeenCalled();
    expect(result.current.whoTopic).toEqual({});
    rerender({ listening: game({ openRound: round({ speakerId: 'u2', listenerId: 'u3' }) }), participantIds: [ME, 'u2', 'u3'] });
    expect(result.current.whoTopic).toBeNull();
  });

  it('without your own yes the principle opens, and the yes there sends the request', async () => {
    const g = game({ selfOptedIn: false });
    const { result } = setup(g);
    act(() => result.current.requestToListen());
    expect(result.current.principleOpen).toBe(true);
    expect(g.askToListen).not.toHaveBeenCalled();
    await act(async () => { await result.current.choosePrinciple(true); });
    expect(g.askToListen).toHaveBeenCalledWith('u2', {});
  });

  it('going back from the principle sends nothing, also when the yes is given later from the mark', async () => {
    const g = game({ selfOptedIn: false });
    const { result } = setup(g);
    act(() => result.current.requestToListen());
    act(() => result.current.setPrincipleOpen(false));
    act(() => result.current.reviewPrinciple());
    await act(async () => { await result.current.choosePrinciple(true); });
    expect(g.askToListen).not.toHaveBeenCalled();
  });

  it('says so when the person left while you were reading the principle', async () => {
    const g = game({ selfOptedIn: false });
    const { result, rerender } = setup(g);
    act(() => result.current.requestToListen());
    rerender({ listening: g, participantIds: [ME] });
    await act(async () => { await result.current.choosePrinciple(true); });
    expect(g.askToListen).not.toHaveBeenCalled();
    expect(h.toast).toHaveBeenCalledWith(LISTENING_GAME_UI.notInCall(NAMES.u2));
  });

  it('accepting without a yes opens the principle, and a request cancelled meanwhile is not accepted', async () => {
    const incoming = round({ status: 'pending', starterId: 'u2', speakerId: 'u2', partnerId: ME, listenerId: ME });
    const g = game({ selfOptedIn: false, openRound: incoming });
    const { result, rerender } = setup(g);
    act(() => result.current.acceptRequest());
    expect(result.current.principleOpen).toBe(true);
    expect(g.accept).not.toHaveBeenCalled();
    const gone = game({ selfOptedIn: false });
    rerender({ listening: gone, participantIds: [ME, 'u2'] });
    await act(async () => { await result.current.choosePrinciple(true); });
    expect(gone.accept).not.toHaveBeenCalled();
    expect(h.toast).toHaveBeenCalledWith(LISTENING_GAME_UI.requestGone);
  });

  it('a no on the principle declines the waiting request before it is saved', async () => {
    const incoming = round({ status: 'pending', starterId: 'u2', speakerId: 'u2', partnerId: ME, listenerId: ME });
    const g = game({ selfOptedIn: false, openRound: incoming });
    const { result } = setup(g);
    act(() => result.current.acceptRequest());
    await act(async () => { await result.current.choosePrinciple(false); });
    expect(g.decline).toHaveBeenCalledWith('r1', LISTENING_GAME_UI.notNowReason);
    expect(g.setOptInChoice).toHaveBeenCalledWith(false);
    expect(vi.mocked(g.decline).mock.invocationCallOrder[0]).toBeLessThan(vi.mocked(g.setOptInChoice).mock.invocationCallOrder[0]);
  });
});

describe('an answer to a request that was cancelled a moment before', () => {
  const actions = (loadState: () => Promise<void>) => renderHook(() => useListeningActions({
    conversationId: 'c1', userId: ME, isHost: false, rounds: [], openRound: null, activeRound: null, checksByRound: new Map(),
    draft: { clearDraft: vi.fn() }, setRounds: vi.fn(), setChecksByRound: vi.fn(), setDeclineFormOpen: vi.fn(),
    prevRoundStatus: { current: new Map() }, pendingSliderRef: { current: null }, lastFlushedSliderRef: { current: null },
    sliderWriteSeqRef: { current: 0 }, onOpenThreadRef: { current: undefined }, triggerRingFeedback: vi.fn(), loadState,
  } as unknown as Parameters<typeof useListeningActions>[0]));

  it.each(['accept', 'decline'] as const)('%s: it is said in plain words, and what is true now is read again', async (what) => {
    h[what].mockRejectedValue(new Error('listening_game: round is not pending'));
    const loadState = vi.fn().mockResolvedValue(undefined);
    const { result } = actions(loadState);
    await act(async () => { await (what === 'accept' ? result.current.accept('r1') : result.current.decline('r1', 'Not now')); });
    expect(h.toast).toHaveBeenCalledWith(LISTENING_GAME_UI.requestGone);
    expect(h.toast.error).not.toHaveBeenCalled();
    expect(loadState).toHaveBeenCalledTimes(1);
  });

  it('any other refusal keeps the server\'s own words', async () => {
    h.accept.mockRejectedValue(new Error('listening_game: starter has left the call'));
    const { result } = actions(vi.fn());
    await act(async () => { await result.current.accept('r1'); });
    expect(h.toast.error).toHaveBeenCalledWith('starter has left the call');
  });
});

describe('what the call screen shows on top of the call', () => {
  const chat = (unreadCount: number, systemKind: string | null) => ({
    conversationId: 'c1', kind: 'dm', unreadCount,
    lastMessage: { id: `m${unreadCount}`, authorId: 'u2', authorName: 'Tessa Example', body: 'hello', kind: 'text', isDeleted: false, createdAt: '2026-01-01T00:00:00Z', systemKind },
  }) as unknown as ChatSummary;
  const tree = (c: ChatSummary) => (
    <ChatContext.Provider value={{ userId: ME } as unknown as ChatContextValue}><CallChatNotice chat={c} chatOpen={false} onOpen={vi.fn()} /></ChatContext.Provider>
  );

  it('a message from someone shows for a moment; a round\'s own line does not cover the round it announces', () => {
    const { rerender } = render(tree(chat(0, null)));
    rerender(tree(chat(1, null)));
    expect(screen.getByTestId('call-chat-notice')).toBeTruthy();
    cleanup();
    const second = render(tree(chat(0, null)));
    second.rerender(tree(chat(1, 'listening_round')));
    expect(screen.queryByTestId('call-chat-notice')).toBeNull();
  });

  it('Request to listen and Transcribe take the focus on a press, for what opens next to give it back (Safari)', async () => {
    const onAsk = vi.fn();
    const start = vi.fn();
    render(<RoomAskPair onAsk={onAsk} busy={false} quiet={false} transcribe={{ on: false, starting: false, start, stop: vi.fn() } as never} />);
    for (const id of ['call-request-to-listen', 'call-transcribe']) {
      fireEvent.click(screen.getByTestId(id));
      await waitFor(() => expect(document.activeElement).toBe(screen.getByTestId(id)));
    }
    expect(onAsk).toHaveBeenCalledTimes(1);
    expect(start).toHaveBeenCalledTimes(1);
  });

  it('one filled button: the ask gives way to an open panel\'s own (D19)', () => {
    const { rerender } = render(<RoomAskPair onAsk={vi.fn()} busy={false} quiet={false} transcribe={null} />);
    expect(screen.getByTestId('call-request-to-listen').className).toContain('bg-blue-600');
    rerender(<RoomAskPair onAsk={vi.fn()} busy={false} quiet transcribe={null} />);
    expect(screen.getByTestId('call-request-to-listen').className).not.toContain('bg-blue-600');
  });
});
