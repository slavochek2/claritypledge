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

const h = vi.hoisted(() => ({ toast: Object.assign(vi.fn(), { error: vi.fn(), success: vi.fn() }), accept: vi.fn(), decline: vi.fn(), start: vi.fn(),
  capture: { phase: 'idle', roomId: null as string | null, conversationId: null as string | null } }));
vi.mock('@/app/contexts/room-capture-context', async (orig) => ({ ...(await orig<typeof import('@/app/contexts/room-capture-context')>()), useRoomCapture: () => h.capture }));
vi.mock('@/app/pages/chat/use-clarify-availability', () => ({ useClarifyDraftAvailability: (on: boolean) => on }));
vi.mock('@/app/pages/chat/use-clarify-recording', () => ({ useClarifyRecording: () => ({ press: vi.fn(), pending: false }) }));
vi.mock('sonner', () => ({ toast: h.toast }));
vi.mock('@/app/data/call-listening-game', async (orig) => ({
  ...(await orig<typeof import('@/app/data/call-listening-game')>()),
  acceptListeningRound: h.accept,
  declineListeningRound: h.decline,
  startListeningRound: h.start,
}));

import { ClarifyOrElse } from '@/app/components/calls/CallClarifyControl';
import { RoomAskPair } from '@/app/components/calls/room/RoomAskPair';
import { CallNoticeList } from '@/app/components/calls/room/CallNoticeList';
import { clearCallNotices } from '@/app/components/calls/room/call-notices';
import { useMessageNotice } from '@/app/components/calls/room/use-call-notice-sources';
import { QUIET_ATTR, makeFillKeeper } from '@/app/components/calls/room/one-filled';
import { finishedRounds, foldedRoundLine, roomStep, roundState, roundStateWord } from '@/app/components/calls/room/room-step';
import { useRoomAsk } from '@/app/components/calls/use-room-ask';
import { useMissingCheck } from '@/app/hooks/use-missing-check';
import { useListeningActions } from '@/app/hooks/use-listening-actions';
import { LISTENING_GAME_UI } from '@/app/pages/chat/call/call-listening-copy';
import { ChatContext, type ChatContextValue } from '@/app/pages/chat/chat-state';

const ME = 'u1';
const NAMES: Record<string, string> = { u1: 'Elif Example', u2: 'Tessa Example', u3: 'Oskar Example' };
const nameOf = (id: string) => NAMES[id] ?? '';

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
  setOptInChoice: vi.fn().mockResolvedValue(true), openDraft: vi.fn(), drafting: false, ...over,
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
      expect(roundStateWord(answered, r, who)).not.toMatch(/\d/);
    }
    // D73: where the words remain they read "your rating is needed", never "Rate your understanding".
    expect(roundStateWord(answered, r, 'u2')).toBe('your rating is needed');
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

  // D82: the "Who should listen?" question is gone; the choice asks who first, so there is no separate question to go.
  it('D82: more than one other person: one tap opens the choice with nobody picked and asks nobody', () => {
    const g = game();
    const { result, onActed } = setup(g, [ME, 'u2', 'u3']);
    act(() => result.current.requestToListen());
    expect(g.askToListen).not.toHaveBeenCalled();
    expect(g.openDraft).toHaveBeenCalledWith({ partnerId: null });
    expect(onActed).toHaveBeenCalled();
  });

  it('D82: one tap opens the choice for the only other person, and sends nothing until Send', () => {
    const g = game();
    const { result, onActed } = setup(g);
    act(() => result.current.requestToListen());
    expect(g.openDraft).toHaveBeenCalledWith({ partnerId: 'u2' });
    expect(g.askToListen).not.toHaveBeenCalled();
    expect(onActed).toHaveBeenCalled();
    expect(result.current.principleOpen).toBe(false);
  });

  it('D82: a press that names a point asks the only other person at once, and in a group opens the choice with it picked', () => {
    const g = game();
    const one = setup(g);
    act(() => one.result.current.requestToListen({ pointId: 'p1' }));
    expect(g.askToListen).toHaveBeenCalledWith('u2', { pointId: 'p1' });
    const g2 = game();
    const group = setup(g2, [ME, 'u2', 'u3']);
    act(() => group.result.current.requestToListen({ storyId: 's1' }));
    expect(g2.askToListen).not.toHaveBeenCalled();
    expect(g2.openDraft).toHaveBeenCalledWith({ partnerId: null, storyId: 's1' });
  });

  // Round 3, D46 (review round 2, Gemini): a kept point-or-story choice opens again on Request to listen, but a press that
  // names its own topic (a point's or a story's Start) asks about that topic.
  it('a kept choice opens again on Request to listen; a point\'s own Start still asks about that point', () => {
    const g = game({ drafting: true } as Partial<ListeningGameState>);
    const { result } = setup(g);
    act(() => result.current.requestToListen());
    expect(g.openDraft).toHaveBeenCalledTimes(1);
    expect(g.askToListen).not.toHaveBeenCalled();
    act(() => result.current.requestToListen({ pointId: 'p1' }));
    expect(g.openDraft).toHaveBeenCalledTimes(1);
    expect(g.askToListen).toHaveBeenCalledWith('u2', { pointId: 'p1' });
  });

  it('D79: without your own yes "Review principle" opens the principle, and the yes there sends and opens nothing', async () => {
    const g = game({ selfOptedIn: false });
    const { result } = setup(g);
    act(() => result.current.requestToListen());
    expect(result.current.principleOpen).toBe(true);
    expect(g.askToListen).not.toHaveBeenCalled();
    await act(async () => { await result.current.choosePrinciple(true); });
    expect(g.askToListen).not.toHaveBeenCalled();
    expect(g.openDraft).not.toHaveBeenCalled();
  });

  it('D79 control: a named press without a yes still goes on by itself after the yes', async () => {
    const g = game({ selfOptedIn: false });
    const { result } = setup(g);
    act(() => result.current.requestToListen({ pointId: 'p1' }));
    expect(result.current.principleOpen).toBe(true);
    await act(async () => { await result.current.choosePrinciple(true); });
    expect(g.askToListen).toHaveBeenCalledWith('u2', { pointId: 'p1' });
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

  // Round 2, D23 (review round 1, GLM): the screen opened by Accept promises "Opt in and listen" only while that request is
  // still waiting; once the asker cancels it reads as any principle screen.
  it('opened by Accept, the request-specific wording goes when the asker cancels, and the screen stays open', () => {
    const asked = round({ status: 'pending', starterId: 'u2', partnerId: ME, speakerId: 'u2', listenerId: ME });
    const g = game({ selfOptedIn: false, openRound: asked });
    const { result, rerender } = setup(g);
    act(() => result.current.acceptRequest());
    expect(result.current.principleOpen).toBe(true);
    expect(result.current.openedForAccept).toBe(true);
    rerender({ listening: game({ selfOptedIn: false, openRound: null }), participantIds: [ME, 'u2'] });
    expect(result.current.openedForAccept).toBe(false);
    expect(result.current.principleOpen).toBe(true);
  });

  it('leaving the call screen while the yes is being saved sends nothing afterwards', async () => {
    let saved: (v: boolean) => void = () => {};
    const g = game({ selfOptedIn: false, setOptInChoice: vi.fn(() => new Promise<boolean>((r) => { saved = r; })) });
    const ask = renderHook(() => useRoomAsk({ listening: g, userId: ME, participantIds: [ME, 'u2'], authorNames: NAMES, principleOpen: true, setPrincipleOpen: vi.fn() }));
    act(() => ask.result.current.requestToListen({ pointId: 'p1' }));
    const choice = ask.result.current.choosePrinciple(true);
    ask.unmount();
    await act(async () => { saved(true); await choice; });
    expect(g.askToListen).not.toHaveBeenCalled();
  });

  it('says so when the person left while you were reading the principle (a named press, D79)', async () => {
    const g = game({ selfOptedIn: false });
    const { result, rerender } = setup(g);
    act(() => result.current.requestToListen({ pointId: 'p1' }));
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
    expect(vi.mocked(g.decline).mock.invocationCallOrder[0]).toBeLessThan(vi.mocked(g.setOptInChoice).mock.invocationCallOrder[0]!);
  });
});

describe('an answer to a request that was cancelled a moment before', () => {
  const actions = (loadState: () => Promise<void>) => renderHook(() => useListeningActions({
    conversationId: 'c1', userId: ME, isHost: false, rounds: [], openRound: null, activeRound: null, checksByRound: new Map(),
    draft: { clearDraft: vi.fn() }, setRounds: vi.fn(), setChecksByRound: vi.fn(), setDeclineFormOpen: vi.fn(),
    roundsRef: { current: [] }, prevRoundStatus: { current: new Map() }, pendingSliderRef: { current: null }, lastFlushedSliderRef: { current: null },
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

describe('the server\'s reply arrives after the news that the round is already over', () => {
  const late = (known?: string, read?: string) => {
    const open = vi.fn();
    const set = vi.fn();
    const prev = { current: new Map(known ? [['r1', known]] : []) };
    const { result } = renderHook(() => useListeningActions({
      conversationId: 'c1', userId: ME, isHost: false, rounds: [], openRound: null, activeRound: null, checksByRound: new Map(),
      draft: { clearDraft: vi.fn() }, setRounds: set, setChecksByRound: vi.fn(), setDeclineFormOpen: vi.fn(),
      roundsRef: { current: read ? [round({ status: read as ListeningRound['status'] })] : [] },
      prevRoundStatus: prev, pendingSliderRef: { current: null }, lastFlushedSliderRef: { current: null },
      sliderWriteSeqRef: { current: 0 }, onOpenThreadRef: { current: open }, triggerRingFeedback: vi.fn(), loadState: vi.fn(),
    } as unknown as Parameters<typeof useListeningActions>[0]));
    return { result, open, prev };
  };
  beforeEach(() => {
    h.accept.mockResolvedValue({ round: round(), check: check() });
    h.start.mockResolvedValue({ round: round({ status: 'pending' }), check: check() });
  });
  const acts = { accept: (a: ReturnType<typeof useListeningActions>) => a.accept('r1'), ask: (a: ReturnType<typeof useListeningActions>) => a.askToListen('u2') };

  it.each([['accept', 'ended'], ['accept', 'cancelled'], ['ask', 'declined'], ['ask', 'cancelled']] as const)('%s, already %s: the round is not opened again', async (what, over) => {
    const { result, open, prev } = late(over);
    await act(async () => { await acts[what](result.current); });
    expect(open).not.toHaveBeenCalled();
    expect(prev.current.get('r1')).toBe(over);
  });

  it.each(['accept', 'ask'] as const)('%s: a re-read after a lost connection found it over, the last news still said waiting', async (what) => {
    const { result, open } = late('pending', 'cancelled');
    await act(async () => { await acts[what](result.current); });
    expect(open).not.toHaveBeenCalled();
  });

  it.each(['accept', 'ask'] as const)('%s, not over: the round opens', async (what) => {
    const { result, open } = late();
    await act(async () => { await acts[what](result.current); });
    // Round 2, D22: the round's status goes with it, so a desktop can leave a request above the tray.
    expect(open).toHaveBeenCalledWith('m1', what === 'accept' ? 'active' : 'pending');
  });
});

describe('the numbers of a running round have not arrived', () => {
  beforeEach(() => { vi.useFakeTimers(); vi.spyOn(Math, 'random').mockReturnValue(0.5); });
  afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });
  const wait = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });

  it('one read at a time: a slow one is waited for', async () => {
    let done = () => {};
    const read = vi.fn(() => new Promise<void>((r) => { done = r; }));
    renderHook(() => useMissingCheck('r1', read));
    await wait(60_000);
    expect(read).toHaveBeenCalledTimes(1);
    done();
    await wait(60_000);
    expect(read).toHaveBeenCalledTimes(2);
  });

  it('it waits longer each time and gives up, also when every read fails; another round starts afresh', async () => {
    const at: number[] = [];
    const start = Date.now();
    const read = vi.fn(() => { at.push(Date.now() - start); return Promise.reject(new Error('offline')); });
    const { rerender } = renderHook(({ id }: { id: string | null }) => useMissingCheck(id, read), { initialProps: { id: 'r1' as string | null } });
    await wait(60 * 60_000);
    const gaps = at.map((t, i) => t - (at[i - 1] ?? 0));
    expect(at[0]).toBeLessThanOrEqual(3_000);
    expect(gaps.every((g, i) => i === 0 || g >= gaps[i - 1]!)).toBe(true);
    expect(at).toHaveLength(8);
    rerender({ id: 'r2' });
    await wait(3_000);
    expect(at).toHaveLength(9);
    rerender({ id: null });
    await wait(60 * 60_000);
    expect(at).toHaveLength(9);
  });
});

describe('Clarify reads this call\'s transcript only', () => {
  const draw = (on: boolean) => render(<ClarifyOrElse on={on} fallback={<p>offer to start</p>}>{() => <p>clarify now</p>}</ClarifyOrElse>);
  beforeEach(() => { Object.assign(h.capture, { phase: 'capturing', roomId: 'room-of-another-chat', conversationId: 'c9' }); });

  it('a recording still running in another chat does not make it live here', () => {
    draw(false);
    expect(screen.getByText('offer to start')).toBeTruthy();
    expect(screen.queryByText('clarify now')).toBeNull();
  });

  it('this call being transcribed does', () => {
    draw(true);
    expect(screen.getByText('clarify now')).toBeTruthy();
  });

  it('what stands around it keeps its place when the transcription stops, so a number not sent yet stays', () => {
    const card = <input aria-label="number" />;
    const around = (on: boolean) => <ClarifyOrElse on={on} fallback={card}>{() => card}</ClarifyOrElse>;
    const view = render(around(true));
    const before = screen.getByLabelText('number');
    view.rerender(around(false));
    expect(screen.getByLabelText('number')).toBe(before);
  });
});

describe('what the call screen shows on top of the call', () => {
  const chat = (unreadCount: number, systemKind: string | null) => ({
    conversationId: 'c1', kind: 'dm', unreadCount,
    lastMessage: { id: `m${unreadCount}`, authorId: 'u2', authorName: 'Tessa Example', body: 'hello', kind: 'text', isDeleted: false, createdAt: '2026-01-01T00:00:00Z', systemKind },
  }) as unknown as ChatSummary;
  // D113: the message notice is one of the call's notices at the top.
  const MessageSaid = ({ c }: { c: ChatSummary }) => {
    useMessageNotice(c, false);
    return <CallNoticeList onOpenChat={vi.fn()} />;
  };
  const tree = (c: ChatSummary) => (
    <ChatContext.Provider value={{ userId: ME } as unknown as ChatContextValue}><MessageSaid c={c} /></ChatContext.Provider>
  );

  it('D113: a message from someone shows for a moment; a round\'s own line does not cover the round it announces', () => {
    clearCallNotices();
    const { rerender } = render(tree(chat(0, null)));
    rerender(tree(chat(1, null)));
    expect(screen.getByTestId('call-chat-notice')).toBeTruthy();
    cleanup();
    clearCallNotices();
    const second = render(tree(chat(0, null)));
    second.rerender(tree(chat(1, 'listening_round')));
    expect(screen.queryByTestId('call-chat-notice')).toBeNull();
  });

  // D114: the press on Clarify (the old Transcribe place) calls onClarify, which starts the live text.
  it('D114: Request to listen and Clarify take the focus on a press, for what opens next to give it back (Safari)', async () => {
    const onAsk = vi.fn();
    const start = vi.fn();
    const onClarify = vi.fn();
    render(<RoomAskPair slot={{ kind: 'ask', onAsk, optedIn: true, busy: false }} transcribe={{ on: false, starting: false, start, stop: vi.fn() } as never} onClarify={onClarify} />);
    for (const id of ['call-request-to-listen', 'call-transcribe']) {
      fireEvent.click(screen.getByTestId(id));
      await waitFor(() => expect(document.activeElement).toBe(screen.getByTestId(id)));
    }
    expect(onAsk).toHaveBeenCalledTimes(1);
    expect(onClarify).toHaveBeenCalledTimes(1);
    expect(start).not.toHaveBeenCalled();
  });

  // D110 replaced the runtime yielding: the ask's look is decided when it appears.
  it('D110: one filled button: the ask arrives blue-bordered beside an open panel\'s own (D19), and is filled alone', () => {
    const ask = () => <RoomAskPair slot={{ kind: 'ask', onAsk: vi.fn(), optedIn: true, busy: false }} transcribe={null} onClarify={vi.fn()} />;
    const alone = render(ask());
    const keeper = makeFillKeeper(document.body);
    keeper.settle();
    expect(screen.getByTestId('call-request-to-listen').className).toContain('bg-blue-600');
    expect(screen.getByTestId('call-request-to-listen')).not.toHaveAttribute(QUIET_ATTR);
    alone.unmount();
    keeper.settle();
    const own = document.createElement('button');
    own.className = 'bg-blue-600';
    own.textContent = 'Send';
    document.body.appendChild(own);
    keeper.settle();
    render(ask());
    keeper.settle();
    expect(screen.getByTestId('call-request-to-listen')).toHaveAttribute(QUIET_ATTR);
    own.remove();
  });
});
