/**
 * P1857 round 6: asking. D79 (opting in only opts in), D80 (the words "Send listening request"), D82 (one tap opens the same
 * choice at every size; what a press that names a topic does; a kept choice; a failed send).
 */
import { act, cleanup, fireEvent, render, renderHook, screen } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ListeningGameState } from '@/app/hooks/use-listening-game';
import type { CallTile } from '@/lib/calls/use-call';

const h = vi.hoisted(() => ({ toast: vi.fn() }));
vi.mock('sonner', () => ({ toast: Object.assign(h.toast, { error: vi.fn() }) }));
vi.mock('@/app/pages/chat/call/round-topics', async (importActual) => ({
  ...(await importActual<typeof import('@/app/pages/chat/call/round-topics')>()),
  useRoundTopics: () => ({ topics: [], loading: false, failed: false, retry: vi.fn() }),
}));
vi.mock('@/app/pages/chat/call/use-canvas-draft-topics', () => ({
  useCanvasDraftTopics: (_c: string, game: { selectDraftTopic: (t: unknown) => void }) => ({ selected: null, pick: game.selectDraftTopic, picker: undefined, needsPosition: false, notePositionSet: vi.fn() }),
}));
vi.mock('@/app/pages/chat/call/ListeningRoundPointCard', () => ({ ListeningRoundPointCard: ({ pointId }: { pointId: string }) => <div data-testid="point-card">{pointId}</div> }));

import { useRoomAsk } from '@/app/components/calls/use-room-ask';
import { ListeningDraftPanel } from '@/app/pages/chat/call/ListeningDraftPanel';
import { LISTENING_GAME_UI } from '@/app/pages/chat/call/call-listening-copy';

afterEach(cleanup);
beforeEach(() => { vi.clearAllMocks(); });

const ME = 'user-id-1';
const THEM = 'user-id-2';
const THIRD = 'user-id-3';
const NAMES = { [ME]: 'Ada', [THEM]: 'Grace', [THIRD]: 'Noor' };

const tiles = (ids: string[]) => ids.map((identity) => ({ identity, name: NAMES[identity as keyof typeof NAMES], isLocal: identity === ME })) as unknown as CallTile[];

const game = (over: object = {}) => ({
  enabled: true, rosterLoaded: true, selfOptedIn: true, optedInIds: new Set([ME, THEM]), openRound: null, activeRound: null, rounds: [], busyAction: null,
  drafting: false, draftPartnerId: null, draftPointId: null, draftStoryId: null, draftCanvasId: null,
  openDraft: vi.fn(), cancelDraft: vi.fn(), selectDraftPartner: vi.fn(), selectDraftTopic: vi.fn(),
  askToListen: vi.fn().mockResolvedValue(true), accept: vi.fn().mockResolvedValue(true), decline: vi.fn().mockResolvedValue(true), setOptInChoice: vi.fn().mockResolvedValue(true), ...over,
}) as unknown as ListeningGameState;

function ask(g: ListeningGameState, here: string[]) {
  const onActed = vi.fn();
  const onDone = vi.fn();
  const view = renderHook(({ listening }) => {
    const [principleOpen, setPrincipleOpen] = useState(false);
    return { principleOpen, ...useRoomAsk({ listening, userId: ME, participantIds: here, authorNames: NAMES, principleOpen, setPrincipleOpen, onActed, onDone }) };
  }, { initialProps: { listening: g } });
  return { ...view, onActed, onDone };
}

describe('D79: opting in only opts in', () => {
  it.each([['one other person', [ME, THEM]], ['a group', [ME, THEM, THIRD]]] as const)('%s: after "Review principle" and the yes nothing opens and nothing is sent', async (_n, here) => {
    const g = game({ selfOptedIn: false });
    const { result, onActed, onDone } = ask(g, [...here]);
    act(() => result.current.requestToListen());
    expect(result.current.principleOpen).toBe(true);
    await act(async () => { await result.current.choosePrinciple(true); });
    expect(g.setOptInChoice).toHaveBeenCalledWith(true);
    expect(g.openDraft).not.toHaveBeenCalled();
    expect(g.askToListen).not.toHaveBeenCalled();
    expect(onActed).not.toHaveBeenCalled();
    expect(onDone).not.toHaveBeenCalled();
  });

  it('Send with no yes opens the principle ("Opt in and ask") and goes on by itself after the yes', async () => {
    const g = game({ selfOptedIn: false });
    const { result, onDone } = ask(g, [ME, THEM, THIRD]);
    act(() => result.current.askPerson(THEM, { pointId: 'point-id-1' }));
    expect(result.current.principleOpen).toBe(true);
    expect(result.current.openedForAsk).toBe(true);
    expect(g.askToListen).not.toHaveBeenCalled();
    await act(async () => { await result.current.choosePrinciple(true); });
    expect(g.askToListen).toHaveBeenCalledWith(THEM, { pointId: 'point-id-1' });
    expect(onDone).toHaveBeenCalledTimes(1);
  });

  it('a named press with no yes goes on by itself too, and a no sends nothing', async () => {
    const yes = game({ selfOptedIn: false });
    const one = ask(yes, [ME, THEM]);
    act(() => one.result.current.requestToListen({ storyId: 'story-id-1' }));
    await act(async () => { await one.result.current.choosePrinciple(true); });
    expect(yes.askToListen).toHaveBeenCalledWith(THEM, { storyId: 'story-id-1' });
    const no = game({ selfOptedIn: false });
    const other = ask(no, [ME, THEM]);
    act(() => other.result.current.requestToListen({ storyId: 'story-id-1' }));
    await act(async () => { await other.result.current.choosePrinciple(false); });
    expect(no.askToListen).not.toHaveBeenCalled();
  });

  it('Accept with no yes goes on after the yes (the request is accepted)', async () => {
    const incoming = { id: 'r1', status: 'pending', starterId: THEM, speakerId: THEM, partnerId: ME, listenerId: ME };
    const g = game({ selfOptedIn: false, openRound: incoming });
    const { result, onActed, onDone } = ask(g, [ME, THEM]);
    act(() => result.current.acceptRequest());
    expect(onActed).toHaveBeenCalled();
    expect(onDone).toHaveBeenCalled();
    expect(result.current.principleOpen).toBe(true);
    await act(async () => { await result.current.choosePrinciple(true); });
    expect(g.accept).toHaveBeenCalledWith('r1');
  });
});

describe('D80: the words', () => {
  it('the button reads "Send listening request"', () => {
    expect(LISTENING_GAME_UI.sendRequest).toBe('Send listening request');
    render(<ListeningDraftPanel conversationId="c1" userId={ME} game={game({ drafting: true, draftPartnerId: THEM })} tiles={tiles([ME, THEM])} authorNames={NAMES} onAsk={vi.fn()} />);
    expect(screen.getByTestId('listening-draft-ask')).toHaveTextContent('Send listening request');
    expect(screen.queryByText('Send request')).toBeNull();
  });

  // D110 replaced the yielding: Send is the filled button with no yield class; its look is decided when it appears
  // (p1857-round9-one-filled.test.tsx).
  it('D110: Send is the filled button and carries no yield class', () => {
    render(<ListeningDraftPanel conversationId="c1" userId={ME} game={game({ drafting: true, draftPartnerId: THEM })} tiles={tiles([ME, THEM])} authorNames={NAMES} onAsk={vi.fn()} />);
    const send = screen.getByTestId('listening-draft-ask');
    expect(send.classList.contains('bg-blue-600')).toBe(true);
    expect(send.className).not.toContain('yields');
  });
});

describe('D82: one tap opens the choice at every size', () => {
  it.each([['phone, one-to-one', [ME, THEM], { partnerId: THEM }], ['phone, a group', [ME, THEM, THIRD], { partnerId: null }]] as const)('%s: the choice opens and nothing is sent', (_n, here, expected) => {
    const g = game();
    const { result, onActed, onDone } = ask(g, [...here]);
    act(() => result.current.requestToListen());
    expect(g.openDraft).toHaveBeenCalledWith(expected);
    expect(g.askToListen).not.toHaveBeenCalled();
    expect(onActed).toHaveBeenCalled();
    expect(onDone).not.toHaveBeenCalled();
  });

  it('with nothing picked Send works and asks about nothing; in a group Send waits for a person', () => {
    const onAsk = vi.fn();
    const one = render(<ListeningDraftPanel conversationId="c1" userId={ME} game={game({ drafting: true, draftPartnerId: THEM })} tiles={tiles([ME, THEM])} authorNames={NAMES} onAsk={onAsk} />);
    fireEvent.click(screen.getByTestId('listening-draft-ask'));
    expect(onAsk).toHaveBeenCalledWith(THEM, { pointId: null, storyId: null, canvasId: null });
    one.unmount();
    render(<ListeningDraftPanel conversationId="c1" userId={ME} game={game({ drafting: true, draftPartnerId: null })} tiles={tiles([ME, THEM, THIRD])} authorNames={NAMES} onAsk={onAsk} />);
    expect(screen.queryByTestId('listening-draft-ask')).toBeNull();
  });

  // P1857 round 7, D94 (it replaced D82's "× keeps the choice"): × forgets it, so the next tap opens the choice empty.
  it('× closes the panel and forgets the choice; the next tap opens it again, empty, without naming anyone anew', () => {
    const onClosePanel = vi.fn();
    const kept = game({ drafting: true, draftPartnerId: THIRD, draftPointId: 'point-id-1' });
    render(<ListeningDraftPanel conversationId="c1" userId={ME} game={kept} tiles={tiles([ME, THEM, THIRD])} authorNames={NAMES} onAsk={vi.fn()} onClosePanel={onClosePanel} />);
    fireEvent.click(screen.getByTestId('listening-panel-close'));
    expect(onClosePanel).toHaveBeenCalledTimes(1);
    expect(kept.cancelDraft).toHaveBeenCalledTimes(1);
    const { result } = ask(kept, [ME, THEM, THIRD]);
    act(() => result.current.requestToListen());
    expect(kept.openDraft).toHaveBeenCalledWith({});
  });

  it('a failed send leaves the choice as it was and does not say done; a sent one does', async () => {
    const failed = game({ askToListen: vi.fn().mockResolvedValue(false) });
    const a = ask(failed, [ME, THEM]);
    await act(async () => { a.result.current.askPerson(THEM, {}); });
    expect(failed.askToListen).toHaveBeenCalled();
    expect(a.onDone).not.toHaveBeenCalled();
    expect(failed.cancelDraft).not.toHaveBeenCalled();
    const sent = game();
    const b = ask(sent, [ME, THEM]);
    await act(async () => { b.result.current.askPerson(THEM, {}); });
    expect(b.onDone).toHaveBeenCalledTimes(1);
  });

  it('a person who left while the choice was open: nothing is sent and the words say so, and done is not said', async () => {
    const g = game();
    const here = [ME, THEM, THIRD];
    const a = ask(g, here);
    here.pop();
    a.rerender({ listening: g });
    await act(async () => { a.result.current.askPerson(THIRD, {}); });
    expect(g.askToListen).not.toHaveBeenCalled();
    expect(h.toast).toHaveBeenCalledWith(LISTENING_GAME_UI.notInCall('Noor'));
    expect(a.onDone).not.toHaveBeenCalled();
  });

  it('a group\'s named press opens the choice with the point (or story) picked and nobody asked', () => {
    const g = game();
    const { result } = ask(g, [ME, THEM, THIRD]);
    act(() => result.current.requestToListen({ pointId: 'point-id-1' }));
    expect(g.openDraft).toHaveBeenLastCalledWith({ partnerId: null, pointId: 'point-id-1' });
    act(() => result.current.requestToListen({ storyId: 'story-id-1' }));
    expect(g.openDraft).toHaveBeenLastCalledWith({ partnerId: null, storyId: 'story-id-1' });
    expect(g.askToListen).not.toHaveBeenCalled();
  });

  it('that choice shows the point before a person is picked, with no Send', () => {
    render(<ListeningDraftPanel conversationId="c1" userId={ME} game={game({ drafting: true, draftPartnerId: null, draftPointId: 'point-id-1' })} tiles={tiles([ME, THEM, THIRD])} authorNames={NAMES} onAsk={vi.fn()} />);
    expect(screen.getByTestId('listening-topic-selected-line')).toBeInTheDocument();
    expect(screen.getByTestId('listening-partner-chip-user-id-2')).toBeInTheDocument();
    expect(screen.queryByTestId('listening-draft-ask')).toBeNull();
  });

  it('the picked person leaves and one other stays: the name is asked, nobody takes the picked one\'s place, and there is no Send', () => {
    const onAsk = vi.fn();
    const g = game({ drafting: true, draftPartnerId: THEM, draftPointId: 'point-id-1' });
    const at = (ids: string[], listening: ListeningGameState) => <ListeningDraftPanel conversationId="c1" userId={ME} game={listening} tiles={tiles(ids)} authorNames={NAMES} onAsk={onAsk} />;
    const view = render(at([ME, THEM, THIRD], g));
    expect(screen.getByTestId('listening-draft-ask')).toBeInTheDocument();
    view.rerender(at([ME, THIRD], g));
    expect(screen.queryByTestId('listening-draft-ask')).toBeNull();
    expect(g.selectDraftPartner).not.toHaveBeenCalled();
    expect(screen.getByTestId('listening-topic-selected-line')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('listening-partner-chip-user-id-3'));
    expect(g.selectDraftPartner).toHaveBeenCalledWith(THIRD);
    view.rerender(at([ME, THIRD], game({ drafting: true, draftPartnerId: THIRD, draftPointId: 'point-id-1' })));
    expect(screen.queryByTestId('listening-draft-partners')).toBeNull();
    fireEvent.click(screen.getByTestId('listening-draft-ask'));
    expect(onAsk).toHaveBeenCalledWith(THIRD, { pointId: 'point-id-1', storyId: null, canvasId: null });
  });

  it('the picked person who has not opted in shows the line that they see the principle; one who has, does not', () => {
    const view = render(<ListeningDraftPanel conversationId="c1" userId={ME} game={game({ drafting: true, draftPartnerId: THIRD })} tiles={tiles([ME, THEM, THIRD])} authorNames={NAMES} onAsk={vi.fn()} />);
    expect(screen.getByTestId('listening-partner-sees-principle')).toHaveTextContent(LISTENING_GAME_UI.seesPrincipleOnAccept);
    view.rerender(<ListeningDraftPanel conversationId="c1" userId={ME} game={game({ drafting: true, draftPartnerId: THEM })} tiles={tiles([ME, THEM, THIRD])} authorNames={NAMES} onAsk={vi.fn()} />);
    expect(screen.queryByTestId('listening-partner-sees-principle')).toBeNull();
  });
});
