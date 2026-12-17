/**
 * P1776: the Listening Game in one-on-one and group calls. The chat kinds that offer it, the one-on-one call on the
 * meeting room stage (D4) and its opt-in mark, the per-chat roster hook, the principle page's member list and paging, and the
 * call screen's wiring (P1857 D12: on a phone the chat button opens the chat over the call).
 * Supabase is a stand-in: table reads, rpc answers and the realtime channel's callbacks are driven from `h`.
 */
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ChatSummary } from '@/app/data/chat-service';
import type { CallContextValue } from '@/app/contexts/call-context';

type Rpc = { data: unknown; error: { message: string } | null };
type Handler = (payload: { eventType: string; new: unknown }) => void;
const h = vi.hoisted(() => ({
  optinRows: [] as { user_id: string }[],
  rpc: vi.fn(),
  handler: { current: null as null | ((payload: { eventType: string; new: unknown }) => void) },
  subscribe: { current: null as null | ((status: string) => void) },
  /** Every channel's status callback, so a whole call screen's lists can be marked loaded (P1857 D40). */
  subscribers: [] as ((status: string) => void)[],
  ctx: { value: null as unknown },
  desktop: { value: false },
}));

vi.mock('@/lib/supabase', () => {
  const builder = () => {
    const chain: Record<string, unknown> = {};
    for (const k of ['select', 'eq', 'is', 'in', 'order', 'neq', 'not', 'or', 'gte', 'lte', 'filter']) chain[k] = () => chain;
    chain.limit = () => Promise.resolve({ data: h.optinRows, error: null });
    chain.maybeSingle = () => Promise.resolve({ data: null, error: null });
    chain.single = () => Promise.resolve({ data: null, error: null });
    chain.then = (res: (v: unknown) => unknown) => Promise.resolve({ data: [], error: null }).then(res);
    return chain;
  };
  const channel = () => {
    const ch: Record<string, unknown> = {};
    ch.on = (_t: string, _f: unknown, cb: Handler) => { h.handler.current = cb; return ch; };
    ch.subscribe = (cb: (s: string) => void) => { h.subscribe.current = cb; h.subscribers.push(cb); return ch; };
    return ch;
  };
  return {
    supabase: {
      rpc: (...a: unknown[]) => h.rpc(...a),
      from: () => builder(),
      channel,
      removeChannel: vi.fn(),
      functions: { invoke: vi.fn() },
    },
  };
});
vi.mock('sonner', () => ({ toast: Object.assign(vi.fn(), { error: vi.fn() }) }));
vi.mock('@/lib/calls/listening-bell', () => ({ primeListeningBell: vi.fn() }));
vi.mock('@/lib/calls/call-notify', () => ({ notifyPermission: () => 'granted', askNotifications: vi.fn() }));
vi.mock('@/app/contexts/call-context', async (importActual) => ({
  ...(await importActual<typeof import('@/app/contexts/call-context')>()),
  useRoomCall: () => h.ctx.value as CallContextValue | null,
}));
vi.mock('@/app/hooks/use-media-query', async (importActual) => ({
  ...(await importActual<typeof import('@/app/hooks/use-media-query')>()),
  useMediaQuery: () => h.desktop.value,
}));
vi.mock('@/app/contexts/offline-status-context', async (importActual) => ({
  ...(await importActual<typeof import('@/app/contexts/offline-status-context')>()),
  useOfflineStripShown: () => false,
}));
vi.mock('@/app/pages/chat/ConversationPane', () => ({ ConversationPane: () => <div data-testid="conversation-stand-in" /> }));
vi.mock('@/app/pages/chat/ChatTranscribe', () => ({ ChatTranscribeAction: () => null }));

import { CallScreen } from '@/app/components/calls/CallScreen';
import { CallStage } from '@/app/components/calls/CallStage';
import { EventRoomPrincipleOverlay } from '@/app/components/calls/EventRoomPrincipleOverlay';
import type { ScreenModel } from '@/app/components/calls/call-screen-model';
import { buildFixtureGame } from '@/app/tree/_gate/listening-game/fixture-data';
import { chatOffersListeningGame, CHAT_OPTINS_PAGE } from '@/app/data/call-listening-chat';
import { useChatListeningRoster } from '@/app/hooks/use-chat-listening-roster';
import { ChatContext, type ChatContextValue } from '@/app/pages/chat/chat-state';
import { LISTENING_GAME_UI } from '@/app/pages/chat/call/call-listening-copy';
import { fakeCall, fakeCtx } from './helpers/p1711-call-fakes';

beforeEach(() => {
  h.optinRows = [];
  h.rpc.mockReset();
  h.rpc.mockResolvedValue({ data: [], error: null } satisfies Rpc);
  h.handler.current = null;
  h.subscribe.current = null;
  h.subscribers = [];
  h.ctx.value = null;
  h.desktop.value = false;
});
afterEach(() => cleanup());

describe('chatOffersListeningGame', () => {
  it.each([['event', true], ['dm', true], ['group', true], ['mirror', false], [null, false], [undefined, false]])(
    '%s -> %s', (kind, expected) => {
      expect(chatOffersListeningGame(kind as string | null | undefined)).toBe(expected);
    },
  );
});

describe('CallStage in a one-on-one call (D4: the meeting room stage from the start)', () => {
  const stageModel = { mode: 'direct', conversationId: 'conv-id-1', name: 'Test Listener', status: '00:10', direct: true, chat: undefined, message: null } as unknown as ScreenModel;
  const tiles = [
    { identity: 'user-id-1', name: 'Test Speaker', isLocal: true, isSpeaking: false, micMuted: false, video: null },
    { identity: 'user-id-2', name: 'Test Listener', isLocal: false, isSpeaking: false, micMuted: false, video: null },
  ];
  const call = fakeCall({ status: 'in-call', tiles: tiles as never });
  const notYet = { ...buildFixtureGame('before-yes', null, []), eventId: null, hostId: null };
  const stage = (props: Partial<Parameters<typeof CallStage>[0]> = {}) =>
    render(<CallStage model={stageModel} call={call} preview={null} onOk={() => {}} {...props} />);

  it('without the game it keeps the plain call layout (P1711): no tiles, no principle button', () => {
    stage();
    expect(screen.queryByTestId('call-stage-viewport')).toBeNull();
    expect(screen.queryByTestId('tile-review-principle')).toBeNull();
  });
  it('without the game the other person\'s video fills the screen', () => {
    const track = { attach: vi.fn(() => document.createElement('video')), detach: vi.fn(() => []) } as never;
    const withVideo = fakeCall({ status: 'in-call', tiles: [tiles[0], { ...tiles[1], video: track }] as never });
    render(<CallStage model={stageModel} call={withVideo} preview={null} onOk={() => {}} />);
    expect(screen.getByTestId('call-remote')).toBeTruthy();
  });
  // P1857 D2 and D11: the other person is large and you are small (replacing P1776's equal tiles), and the opt-in mark after
  // your name is a button that opens the principle, also before you have opted in.
  it('with the game on and nobody but the other person said yes: the other large, you small with the principle button, no mark on the other', () => {
    const onReviewPrinciple = vi.fn();
    stage({ listening: notYet, userId: 'user-id-1', listeningExtras: { onReviewPrinciple } });
    const viewport = screen.getByTestId('call-stage-viewport');
    expect(within(viewport).getAllByTestId('call-tile')).toHaveLength(2);
    expect(screen.queryByTestId('call-remote')).toBeNull();
    const mine = within(screen.getByTestId('call-self-view')).getByTestId('call-tile');
    expect(mine.dataset.identity).toBe('user-id-1');
    const button = within(mine).getByTestId('tile-review-principle');
    expect(button.tagName).toBe('BUTTON');
    expect(button.getAttribute('aria-label')).toBe(LISTENING_GAME_UI.notOptedInMarkMine);
    expect(button.getAttribute('data-opted-in')).toBeNull();
    // The other person said yes, so their name carries a check that is not a button.
    expect(within(mine).queryByTestId('tile-opted-in')).toBeNull();
    const theirs = screen.getAllByTestId('call-tile').find((t) => t.dataset.identity === 'user-id-2')!;
    expect(within(theirs).getByTestId('tile-opted-in').tagName).not.toBe('BUTTON');
    fireEvent.click(button);
    expect(onReviewPrinciple).toHaveBeenCalledTimes(1);
  });
  it('after your own yes your mark is still the button and says you opted in; the other person gets a check once they opt in too', () => {
    const yes = { ...notYet, selfOptedIn: true, optedInIds: new Set(['user-id-1']) };
    const view = stage({ listening: yes, userId: 'user-id-1', listeningExtras: { onReviewPrinciple: vi.fn() } });
    const button = screen.getByTestId('tile-review-principle');
    expect(button.getAttribute('data-opted-in')).toBe('true');
    expect(button.getAttribute('aria-label')).toBe(LISTENING_GAME_UI.optedInMarkMine);
    // The other person has not said yes here, so only your own mark shows.
    expect(screen.queryByTestId('tile-opted-in')).toBeNull();
    view.unmount();
    stage({ listening: { ...yes, optedInIds: new Set(['user-id-1', 'user-id-2']) }, userId: 'user-id-1', listeningExtras: { onReviewPrinciple: vi.fn() } });
    const theirs = screen.getAllByTestId('call-tile').find((t) => t.dataset.identity === 'user-id-2')!;
    const check = within(theirs).getByTestId('tile-opted-in');
    expect(check.tagName).not.toBe('BUTTON');
    expect(check.getAttribute('aria-label')).toBe(LISTENING_GAME_UI.optedInMark);
  });
  it('a game state that is switched off keeps the plain call layout', () => {
    stage({ listening: { ...notYet, enabled: false }, userId: 'user-id-1' });
    expect(screen.queryByTestId('call-stage-viewport')).toBeNull();
  });
  it('the dm stage and the group stage render the same tiles for the same state', () => {
    const groupModel = { ...stageModel, mode: 'group', direct: false } as unknown as ScreenModel;
    const props = { listening: notYet, userId: 'user-id-1', listeningExtras: { onReviewPrinciple: vi.fn() } };
    const dm = stage(props);
    const dmIds = within(dm.getByTestId('call-stage-viewport')).getAllByTestId('call-tile').map((t) => t.textContent);
    dm.unmount();
    render(<CallStage model={groupModel} call={call} preview={null} onOk={() => {}} {...props} />);
    const groupIds = within(screen.getByTestId('call-stage-viewport')).getAllByTestId('call-tile').map((t) => t.textContent);
    expect(dmIds).toEqual(groupIds);
  });
});

describe('useChatListeningRoster', () => {
  const run = () => renderHook(() => useChatListeningRoster(true, 'conv-id-1', 'user-id-1'));
  const subscribed = async () => {
    await waitFor(() => expect(h.subscribe.current).not.toBeNull());
    await act(async () => { h.subscribe.current!('SUBSCRIBED'); });
  };

  it('loads optedInIds from the table read on subscribe', async () => {
    h.optinRows = [{ user_id: 'user-id-1' }, { user_id: 'user-id-2' }];
    const { result } = run();
    await subscribed();
    await waitFor(() => expect(result.current.rosterLoaded).toBe(true));
    expect([...result.current.optedInIds].sort()).toEqual(['user-id-1', 'user-id-2']);
    expect(result.current.selfOptedIn).toBe(true);
  });

  it('a realtime row with opted_in false removes that person; true adds them', async () => {
    h.optinRows = [{ user_id: 'user-id-1' }, { user_id: 'user-id-2' }];
    const { result } = run();
    await subscribed();
    await waitFor(() => expect(result.current.optedInIds.size).toBe(2));
    act(() => h.handler.current!({ eventType: 'UPDATE', new: { user_id: 'user-id-2', opted_in: false } }));
    expect([...result.current.optedInIds]).toEqual(['user-id-1']);
    act(() => h.handler.current!({ eventType: 'INSERT', new: { user_id: 'user-id-3', opted_in: true } }));
    expect(result.current.optedInIds.has('user-id-3')).toBe(true);
  });

  it('setOptInChoice(false) drops self at once and calls lg_set_chat_optin', async () => {
    h.optinRows = [{ user_id: 'user-id-1' }];
    let release: (v: Rpc) => void = () => {};
    h.rpc.mockImplementation(() => new Promise<Rpc>((resolve) => { release = resolve; }));
    const { result } = run();
    await subscribed();
    await waitFor(() => expect(result.current.selfOptedIn).toBe(true));
    let pending: Promise<boolean> = Promise.resolve(false);
    act(() => { pending = result.current.setOptInChoice(false); });
    await waitFor(() => expect(result.current.selfOptedIn).toBe(false));
    await waitFor(() => expect(h.rpc).toHaveBeenCalledWith('lg_set_chat_optin', { p_conversation_id: 'conv-id-1', p_opted_in: false }));
    await act(async () => { release({ data: null, error: null }); await pending; });
    expect(result.current.selfOptedIn).toBe(false);
  });

  it('a refused write restores the yes and rethrows', async () => {
    h.optinRows = [{ user_id: 'user-id-1' }];
    h.rpc.mockResolvedValue({ data: null, error: { message: 'not allowed' } } satisfies Rpc);
    const { result } = run();
    await subscribed();
    await waitFor(() => expect(result.current.selfOptedIn).toBe(true));
    let thrown: unknown = null;
    await act(async () => { await result.current.setOptInChoice(false).catch((e) => { thrown = e; }); });
    expect(String(thrown)).toContain('not allowed');
    expect(result.current.selfOptedIn).toBe(true);
  });

  it('saying yes adds self once the write lands', async () => {
    h.optinRows = [];
    const { result } = run();
    await subscribed();
    await waitFor(() => expect(result.current.rosterLoaded).toBe(true));
    await act(async () => { await result.current.optInFromCall(); });
    expect(h.rpc).toHaveBeenCalledWith('lg_set_chat_optin', { p_conversation_id: 'conv-id-1', p_opted_in: true });
    expect(result.current.selfOptedIn).toBe(true);
  });
});

describe('EventRoomPrincipleOverlay with chatConversationId', () => {
  const member = (i: number, optedIn: boolean | null) => ({
    user_id: `user-id-${String(i).padStart(4, '0')}`, opted_in: optedIn, name: `Test Member ${i}`, slug: `test-member-${i}`,
    avatar_url: null, avatar_color: null, has_pledged: false, ears_count: 0,
  });
  const overlay = () =>
    render(
      <MemoryRouter>
        <EventRoomPrincipleOverlay open eventId={null} chatConversationId="conv-id-1" selfOptedIn={false} onClose={() => {}} onSelectChoice={async () => true} />
      </MemoryRouter>,
    );

  it('lists members from lg_get_chat_optins into Opted in / Opted out / Undecided', async () => {
    h.rpc.mockResolvedValue({ data: [member(1, true), member(2, false), member(3, null)], error: null });
    overlay();
    const inn = await screen.findByTestId('principle-roster-in');
    expect(within(inn).getByText('Test Member 1')).toBeTruthy();
    expect(within(screen.getByTestId('principle-roster-out')).getByText('Test Member 2')).toBeTruthy();
    expect(within(screen.getByTestId('principle-roster-undecided')).getByText('Test Member 3')).toBeTruthy();
    expect(h.rpc).toHaveBeenCalledWith('lg_get_chat_optins', { p_conversation_id: 'conv-id-1', p_after: null, p_limit: 50 });
    expect(screen.queryByTestId('principle-roster-more')).toBeNull();
  });

  it('shows Show more when a page has 50 rows and appends the next page after the last user id', async () => {
    const first = Array.from({ length: CHAT_OPTINS_PAGE }, (_, i) => member(i + 1, true));
    const second = [member(51, false), member(52, null)];
    h.rpc.mockResolvedValueOnce({ data: first, error: null }).mockResolvedValueOnce({ data: second, error: null });
    overlay();
    const more = await screen.findByTestId('principle-roster-more');
    fireEvent.click(more);
    await waitFor(() => expect(h.rpc).toHaveBeenCalledTimes(2));
    expect(h.rpc).toHaveBeenLastCalledWith('lg_get_chat_optins', { p_conversation_id: 'conv-id-1', p_after: first[49]!.user_id, p_limit: 50 });
    await screen.findByText('Test Member 51');
    expect(screen.getByText('Test Member 52')).toBeTruthy();
    expect(screen.getByText('Test Member 1')).toBeTruthy();
    // A page of 2 is the last one.
    expect(screen.queryByTestId('principle-roster-more')).toBeNull();
  });

  it('does not show Show more for 49 rows', async () => {
    h.rpc.mockResolvedValue({ data: Array.from({ length: 49 }, (_, i) => member(i + 1, true)), error: null });
    overlay();
    await screen.findByTestId('principle-roster-in');
    expect(screen.queryByTestId('principle-roster-more')).toBeNull();
  });
});

describe('CallScreen outside events', () => {
  const remote = { identity: 'user-id-2', name: 'Test Listener', isLocal: false, isSpeaking: false, micMuted: false, video: null };
  // A real call holds your own tile too; the meeting room stage puts the principle button on it (D4).
  const self = { identity: 'user-id-1', name: 'Test Speaker', isLocal: true, isSpeaking: false, micMuted: false, video: null };
  const goToChat = vi.fn();
  const chatOf = (kind: string) =>
    ({ conversationId: 'c1', kind, other: { name: 'Test Listener' }, name: 'Test Chat', unreadCount: 0 }) as unknown as ChatSummary;
  const mount = (kind: string) => {
    h.ctx.value = fakeCtx({ conversationId: 'c1', screenOpen: true, call: fakeCall({ status: 'in-call', tiles: [self, remote] as never }) });
    const chat = { chats: [chatOf(kind)], goToChat, userId: 'user-id-1', authors: {} } as unknown as ChatContextValue;
    return render(
      <ChatContext.Provider value={chat}>
        <MemoryRouter initialEntries={['/feed']}><CallScreen /></MemoryRouter>
      </ChatContext.Provider>,
    );
  };
  beforeEach(() => goToChat.mockReset());
  // P1857 D40: the opt-in words, your own included, wait until the list of answers has loaded; the call screen's
  // lists load when their channels report SUBSCRIBED.
  const loadLists = async () => {
    await waitFor(() => expect(h.subscribers.length).toBeGreaterThan(0));
    await act(async () => { for (const cb of h.subscribers) cb('SUBSCRIBED'); });
  };

  it('dm call: the principle button appears', async () => {
    mount('dm');
    await loadLists();
    expect(await screen.findByTestId('tile-review-principle')).toBeTruthy();
    // Control for the mirror test below: a dm call does subscribe to the chat's yes.
    expect(h.subscribe.current).not.toBeNull();
  });

  it('dm call: the button opens the principle page for this chat (members come from the chat rpc)', async () => {
    mount('dm');
    await loadLists();
    fireEvent.click(await screen.findByTestId('tile-review-principle'));
    await screen.findByTestId('in-call-principle-overlay');
    await waitFor(() => expect(h.rpc).toHaveBeenCalledWith('lg_get_chat_optins', expect.objectContaining({ p_conversation_id: 'c1' })));
  });

  // P1857 D12 replaces P1776 D5: on a phone the chat button opens the chat over the call and never leaves it.
  it('dm call on a phone: the chat button opens the chat over the call and leaves the call up (D12)', async () => {
    h.desktop.value = false;
    mount('dm');
    await loadLists();
    await screen.findByTestId('tile-review-principle');
    fireEvent.click(screen.getByTestId('call-chat'));
    const sheet = await screen.findByTestId('call-mobile-drawer');
    expect(await within(sheet).findByTestId('conversation-stand-in')).toBeTruthy();
    expect(h.ctx.value && (h.ctx.value as CallContextValue).setScreenOpen).not.toHaveBeenCalled();
    expect(goToChat).not.toHaveBeenCalled();
    expect(screen.getByTestId('call-screen')).toBeTruthy();
  });

  it('group call: the game is offered too, on the meeting room stage', async () => {
    mount('group');
    expect(screen.getByTestId('call-screen').getAttribute('data-mode')).toBe('group');
    await loadLists();
    expect(await screen.findByTestId('tile-review-principle')).toBeTruthy();
  });

  it('mirror chat: nothing of the game renders and the supabase game reads never run', async () => {
    mount('mirror');
    expect(screen.queryByTestId('tile-review-principle')).toBeNull();
    expect(screen.queryByTestId('in-call-principle-overlay')).toBeNull();
    expect(h.rpc).not.toHaveBeenCalledWith('lg_get_chat_optins', expect.anything());
    expect(h.subscribe.current).toBeNull();
  });
});
