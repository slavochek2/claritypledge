/**
 * P1857 round 4: the request on the right. D47, the ask of someone not opted in opens the principle; D55, on a desktop
 * the ask opens the panel's choice ("Nothing specific" first, one press sends) and your own request waits in the panel.
 */
import { act, cleanup, fireEvent, render, renderHook, screen, within } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ListeningGameState } from '@/app/hooks/use-listening-game';
import type { EligibleRoundTopic } from '@/app/data/call-listening-game';

const h = vi.hoisted(() => ({ toast: vi.fn(), topics: { value: { topics: [] as unknown[], loading: false } } }));
vi.mock('sonner', () => ({ toast: Object.assign(h.toast, { error: vi.fn() }) }));
vi.mock('@/app/pages/chat/call/round-topics', async (importActual) => ({
  ...(await importActual<typeof import('@/app/pages/chat/call/round-topics')>()),
  useRoundTopics: () => h.topics.value,
}));
vi.mock('@/app/pages/chat/call/use-canvas-draft-topics', () => ({
  useCanvasDraftTopics: (_c: string, game: { selectDraftTopic: (t: unknown) => void }) => ({ selected: null, pick: game.selectDraftTopic, picker: undefined, needsPosition: false, notePositionSet: vi.fn() }),
}));
vi.mock('@/app/pages/chat/call/ListeningRoundPointCard', () => ({ ListeningRoundPointCard: ({ pointId }: { pointId: string }) => <div data-testid="point-card">{pointId}</div> }));

import { useRoomAsk } from '@/app/components/calls/use-room-ask';
import { useDesktopRoundEnd } from '@/app/components/calls/use-round-panel';
import { RequestAnnounced } from '@/app/components/calls/room/RequestAnnounced';
import { trayHasAsk } from '@/app/components/calls/room/room-step';
import { ListeningDraftPanel } from '@/app/pages/chat/call/ListeningDraftPanel';
import { LISTENING_GAME_UI } from '@/app/pages/chat/call/call-listening-copy';

afterEach(cleanup);
beforeEach(() => { vi.clearAllMocks(); h.topics.value = { topics: [], loading: false }; });

const ME = 'user-id-1';
const THEM = 'user-id-2';
const THIRD = 'user-id-3';
const round = (over: object = {}) => ({ id: 'r1', status: 'pending', starterId: ME, speakerId: ME, partnerId: THEM, listenerId: THEM, threadRootId: 'root-1', endedBy: null, ...over });
const game = (over: object = {}) => ({
  enabled: true, rosterLoaded: true, selfOptedIn: true, optedInIds: new Set([ME]), openRound: null, activeRound: null, rounds: [], busyAction: null,
  drafting: false, draftPartnerId: THEM, draftPointId: null, draftStoryId: null, draftCanvasId: null,
  openDraft: vi.fn(), cancelDraft: vi.fn(), selectDraftPartner: vi.fn(), selectDraftTopic: vi.fn(),
  askToListen: vi.fn().mockResolvedValue(true), accept: vi.fn().mockResolvedValue(true), decline: vi.fn().mockResolvedValue(true), setOptInChoice: vi.fn().mockResolvedValue(true), ...over,
}) as unknown as ListeningGameState;

function ask(first: ListeningGameState, here: string[], isDesktop: boolean) {
  return renderHook(({ listening }) => {
    const [principleOpen, setPrincipleOpen] = useState(false);
    return { principleOpen, ...useRoomAsk({ listening, userId: ME, participantIds: here, authorNames: {}, principleOpen, setPrincipleOpen, isDesktop }) };
  }, { initialProps: { listening: first } });
}

describe('D55: what the ask does', () => {
  it('desktop, one other person: nothing is sent; the panel opens on the choice, for that person', () => {
    const g = game();
    const { result } = ask(g, [ME, THEM], true);
    act(() => result.current.requestToListen());
    expect(g.askToListen).not.toHaveBeenCalled();
    expect(g.openDraft).toHaveBeenCalledWith({ partnerId: THEM });
  });
  it('desktop, a group: the same choice with nobody picked, not the "Who should listen?" sheet', () => {
    const g = game();
    const { result } = ask(g, [ME, THEM, THIRD], true);
    act(() => result.current.requestToListen());
    expect(g.openDraft).toHaveBeenCalledTimes(1);
    expect(result.current.whoTopic).toBeNull();
  });
  it('control, a phone: one tap asks the only other person; with a group it asks who', () => {
    const g = game();
    const one = ask(g, [ME, THEM], false);
    act(() => one.result.current.requestToListen());
    expect(g.askToListen).toHaveBeenCalledWith(THEM, {});
    const many = ask(g, [ME, THEM, THIRD], false);
    act(() => many.result.current.requestToListen());
    expect(many.result.current.whoTopic).toEqual({});
    expect(g.openDraft).not.toHaveBeenCalled();
  });
  it("a point's own Start names its topic, so it is sent as it is on a desktop too", () => {
    const g = game();
    const { result } = ask(g, [ME, THEM], true);
    act(() => result.current.requestToListen({ pointId: 'point-id-1' }));
    expect(g.askToListen).toHaveBeenCalledWith(THEM, { pointId: 'point-id-1' });
    expect(g.openDraft).not.toHaveBeenCalled();
  });
  it('Send while somebody else\'s round began meanwhile: nothing is sent and the words say why', () => {
    const g = game({ openRound: round({ speakerId: THEM, starterId: THEM, partnerId: THIRD, listenerId: THIRD, status: 'active' }) });
    const { result } = ask(g, [ME, THEM, THIRD], true);
    act(() => result.current.askPerson(THEM, {}));
    expect(g.askToListen).not.toHaveBeenCalled();
    expect(h.toast).toHaveBeenCalledTimes(1);
  });
});

describe('D47: not opted in, the principle comes first', () => {
  it.each([['one other person', [ME, THEM]], ['a group', [ME, THEM, THIRD]]] as const)('desktop, %s: it opens at once; the yes leads to the choice and sends nothing', async (_n, here) => {
    const g = game({ selfOptedIn: false });
    const { result } = ask(g, [...here], true);
    act(() => result.current.requestToListen());
    expect(result.current.principleOpen).toBe(true);
    expect(result.current.openedForAsk).toBe(false); // the button there does not send, so it does not say "and ask"
    expect(g.openDraft).not.toHaveBeenCalled();
    await act(async () => { await result.current.choosePrinciple(true); });
    expect(g.openDraft).toHaveBeenCalledTimes(1);
    expect(g.askToListen).not.toHaveBeenCalled();
  });
  it('a phone, and the others left but one while it was open: the yes asks who, and sends nothing', async () => {
    const here = [ME, THEM, THIRD];
    const g = game({ selfOptedIn: false });
    const view = ask(g, here, false);
    act(() => view.result.current.requestToListen());
    here.pop();
    view.rerender({ listening: g });
    await act(async () => { await view.result.current.choosePrinciple(true); });
    expect(g.askToListen).not.toHaveBeenCalled();
    expect(view.result.current.whoTopic).toEqual({});
  });
  it('a no leads nowhere', async () => {
    const g = game({ selfOptedIn: false });
    const { result } = ask(g, [ME, THEM], true);
    act(() => result.current.requestToListen());
    await act(async () => { await result.current.choosePrinciple(false); });
    expect(g.openDraft).not.toHaveBeenCalled();
  });
  it('a round that began while the yes was saved: the choice does not open over it', async () => {
    const g = game({ selfOptedIn: false, setOptInChoice: vi.fn().mockResolvedValue(true) });
    const view = ask(g, [ME, THEM, THIRD], true);
    act(() => view.result.current.requestToListen());
    const busy = game({ ...g, openRound: round({ speakerId: THEM, partnerId: THIRD, listenerId: THIRD, status: 'active' }) });
    view.rerender({ listening: busy });
    await act(async () => { await view.result.current.choosePrinciple(true); });
    expect(busy.openDraft).not.toHaveBeenCalled();
  });
});

describe('D55: the panel\'s view', () => {
  const TOPICS: EligibleRoundTopic[] = [{ kind: 'point', id: 'point-id-1', label: 'Remote work is better' }, { kind: 'story', id: 'story-id-1', label: 'The missed train' }] as EligibleRoundTopic[];
  const tiles = (ids: string[]) => ids.map((identity) => ({ identity, name: `Test ${identity}` })) as never;
  const panel = (g: ListeningGameState, ids = [ME, THEM]) => {
    const onAsk = vi.fn();
    render(<ListeningDraftPanel conversationId="conv-1" userId={ME} game={g} tiles={tiles(ids)} authorNames={{}} onAsk={onAsk} onClosePanel={vi.fn()} />);
    return onAsk;
  };

  it('"Nothing specific" is first and chosen already: one press on Send asks about nothing', () => {
    h.topics.value = { topics: TOPICS, loading: false };
    const onAsk = panel(game());
    const none = screen.getByTestId('listening-topic-none');
    expect(none).toHaveTextContent('Nothing specific');
    expect(none).toHaveAttribute('aria-pressed', 'true');
    const choices = within(screen.getByTestId('listening-topic-choice')).getAllByRole('button');
    expect(choices[0]).toBe(none);
    expect(document.activeElement).not.toBe(screen.getByTestId('listening-topic-search')); // no keyboard jumps up on a phone
    const send = screen.getByTestId('listening-draft-ask');
    expect(send).toHaveTextContent(LISTENING_GAME_UI.sendRequest);
    fireEvent.click(send);
    expect(onAsk).toHaveBeenCalledWith(THEM, { pointId: null, storyId: null, canvasId: null });
  });
  it('while the list loads, "Nothing specific" and Send are there already', () => {
    h.topics.value = { topics: [], loading: true };
    panel(game());
    expect(screen.getByTestId('listening-topic-loading')).toBeInTheDocument();
    expect(screen.getByTestId('listening-topic-none')).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByTestId('listening-draft-ask')).toBeEnabled();
  });
  it('a group: what about and Send come once somebody is picked', () => {
    panel(game({ draftPartnerId: null }), [ME, THEM, THIRD]);
    expect(screen.getAllByTestId(/^listening-partner-chip-/)).toHaveLength(2);
    expect(screen.queryByTestId('listening-topic-choice')).toBeNull();
    expect(screen.queryByTestId('listening-draft-ask')).toBeNull();
  });
  it('Change, then closing the list, keeps what was picked; "Nothing specific" there takes it off', () => {
    h.topics.value = { topics: TOPICS, loading: false };
    const g = game({ draftPointId: 'point-id-1' });
    panel(g);
    expect(screen.getByTestId('point-card')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('listening-topic-change'));
    expect(screen.getByTestId('listening-topic-none')).toHaveAttribute('aria-pressed', 'false');
    fireEvent.click(screen.getByRole('button', { name: LISTENING_GAME_UI.closeSearch }));
    expect(g.selectDraftTopic).not.toHaveBeenCalled();
    expect(screen.getByTestId('point-card')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('listening-topic-change'));
    fireEvent.click(screen.getByTestId('listening-topic-none'));
    expect(g.selectDraftTopic).toHaveBeenCalledWith(null);
  });
});

describe('D55: your own request, and the row above the tray', () => {
  it('the row keeps its buttons for a request to you and for two others\' round, and steps aside for your own', () => {
    expect(trayHasAsk(game(), ME)).toBe(true);
    expect(trayHasAsk(game({ openRound: round({ speakerId: THEM, starterId: THEM, partnerId: ME, listenerId: ME }) }), ME)).toBe(true);
    expect(trayHasAsk(game({ openRound: round({ speakerId: THEM, starterId: THEM, partnerId: THIRD, listenerId: THIRD, status: 'active' }) }), ME)).toBe(true);
    expect(trayHasAsk(game({ openRound: round() }), ME)).toBe(false);
    expect(trayHasAsk(game({ openRound: round({ status: 'active' }) }), ME)).toBe(false);
  });

  const end = (ended: object, before: boolean | null) => {
    const panel = { beforeRound: { current: before }, setChatOpen: vi.fn(), setActiveThreadId: vi.fn() };
    const hook = renderHook(({ open, rounds }) => useDesktopRoundEnd(true, open, rounds as never, ME, panel), { initialProps: { open: 'root-1' as string | null, rounds: [round(ended ? {} : {})] as object[] } });
    hook.rerender({ open: null, rounds: [round(ended)] });
    return panel;
  };
  it('your Cancel puts the panel back: closed if it was closed, the chat if that was open', () => {
    for (const was of [false, true]) {
      const p = end({ status: 'cancelled', endedBy: ME }, was);
      expect(p.setActiveThreadId).toHaveBeenCalledWith(null);
      expect(p.setChatOpen).toHaveBeenCalledWith(was);
    }
  });
  it('their Not now, or a request that ran out, moves nothing on your screen', () => {
    for (const ended of [{ status: 'declined', endedBy: THEM }, { status: 'expired', endedBy: null }]) {
      const p = end(ended, false);
      expect(p.setActiveThreadId).not.toHaveBeenCalled();
      expect(p.setChatOpen).not.toHaveBeenCalled();
    }
  });
});

describe('a request to you is said to a screen reader', () => {
  const said = (openRound: object | null) => <RequestAnnounced game={{ listening: game({ openRound }), authorNames: { [THEM]: 'Ana Example' } }} userId={ME} />;
  it('in a region that stood there before, and only for the person asked', () => {
    const { rerender } = render(said(null));
    const region = screen.getByRole('status');
    expect(region).toBeEmptyDOMElement();
    rerender(said(round({ starterId: THEM, speakerId: THEM, partnerId: ME, listenerId: ME })));
    expect(screen.getByRole('status')).toBe(region);
    expect(region).toHaveTextContent('Ana asks you to listen');
    rerender(said(round()));
    expect(region).toBeEmptyDOMElement();
  });
});
