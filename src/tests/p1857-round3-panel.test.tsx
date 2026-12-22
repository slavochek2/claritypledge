/**
 * P1857 round 3: the round panel on a desktop. D42 (End round at the bottom, "Back" in the header), D43 (only your own
 * press closes the side panel when a round ends) and D46 (× in the point-or-story choice closes the panel, Back cancels).
 */
import { useEffect } from 'react';
import { cleanup, fireEvent, render, renderHook, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ListeningRound } from '@/app/data/call-listening-types';
import type { ListeningGameState } from '@/app/hooks/use-listening-game';

const h = vi.hoisted(() => ({ desktop: { value: true } }));
vi.mock('@/app/hooks/use-media-query', async (importActual) => ({
  ...(await importActual<typeof import('@/app/hooks/use-media-query')>()),
  useMediaQuery: (q: string) => (q.includes('max-height: 500px') ? false : h.desktop.value),
}));
vi.mock('@/app/pages/chat/call/round-topics', () => ({ useRoundTopics: () => ({ topics: [], loading: false, failed: false, retry: () => undefined }) }));
vi.mock('@/app/pages/chat/call/use-canvas-draft-topics', () => ({
  useCanvasDraftTopics: () => ({ selected: null, pick: vi.fn(), picker: undefined, notePositionSet: vi.fn(), needsPosition: false }),
}));

import { ListeningRoundPanel } from '@/app/pages/chat/call/ListeningRoundPanel';
import { ListeningDraftPanel } from '@/app/pages/chat/call/ListeningDraftPanel';
import { useDesktopRoundEnd } from '@/app/components/calls/use-round-panel';
import { panelViewOf, useEndedPairStays } from '@/app/components/calls/use-call-listening-wiring';
import { useCallChat } from '@/app/components/calls/call-chat-panel-props';
import { LISTENING_GAME_UI } from '@/app/pages/chat/call/call-listening-copy';
import { CALL_SCREEN_COPY } from '@/app/pages/chat/call/call-screen-copy';

afterEach(cleanup);
beforeEach(() => { h.desktop.value = true; });

const round = (over: Partial<ListeningRound> = {}) =>
  ({ id: 'r1', threadRootId: 'root1', speakerId: 'u1', partnerId: 'u2', listenerId: 'u2', status: 'active', endedBy: null, ...over }) as ListeningRound;

// D53 (round 4): the bottom edge on a phone and outside a call too. D68 (round 5): End round is small text, filled only at 10/10; D112: blue, not grey. D65: no Back.
describe('D42, D53, D65, D68: End round at the bottom of the round panel', () => {
  const Celebrating = ({ on }: { on: (shown: boolean) => void }) => { useEffect(() => on(true), [on]); return <div data-testid="body" />; };
  const panel = (inCall: boolean, celebrate = false) => render(
    <ListeningRoundPanel
      round={round()}
      viewerId="u1"
      liveGame={null}
      handlers={{ busy: null, onEndOrCancel: vi.fn() }}
      close={vi.fn()}
      closeLabel={inCall ? CALL_SCREEN_COPY.closeChat : LISTENING_GAME_UI.backToChat}
      onHide={inCall ? vi.fn() : undefined}
      body={(on) => (celebrate ? <Celebrating on={on} /> : <div data-testid="body" />)}
    />,
  );
  it.each([
    ['a desktop call', true, true],
    ['a phone call', false, true],
    ['outside a call', true, false],
  ])('D68, D112, %s: End round is a small blue text button in the footer, not full width, and not in the header', (_where, desktop, inCall) => {
    h.desktop.value = desktop;
    panel(inCall);
    const footer = screen.getByTestId('listening-round-footer');
    const end = within(footer).getByTestId('listening-end-round-button');
    expect(end).toHaveTextContent(LISTENING_GAME_UI.endRound);
    expect(end.className).not.toContain('w-full');
    // D112: a blue text button, so it reads as pressable; never filled here.
    expect(end.className).toContain('text-blue-700');
    expect(end.className).not.toContain('text-muted-foreground');
    expect(end.className).not.toContain('bg-blue-600');
    expect(within(footer).queryByTestId('listening-end-round-main')).toBeNull();
    expect(within(screen.getByTestId('listening-panel-header')).queryByTestId('listening-end-round-button')).toBeNull();
    // The footer is the panel's last part: its bottom edge.
    expect(screen.getByTestId('listening-round-thread').lastElementChild).toBe(footer);
  });
  it('D68: at 10/10 End round is the filled full-width button', async () => {
    panel(true, true);
    const main = await screen.findByTestId('listening-end-round-main');
    expect(main.className).toContain('w-full');
    expect(screen.queryByTestId('listening-end-round-button')).toBeNull();
  });
  it('D65: in the call the header has no Back, and a running round has Hide in the × place', () => {
    panel(true);
    expect(screen.queryByTestId('listening-panel-chat')).toBeNull();
    expect(screen.getByTestId('round-hide')).toHaveAccessibleName(LISTENING_GAME_UI.hideRound);
    expect(screen.queryByTestId('listening-panel-close')).toBeNull();
  });
  it('the end question opens right above it', () => {
    panel(true);
    fireEvent.click(screen.getByTestId('listening-end-round-button'));
    expect(screen.getByTestId('listening-end-confirm').className).toContain('mt-auto');
    expect(screen.getByTestId('listening-round-footer')).toBeInTheDocument();
  });
});

describe('D43: when the round ends, only your own press closes your desktop panel', () => {
  const run = (isDesktop: boolean, endedBy: string | null, status: ListeningRound['status'] = 'ended', was: ListeningRound['status'] = 'active') => {
    const setChatOpen = vi.fn();
    const setActiveThreadId = vi.fn();
    const beforeRound = { current: true as boolean | null };
    const hook = renderHook(({ open, rounds }) => useDesktopRoundEnd(isDesktop, open, rounds, 'u1', { beforeRound, setChatOpen, setActiveThreadId }), {
      initialProps: { open: 'root1' as string | null, rounds: [round({ status: was })] },
    });
    hook.rerender({ open: null, rounds: [round({ status, endedBy })] });
    return { setChatOpen, setActiveThreadId, beforeRound };
  };
  it('your End round closes the side panel, before the numbers too (the server stores that as cancelled)', () => {
    const r = run(true, 'u1');
    expect(r.setChatOpen).toHaveBeenCalledWith(false);
    expect(r.setActiveThreadId).toHaveBeenCalledWith(null);
    expect(run(true, 'u1', 'cancelled').setChatOpen).toHaveBeenCalledWith(false);
  });
  // P1857 D55: your own request waits in the panel, so your own Cancel of it puts the panel back as it was before; a decline still changes nothing.
  it('D39, D55: your own Cancel of a waiting request puts the panel back; a decline leaves it as it was', () => {
    const declined = run(true, 'u1', 'declined', 'pending');
    expect(declined.setChatOpen).not.toHaveBeenCalled();
    expect(declined.setActiveThreadId).not.toHaveBeenCalled();
    const cancelled = run(true, 'u1', 'cancelled', 'pending');
    expect(cancelled.setActiveThreadId).toHaveBeenCalledWith(null);
    expect(cancelled.setChatOpen).toHaveBeenCalledWith(true);
    expect(cancelled.beforeRound.current).toBeNull();
  });
  it('the other person\'s End round leaves the panel showing the ended round, and nothing is put back', () => {
    const r = run(true, 'u2');
    expect(r.setChatOpen).not.toHaveBeenCalled();
    expect(r.setActiveThreadId).not.toHaveBeenCalled();
    expect(r.beforeRound.current).toBeNull();
  });
  it('a round the server ended counts as someone else\'s', () => {
    expect(run(true, null).setChatOpen).not.toHaveBeenCalled();
  });
  it('a phone is left to its own rules', () => {
    const r = run(false, 'u1');
    expect(r.setChatOpen).not.toHaveBeenCalled();
    expect(r.beforeRound.current).toBe(true);
  });
});

// Round 3 review (Opus, GLM): the hold was tied to the panel showing the round, so with the panel closed or on the chat
// their End round still re-laid out the stage, and a round reopened later pinned its pair again. The end and your own
// panel change now come in separate renders, as they do in a call.
describe('D39, D43: a round someone else ended keeps its pair on a desktop stage until your panel changes', () => {
  const pair = ['u2', 'u1'];
  const start = (shown: string | null, status: ListeningRound['status'] = 'active') => renderHook(
    ({ pinned, open, rounds, shown: view }) => useEndedPairStays(pinned, open, rounds, 'u1', view),
    { initialProps: { pinned: pair as string[] | undefined, open: round({ status }) as ListeningRound | null, rounds: [round({ status })], shown } },
  );
  const end = (hook: ReturnType<typeof start>, endedBy: string | null, shown: string | null, status: ListeningRound['status'] = 'ended') => {
    hook.rerender({ pinned: undefined, open: null, rounds: [round({ status, endedBy })], shown });
    return hook.result.current;
  };
  it('their End round: the pair stays whatever the panel showed, the round, the chat or nothing', () => {
    for (const shown of ['root1', 'chat', 'closed']) {
      const hook = start(shown);
      expect(hook.result.current).toEqual(pair);
      expect(end(hook, 'u2', shown)).toEqual(pair);
      expect(end(hook, 'u2', shown)).toEqual(pair);
    }
  });
  it('your own panel change lets it go, for good: opening that round again later pins nothing', () => {
    const hook = start('closed');
    expect(end(hook, 'u2', 'closed')).toEqual(pair);
    expect(end(hook, 'u2', 'chat')).toBeUndefined();
    expect(end(hook, 'u2', 'root1')).toBeUndefined();
  });
  it('your own End round, a phone, or a request that never ran: nothing is held', () => {
    expect(end(start('root1'), 'u1', 'root1')).toBeUndefined();
    expect(end(start(null), 'u2', null)).toBeUndefined();
    expect(end(start('closed', 'pending'), 'u2', 'closed', 'declined')).toBeUndefined();
  });
  // Review round 2 (Gemini): a round gone from the list released the pair without remembering it, so it pinned again.
  it('the round gone from the list lets it go for good', () => {
    const hook = start('closed');
    expect(end(hook, 'u2', 'closed')).toEqual(pair);
    hook.rerender({ pinned: undefined, open: null, rounds: [], shown: 'closed' });
    expect(hook.result.current).toBeUndefined();
    expect(end(hook, 'u2', 'closed')).toBeUndefined();
  });
});

// Review rounds 2 and 3 (Gemini): the view the hold compares counted only the chat and a thread, so switching to Your
// Mirror (also over a thread), the point-or-story choice, People, Record or More was not your panel changing.
describe('D39: what your desktop panel shows, as the hold reads it', () => {
  const view = (chatOpen: boolean, activeThreadId: string | null, tab: string, drafting: boolean, cover: string | null, isDesktop = true) =>
    panelViewOf(isDesktop, { chatOpen, activeThreadId, tab, drafting, cover });
  it('tells apart the chat, Your Mirror (also over a thread), a thread, the choice, and what covers the panel; a phone has none', () => {
    const views = [
      view(true, null, 'chat', false, null),
      view(true, null, 'mirror', false, null),
      view(true, 'root1', 'chat', false, null),
      view(true, 'root1', 'mirror', false, null),
      view(true, null, 'chat', true, null),
      view(true, null, 'chat', false, 'people'),
      view(true, null, 'chat', false, 'more'),
      view(false, null, 'chat', false, 'record'),
      view(false, null, 'chat', false, null),
    ];
    expect(new Set(views).size).toBe(views.length);
    expect(view(true, null, 'mirror', false, 'people', false)).toBeNull();
  });
});

describe('D43: a round someone else ended, still in the panel, keeps the Chat button as it was', () => {
  type Args = Parameters<typeof useCallChat>[0];
  const chat = (rounds: ListeningRound[]) => {
    const game = {
      round: { rootId: null }, activeThreadId: 'root1', openRoundThreadId: null, openThreadInCall: vi.fn(), showChat: vi.fn(), closeSheet: vi.fn(),
      listening: { rounds },
    } as unknown as Args['game'];
    const out = renderHook(() => useCallChat({
      game, chatOpen: true, isDesktop: true, panels: { covering: false, uncover: vi.fn() } as unknown as Args['panels'],
      mirror: { tab: 'chat', setTab: vi.fn() } as unknown as Args['mirror'], root: { current: null },
    })).result.current;
    return { out, game };
  };
  it('the ended round stands in the chat\'s place: Chat reads "Chat" and shows the chat', () => {
    const { out, game } = chat([round({ status: 'ended', endedBy: 'u2' })]);
    expect(out.shown).toBe(false);
    out.press();
    expect(game.showChat).toHaveBeenCalledTimes(1);
    expect(game.closeSheet).not.toHaveBeenCalled();
  });
  it('a thread that is not a round: Chat closes the panel as before', () => {
    const { out, game } = chat([]);
    expect(out.shown).toBe(true);
    out.press();
    expect(game.closeSheet).toHaveBeenCalledTimes(1);
  });
});

describe('D46: the point-or-story choice in a call\'s side panel', () => {
  const game = { draftPartnerId: 'u2', draftPointId: null, draftStoryId: null, draftCanvasId: null, busyAction: null, cancelDraft: vi.fn(), selectDraftPartner: vi.fn() } as unknown as ListeningGameState;
  const tiles = [{ identity: 'u1', name: 'Ada' }, { identity: 'u2', name: 'Ben' }] as never;
  // P1857 round 7, D94 (it replaced "× keeps the choice"): × closes the panel and forgets the choice.
  it('D65, D94: × closes the panel and forgets the choice; there is no Back in the draft header', () => {
    const onClosePanel = vi.fn();
    render(<ListeningDraftPanel conversationId="c1" userId="u1" game={game} tiles={tiles} authorNames={{}} onAsk={vi.fn()} onClosePanel={onClosePanel} />);
    expect(screen.queryByTestId('listening-panel-chat')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: CALL_SCREEN_COPY.closeChat }));
    expect(onClosePanel).toHaveBeenCalledTimes(1);
    expect(game.cancelDraft).toHaveBeenCalledTimes(1);
  });
  it('without a panel to close, × cancels the choice as before', () => {
    const cancel = vi.fn();
    render(<ListeningDraftPanel conversationId="c1" userId="u1" game={{ ...game, cancelDraft: cancel }} tiles={tiles} authorNames={{}} onAsk={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: LISTENING_GAME_UI.cancel }));
    expect(cancel).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('listening-panel-chat')).toBeNull();
  });
});
