/**
 * P1857 round 4, D57: "Your Mirror" in a call is the Mirror chat itself: every Clarify, the open one kept when the tab
 * or the panel changes, one way back, one Clarify button at a time, and nothing marked as read while it is not on screen.
 */
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { MemoryRouter, useLocation, useNavigate } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ChatSummary } from '@/app/data/chat-service';

const h = vi.hoisted(() => ({
  conv: { value: { status: 'ready', server: [], messages: [] as unknown[], hasMore: false, loadingEarlier: false, loadEarlier: () => Promise.resolve() } },
  read: vi.fn(),
  press: vi.fn(),
  thread: vi.fn(),
}));
vi.mock('@/app/contexts/call-context', async (importActual) => ({ ...(await importActual<typeof import('@/app/contexts/call-context')>()), useRoomCall: () => ({ conversationId: 'conv-1', lastConversationId: null }) }));
vi.mock('@/app/pages/chat/use-conversation', async (importActual) => ({ ...(await importActual<typeof import('@/app/pages/chat/use-conversation')>()), useConversationMessages: () => h.conv.value }));
vi.mock('@/app/data/clarify-thread-read', async (importActual) => ({ ...(await importActual<typeof import('@/app/data/clarify-thread-read')>()), countClarifiesBefore: () => Promise.resolve(1) }));
vi.mock('@/app/pages/chat/use-conversation-read', () => ({ useConversationRead: (_s: unknown, _c: unknown, visible: boolean) => h.read(visible) }));
vi.mock('@/app/pages/chat/mirror-state', async (importActual) => ({ ...(await importActual<typeof import('@/app/pages/chat/mirror-state')>()), useRestoreMirrorStatuses: () => undefined }));
vi.mock('@/app/pages/chat/ClarifyCountsScope', () => ({ ClarifyCountsScope: ({ children }: { children: ReactNode }) => <>{children}</> }));
vi.mock('@/app/pages/chat/use-message-actions', () => ({ useMessageActions: ({ onThread }: { onThread: unknown }) => ({ actions: { onThread }, dialogs: null }) }));
vi.mock('@/app/pages/chat/MessageList', () => ({
  MessageList: ({ conv, actions, top }: { conv: { messages: { id: string; threadRootId: string | null }[] }; actions: { onThread: (m: unknown) => void }; top?: ReactNode }) => (
    <div data-testid="scrolls">{top}<ul>{conv.messages.map((m) => <li key={m.id}><button type="button" data-testid={`open-${m.id}`} onClick={() => actions.onThread(m)}>{m.id}</button></li>)}</ul></div>
  ),
}));
vi.mock('@/app/pages/chat/ThreadPanel', () => ({ ThreadPanel: (p: { rootId: string; inCallPanel?: { listTop?: ReactNode } }) => { h.thread(p); return <div data-testid="mirror-thread" data-root={p.rootId}><div data-testid="scrolls">{p.inCallPanel?.listTop}</div></div>; } }));
vi.mock('@/app/pages/chat/use-clarify-availability', () => ({ useClarifyDraftAvailability: () => true, useClarifyAvailable: () => true }));
vi.mock('@/app/pages/chat/use-clarify-recording', () => ({ useClarifyRecording: () => ({ press: h.press, pending: false }) }));
vi.mock('@/app/contexts/room-capture-context', () => ({ useRoomCapture: () => ({ phase: 'capturing', roomId: 'room-1', conversationId: 'conv-1', eventId: null }) }));
// D114: the call's live text has its first words, so the usual view and its Clarify show.
vi.mock('@/app/data/room-has-text', () => ({ roomHasText: () => Promise.resolve(true) }));

import { MirrorTab } from '@/app/components/calls/room/MirrorTab';
import { useCallMirror, type CallMirror } from '@/app/components/calls/use-call-mirror';
import { useCallChat } from '@/app/components/calls/call-chat-panel-props';
import { ChatContext, type ChatContextValue } from '@/app/pages/chat/chat-state';
import { chatPath } from '@/app/pages/chat/chat-view-model';
import { LISTENING_GAME_UI } from '@/app/pages/chat/call/call-listening-copy';

const mirrorChat = { conversationId: 'mirror-1', kind: 'mirror', unreadCount: 0 } as unknown as ChatSummary;
const CHAT = chatPath('conv-1');
const wrap = (children: ReactNode) => (
  <ChatContext.Provider value={{ chats: [mirrorChat], userId: 'user-id-1', authors: {} } as unknown as ChatContextValue}><MemoryRouter initialEntries={[CHAT]}>{children}</MemoryRouter></ChatContext.Provider>
);
const ON = { on: true, starting: false, start: vi.fn(), askStart: vi.fn(), tryAgain: vi.fn() } as never;
const OFF = { on: false, starting: false, start: vi.fn(), askStart: vi.fn(), tryAgain: vi.fn() } as never;
const SINCE = '2026-12-18T09:00:00Z';
const mirror = (over: Partial<CallMirror> = {}): CallMirror => ({ summary: mirrorChat, rootId: null, open: vi.fn(), back: vi.fn(), since: SINCE, earlierOpen: false, setEarlierOpen: vi.fn(), ...over });
const show = async (m: CallMirror, over: { transcribe?: never; visible?: boolean; trayHasClarify?: boolean; backUnder?: boolean } = {}) => {
  render(wrap(<MirrorTab mirror={m} transcribe={over.transcribe ?? ON} visible={over.visible ?? true} trayHasClarify={over.trayHasClarify ?? false} backUnder={over.backUnder ?? false} />));
  // The tab's parts load lazily: wait for the one that answers what is shown (the list, the sentence or the thread).
  await waitFor(() => expect(document.querySelector('[data-testid="call-mirror-threads"],[data-testid="call-mirror-ready"],[data-testid="call-mirror-cold"],[data-testid="mirror-thread"]')).not.toBeNull());
  await act(async () => { await new Promise((r) => setTimeout(r, 30)); });
};

// D70: one Clarify from before this call started, one and a reply made since.
const clarify = (id: string, createdAt: string, threadRootId: string | null = null) => ({ id, threadRootId, kind: 'clarify', createdAt, isDeleted: false });
const CLARIFY_OLD = clarify('old-2', '2026-12-01T10:00:00Z');
const CLARIFY_NOW = clarify('old-1', '2026-12-18T10:00:00Z');
const REPLY_NOW = clarify('reply-1', '2026-12-18T10:01:00Z', 'old-1');
const setMessages = (messages: unknown[]) => { h.conv.value = { ...h.conv.value, messages }; };

afterEach(cleanup);
beforeEach(() => { vi.clearAllMocks(); h.conv.value = { ...h.conv.value, status: 'ready', server: [], messages: [CLARIFY_OLD, CLARIFY_NOW, REPLY_NOW] }; });

describe('D57, D70: the tab', () => {
  it('D70: this call\'s Clarifies only, with nothing to write in; the older one is folded under "Earlier (n)", closed', async () => {
    await show(mirror());
    expect(screen.getByTestId('call-mirror-threads')).toBeInTheDocument();
    expect(screen.getByTestId('open-old-1')).toBeInTheDocument();
    expect(screen.queryByTestId('open-old-2')).toBeNull();
    const earlier = screen.getByTestId('mirror-earlier');
    expect(earlier).toHaveTextContent('Earlier (1)');
    expect(earlier).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByTestId('mirror-intro')).toBeNull();
    expect(screen.queryByRole('textbox')).toBeNull();
    expect(screen.queryByTestId('mirror-thread')).toBeNull();
    expect(screen.queryByTestId('thread-back')).toBeNull();
  });
  it('D70: pressing "Earlier (n)" asks to open it, and open it lists the older ones too, the newest still last', async () => {
    const m = mirror();
    await show(m);
    fireEvent.click(screen.getByTestId('mirror-earlier'));
    expect(m.setEarlierOpen).toHaveBeenCalledWith(true);
    cleanup();
    await show(mirror({ earlierOpen: true }));
    expect(screen.getByTestId('mirror-earlier')).toHaveAttribute('aria-expanded', 'true');
    const ids = screen.getAllByRole('listitem').map((li) => li.textContent);
    expect(ids).toEqual(['old-2', 'old-1', 'reply-1']);
  });
  it('D70, D114: none in this call: one sentence in the middle says what Clarify does, no list; no Clarify button on a desktop, one under it on a phone once words are in', async () => {
    setMessages([CLARIFY_OLD]);
    await show(mirror(), { trayHasClarify: true });
    expect(screen.getByTestId('mirror-intro')).toHaveTextContent(LISTENING_GAME_UI.mirrorIntro);
    expect(screen.getByTestId('call-mirror-ready').className).toContain('justify-center');
    expect(screen.queryByTestId('call-mirror-threads')).toBeNull();
    expect(screen.queryByTestId('mirror-clarify')).toBeNull();
    expect(screen.getByTestId('mirror-earlier')).toBeInTheDocument();
    cleanup();
    await show(mirror());
    expect(screen.getAllByTestId('mirror-clarify')).toHaveLength(1);
    const intro = screen.getByTestId('mirror-intro');
    expect(intro.compareDocumentPosition(screen.getByTestId('mirror-clarify')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });
  it('D70: nobody transcribing and none in this call: the sentence says Clarify needs transcription; the start button is on a phone only', async () => {
    setMessages([]);
    await show(mirror(), { transcribe: OFF, trayHasClarify: true });
    expect(screen.getByTestId('call-mirror-cold')).toHaveTextContent(LISTENING_GAME_UI.clarifyNeedsTranscript);
    expect(screen.queryByTestId('mirror-start-transcribing')).toBeNull();
    cleanup();
    await show(mirror(), { transcribe: OFF });
    expect(screen.getByTestId('mirror-start-transcribing')).toBeInTheDocument();
  });
  it('a press opens that thread in this tab, also from a reply inside it', async () => {
    const m = mirror();
    await show(m);
    fireEvent.click(screen.getByTestId('open-old-1'));
    fireEvent.click(screen.getByTestId('open-reply-1'));
    expect(m.open).toHaveBeenNthCalledWith(1, 'old-1');
    expect(m.open).toHaveBeenNthCalledWith(2, 'old-1');
  });
  it('nobody transcribing: the list is there all the same, with the button that starts it', async () => {
    await show(mirror(), { transcribe: OFF });
    expect(screen.getByTestId('mirror-start-transcribing')).toHaveTextContent('Start AI transcription for everyone');
    expect(screen.getByTestId('call-mirror-threads')).toBeInTheDocument();
  });
  // P1857 round 7, D96: the way back stands left of the tabs (the panel's header draws it); this tab draws it on its own line
  // only when the tabs' row has no room for it.
  it('an open thread has one way back and draws no header of its own', async () => {
    const m = mirror({ rootId: 'old-1' });
    await show(m);
    expect(screen.getByTestId('mirror-thread').dataset.root).toBe('old-1');
    expect(h.thread.mock.calls[0]![0]).toMatchObject({ inCallPanel: { headless: true } });
    expect(screen.queryByTestId('thread-back')).toBeNull();
    cleanup();
    await show(m, { backUnder: true });
    fireEvent.click(screen.getByTestId('thread-back'));
    expect(m.back).toHaveBeenCalledTimes(1);
  });
  // Round 12, D129: in the part that scrolls, first; was a fixed line over it.
  it('"Only you see this" stands there once, first in what scrolls, on the list and on a thread; no fixed line', async () => {
    for (const rootId of [null, 'old-1']) {
      await show(mirror({ rootId }));
      expect(screen.getAllByText('Only you see this')).toHaveLength(1);
      expect(screen.getByTestId('scrolls').firstElementChild).toHaveTextContent('Only you see this');
      expect(screen.queryByTestId('call-mirror-line')).toBeNull();
      cleanup();
    }
  });
  it('D129: where the tabs leave no room for the way back, a thread\'s line holds the arrow alone; the list has no line', async () => {
    await show(mirror({ rootId: 'old-1' }), { backUnder: true });
    expect(screen.getByTestId('call-mirror-line')).toContainElement(screen.getByTestId('thread-back'));
    expect(screen.getByTestId('call-mirror-line')).not.toHaveTextContent('Only you see this');
    cleanup();
    await show(mirror(), { backUnder: true });
    expect(screen.queryByTestId('call-mirror-line')).toBeNull();
  });
  it('D129: with nothing to list, the words stand first in the explanation, once', async () => {
    setMessages([]);
    await show(mirror());
    expect(screen.getAllByText('Only you see this')).toHaveLength(1);
    expect(screen.getByTestId('call-mirror-ready').firstElementChild).toHaveTextContent('Only you see this');
  });
  // P1857 round 7, D91: an open Clarify thread has no Clarify button; the list keeps one.
  it('one Clarify at a time: none here while the one above the tray is on screen, one on the list otherwise, none on a thread', async () => {
    for (const rootId of [null, 'old-1']) {
      await show(mirror({ rootId }), { trayHasClarify: true });
      expect(screen.queryByTestId('mirror-clarify')).toBeNull();
      cleanup();
      await show(mirror({ rootId }));
      expect(screen.queryAllByTestId('mirror-clarify')).toHaveLength(rootId ? 0 : 1);
      cleanup();
    }
  });
  it('behind the other tab it marks nothing as read', async () => {
    await show(mirror(), { visible: false });
    expect(h.read).toHaveBeenCalledWith(false);
    expect(h.read).not.toHaveBeenCalledWith(true);
  });
});

describe('D57: the open thread is kept', () => {
  const setup = () => renderHook(({ chatOpen }) => ({ ...useCallMirror({ chatOpen, openPanel: h.press }), go: useNavigate(), search: useLocation().search }), { initialProps: { chatOpen: true }, wrapper: ({ children }) => wrap(children) });
  const clarified = async () => {
    const view = setup();
    await act(async () => { await view.result.current.go(`${CHAT}?clarify=root-1`); });
    expect(view.result.current.mirror.rootId).toBe('root-1');
    expect(view.result.current.tab).toBe('mirror');
    return view;
  };
  it('through the other tab, and through closing the panel, which takes ?clarify= out of the address', async () => {
    const view = await clarified();
    act(() => view.result.current.setTab('chat'));
    expect(view.result.current.mirror.rootId).toBe('root-1');
    act(() => view.result.current.setTab('mirror'));
    await act(async () => { view.rerender({ chatOpen: false }); });
    expect(view.result.current.search).toBe('');
    await act(async () => { view.rerender({ chatOpen: true }); });
    expect(view.result.current.mirror.rootId).toBe('root-1');
    expect(view.result.current.tab).toBe('mirror');
  });
  it('its own way back, and the browser\'s Back, lead to the list', async () => {
    const own = await clarified();
    await act(async () => { own.result.current.mirror.back(); });
    expect(own.result.current.mirror.rootId).toBeNull();
    expect(own.result.current.search).toBe('');
    expect(own.result.current.tab).toBe('mirror');
    cleanup();
    const browser = await clarified();
    await act(async () => { await browser.result.current.go(-1); });
    expect(browser.result.current.mirror.rootId).toBeNull();
  });
  it('a thread opened from the list is not closed by an address that never named it', async () => {
    const view = await clarified();
    act(() => view.result.current.mirror.open('old-1'));
    await act(async () => { await view.result.current.go(-1); });
    expect(view.result.current.mirror.rootId).toBe('old-1');
  });
});

describe('D57: which tab the panel opens on', () => {
  const press = (unread: boolean, { chatOpen = false, covering = false } = {}) => {
    const uncover = vi.fn();
    const setTab = vi.fn();
    const game = { round: { rootId: null }, openRoundThreadId: null, activeThreadId: null, listening: { rounds: [] }, openThreadInCall: vi.fn(), showChat: vi.fn(), closeSheet: vi.fn() };
    const { result } = renderHook(() => useCallChat({ game: game as never, chatOpen, isDesktop: true, panels: { covering, uncover } as never, mirror: { tab: 'mirror', setTab }, root: { current: null }, unread }));
    act(() => result.current.press());
    expect(uncover).toHaveBeenCalledTimes(covering ? 1 : 0);
    expect(game.showChat).toHaveBeenCalledTimes(chatOpen ? 0 : 1);
    expect(game.closeSheet).not.toHaveBeenCalled();
    return setTab;
  };
  it('the one it was left on; with the dot on the Chat button, the meeting chat', () => {
    expect(press(false)).not.toHaveBeenCalled();
    expect(press(true)).toHaveBeenCalledWith('chat');
  });
  it('the same when People or Record stands over it', () => {
    expect(press(false, { chatOpen: true, covering: true })).not.toHaveBeenCalled();
    expect(press(true, { chatOpen: true, covering: true })).toHaveBeenCalledWith('chat');
  });
});
