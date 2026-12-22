/**
 * P1857 round 3, D40 (founder: "On the picture it should say undecided, and then opted in or opted out."): the word on
 * each picture, the no answers it reads, and the "Opt in" / "Opt in and ask" wording of the ask.
 */
import { act, cleanup, render, renderHook, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ListeningGameState } from '@/app/hooks/use-listening-game';

type Handler = (payload: { eventType: string; new: unknown }) => void;
const h = vi.hoisted(() => ({
  optedIn: new Set<string>(),
  optedOut: { current: Promise.resolve(new Set<string>()) as Promise<Set<string>> },
  setChatOptIn: vi.fn(async () => {}),
  handler: { current: null as null | ((payload: { eventType: string; new: unknown }) => void) },
  subscribe: { current: null as null | ((status: string) => void) },
  rpc: vi.fn(),
  eqs: [] as [string, unknown][],
}));

vi.mock('@/lib/supabase', () => {
  const chain: Record<string, unknown> = {};
  chain.select = () => chain;
  chain.eq = (c: string, v: unknown) => { h.eqs.push([c, v]); return chain; };
  chain.limit = () => Promise.resolve({ data: [{ user_id: 'user-id-3' }], error: null });
  const channel = () => {
    const ch: Record<string, unknown> = {};
    ch.on = (_t: string, _f: unknown, cb: Handler) => { h.handler.current = cb; return ch; };
    ch.subscribe = (cb: (s: string) => void) => { h.subscribe.current = cb; return ch; };
    return ch;
  };
  return { supabase: { from: () => chain, rpc: (...a: unknown[]) => h.rpc(...a), channel, removeChannel: vi.fn() } };
});
vi.mock('@/app/data/call-listening-chat', () => ({
  getChatOptedInUserIds: async () => new Set(h.optedIn),
  setChatOptIn: (...a: unknown[]) => h.setChatOptIn(...(a as [])),
}));
vi.mock('@/app/components/calls/EventRoomPrincipleOverlay', () => ({
  EventRoomPrincipleOverlay: ({ optInLabel }: { optInLabel?: string }) => <div data-testid="principle-stand-in">{optInLabel ?? 'default'}</div>,
}));

import { LISTENING_GAME_UI } from '@/app/pages/chat/call/call-listening-copy';
import { OptInMark } from '@/app/components/calls/call-tile-principle';
import { buildTileListeningProps, optInState } from '@/app/components/calls/call-stage-listening';
import { applyOptOutPatch, getChatOptedOutUserIds, getEventOptedOutUserIds, optedOutOrNone } from '@/app/data/listening-opted-out';
import { useChatListeningRoster } from '@/app/hooks/use-chat-listening-roster';
import { askWord } from '@/app/components/calls/room/room-step';
import { CallPrincipleOverlay } from '@/app/components/calls/CallPrincipleOverlay';

afterEach(cleanup);
beforeEach(() => {
  h.optedIn = new Set();
  h.handler.current = null;
  h.subscribe.current = null;
  h.rpc.mockReset();
  h.setChatOptIn.mockReset();
  h.setChatOptIn.mockResolvedValue(undefined);
  h.eqs = [];
});

const game = (over: Partial<ListeningGameState> = {}) =>
  ({ enabled: true, rosterLoaded: true, optedInIds: new Set(['u1']), optedOutIds: new Set(['u2']), openRound: null, activeRound: null, ringingUserId: null, ...over }) as unknown as ListeningGameState;

describe('D40: which word each person has', () => {
  it('reads "in", "out" or "undecided" once the list has loaded', () => {
    expect(optInState(game(), 'u1')).toBe('in');
    expect(optInState(game(), 'u2')).toBe('out');
    expect(optInState(game(), 'u3')).toBe('undecided');
  });
  it('nothing before the list has loaded, so nobody reads "Undecided" for a moment on a reload', () => {
    expect(optInState(game({ rosterLoaded: false }), 'u1')).toBeNull();
    expect(optInState(game({ rosterLoaded: false }), 'u3')).toBeNull();
  });
  it('a game without the no answers reads everyone without a yes as "Undecided"', () => {
    expect(optInState(game({ optedOutIds: undefined }), 'u2')).toBe('undecided');
  });
  it('the tile props carry it', () => {
    expect(buildTileListeningProps('u2', game(), 'u1')?.optIn).toBe('out');
    expect(buildTileListeningProps('u1', game({ rosterLoaded: false }), 'u1')?.optIn).toBeNull();
  });
});

describe('D40: the word on someone else\'s picture', () => {
  it('"Opted in" with the check, "Opted out", "Undecided": plain grey, never red, not a button', () => {
    const view = render(<OptInMark optedIn state="in" onClick={null} />);
    const yes = screen.getByTestId('tile-opted-in');
    expect(yes).toHaveTextContent(LISTENING_GAME_UI.optedInMark);
    expect(yes.querySelector('.lucide-check')).not.toBeNull();
    for (const [state, word] of [['out', LISTENING_GAME_UI.optedOutMark], ['undecided', LISTENING_GAME_UI.undecidedMark]] as const) {
      view.rerender(<OptInMark optedIn={false} state={state} onClick={null} />);
      const mark = screen.getByTestId('tile-opt-in-word');
      expect(mark).toHaveTextContent(word);
      expect(mark.getAttribute('data-opt-in')).toBe(state);
      expect(mark.querySelector('.lucide-check')).toBeNull();
      expect(mark.innerHTML).not.toMatch(/red/);
      expect(mark.innerHTML).toContain('text-neutral-300');
      expect(screen.queryByRole('button')).toBeNull();
    }
  });
  it('nothing while the list loads', () => {
    const { container } = render(<OptInMark optedIn={false} state={null} onClick={null} />);
    expect(container).toBeEmptyDOMElement();
  });
  // Round 8, D106: it showed nothing for the other two; now each has its icon alone.
  it('D106: a small strip picture has no room for a word: the icon alone', () => {
    const view = render(<OptInMark optedIn state="in" small onClick={null} />);
    expect(screen.getByTestId('tile-opted-in').textContent).toBe('');
    view.rerender(<OptInMark optedIn={false} state="out" small onClick={null} />);
    expect(screen.getByTestId('tile-opt-in-word').textContent).toBe('');
    expect(screen.getByTestId('tile-opt-in-word').querySelector('.lucide-x')).not.toBeNull();
  });
});

describe('D40: your own word is a button that opens the principle', () => {
  it('each answer, named by a label that starts with its word', () => {
    const open = vi.fn();
    const view = render(<OptInMark optedIn={false} state="undecided" onClick={open} />);
    for (const [state, word, label] of [
      // Round 11, D121: your own reads its state, as everyone's (it replaced round 8's "Opt in?").
      ['undecided', LISTENING_GAME_UI.undecidedMark, LISTENING_GAME_UI.notOptedInMarkMine],
      ['out', LISTENING_GAME_UI.optedOutMark, LISTENING_GAME_UI.optedOutMarkMine],
      ['in', LISTENING_GAME_UI.optedInMark, LISTENING_GAME_UI.optedInMarkMine],
    ] as const) {
      view.rerender(<OptInMark optedIn={state === 'in'} state={state} onClick={open} />);
      const button = screen.getByRole('button', { name: label });
      expect(button).toHaveTextContent(word);
      expect(label.startsWith(word)).toBe(true);
      expect(button.innerHTML.includes('border-blue-500'), 'D121: only "Opted in" is blue-bordered').toBe(state === 'in');
    }
    screen.getByTestId('tile-review-principle').click();
    expect(open).toHaveBeenCalledTimes(1);
  });
});

describe('D40: the no answers', () => {
  it('a no adds the person, a yes or a reset answer takes them out', () => {
    const none = new Set<string>();
    const out = applyOptOutPatch(none, { profile_id: 'u2', opted_in: false });
    expect([...out]).toEqual(['u2']);
    expect([...applyOptOutPatch(out, { profile_id: 'u2', opted_in: true })]).toEqual([]);
    // Round 3 review (Opus): reset_room_answer writes NULL, and the P1336 trigger writes the same NULL into the
    // preparation, so a reset answer is "Undecided", not a stale "Opted out".
    expect([...applyOptOutPatch(out, { profile_id: 'u2', opted_in: null })]).toEqual([]);
    expect(applyOptOutPatch(out, { profile_id: 'u2' })).toBe(out);
    expect(applyOptOutPatch(out, { opted_in: false })).toBe(out);
    expect(applyOptOutPatch(out, null)).toBe(out);
  });
  it('a chat reads its rows with opted_in false', async () => {
    expect([...await getChatOptedOutUserIds('conv-id-1')]).toEqual(['user-id-3']);
    expect(h.eqs).toEqual([['conversation_id', 'conv-id-1'], ['opted_in', false]]);
  });
  it('an event asks the server, which applies the event\'s own precedence', async () => {
    h.rpc.mockResolvedValue({ data: [{ user_id: 'user-id-4' }], error: null });
    expect([...await getEventOptedOutUserIds('event-id-1')]).toEqual(['user-id-4']);
    expect(h.rpc).toHaveBeenCalledWith('lg_get_opted_out_users', { p_event_id: 'event-id-1' });
  });
  it('a failed read never stops the list: those people read "Undecided"', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    expect((await optedOutOrNone(async () => { throw new Error('no such function'); })).size).toBe(0);
    expect(spy).toHaveBeenCalled();
    spy.mockRestore();
  });
});

describe('D40: a chat call keeps the no answers live', () => {
  const run = () => renderHook(() => useChatListeningRoster(true, 'conv-id-1', 'user-id-1'));
  const subscribed = async () => {
    await waitFor(() => expect(h.subscribe.current).not.toBeNull());
    await act(async () => { h.subscribe.current!('SUBSCRIBED'); });
  };

  it('loads them with the yes answers, then follows each row', async () => {
    h.optedIn = new Set(['user-id-2']);
    const { result } = run();
    await subscribed();
    await waitFor(() => expect(result.current.rosterLoaded).toBe(true));
    expect([...result.current.optedOutIds]).toEqual(['user-id-3']);
    act(() => h.handler.current!({ eventType: 'UPDATE', new: { user_id: 'user-id-3', opted_in: true } }));
    expect(result.current.optedOutIds.has('user-id-3')).toBe(false);
    expect(result.current.optedInIds.has('user-id-3')).toBe(true);
    act(() => h.handler.current!({ eventType: 'UPDATE', new: { user_id: 'user-id-2', opted_in: false } }));
    expect(result.current.optedOutIds.has('user-id-2')).toBe(true);
    expect(result.current.optedInIds.has('user-id-2')).toBe(false);
  });

  it('your own Opt out reads "Opted out" once it is saved; a refused one does not', async () => {
    const { result } = run();
    await subscribed();
    await waitFor(() => expect(result.current.rosterLoaded).toBe(true));
    await act(async () => { await result.current.setOptInChoice(false); });
    expect(result.current.optedOutIds.has('user-id-1')).toBe(true);
    await act(async () => { await result.current.setOptInChoice(true); });
    expect(result.current.optedOutIds.has('user-id-1')).toBe(false);
    h.setChatOptIn.mockRejectedValueOnce(new Error('not allowed'));
    await act(async () => { await result.current.setOptInChoice(false).catch(() => {}); });
    expect(result.current.optedOutIds.has('user-id-1')).toBe(false);
    // Round 3 review (Gemini, Opus): while the no is on its way your word already says "Opted out", never "Undecided".
    let land = () => {};
    h.setChatOptIn.mockImplementationOnce(() => new Promise<void>((resolve) => { land = resolve; }));
    let pending: Promise<boolean> = Promise.resolve(false);
    act(() => { pending = result.current.setOptInChoice(false); });
    await waitFor(() => expect(result.current.optedOutIds.has('user-id-1')).toBe(true));
    expect(result.current.optedInIds.has('user-id-1')).toBe(false);
    await act(async () => { land(); await pending; });
    expect(result.current.optedOutIds.has('user-id-1')).toBe(true);
  });
});

describe('D40: the ask says "Opt in", and the principle screen it opens says "Opt in and ask"', () => {
  // P1857 D47: the ask of someone not opted in says "Review principle"; "Opt in and ask" stays on the principle page.
  it('the ask button\'s word', () => {
    expect(askWord(false)).toBe(LISTENING_GAME_UI.reviewPrinciple);
    expect(askWord(false)).toBe('Review principle');
  });
  const overlay = (ask: { openedForAccept: boolean; openedForAsk: boolean }) => {
    const g = { principleOpen: true, listening: { selfOptedIn: false, optedInIds: new Set(), rosterLoaded: true, openRound: null }, ask, authorNames: {}, setPrincipleOpen: vi.fn() };
    return render(<CallPrincipleOverlay isEventCall={false} model={{ conversationId: 'c1', name: 'Call' } as never} game={g as never} userId="user-id-1" />);
  };
  it('opened by the ask: "Opt in and ask"; by Accept: "Opt in and listen"; otherwise the plain Opt in', () => {
    const view = overlay({ openedForAccept: false, openedForAsk: true });
    expect(screen.getByTestId('principle-stand-in')).toHaveTextContent('Opt in and ask');
    view.unmount();
    const accept = overlay({ openedForAccept: true, openedForAsk: false });
    expect(accept.getByTestId('principle-stand-in')).toHaveTextContent(LISTENING_GAME_UI.optInAndListen);
    accept.unmount();
    overlay({ openedForAccept: false, openedForAsk: false });
    expect(screen.getByTestId('principle-stand-in')).toHaveTextContent('default');
  });
});
