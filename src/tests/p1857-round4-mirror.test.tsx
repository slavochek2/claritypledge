/**
 * P1857 round 4, D57: "Your Mirror" in a call is the Mirror chat itself: every Clarify, the open one kept when the tab
 * or the panel changes, one way back, one Clarify button at a time, and nothing marked as read while it is not on screen.
 */
import { act, cleanup, fireEvent, render, renderHook, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { MemoryRouter, useLocation, useNavigate } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ChatSummary } from '@/app/data/chat-service';

const h = vi.hoisted(() => ({
  conv: { value: { status: 'ready', server: [], messages: [] as unknown[] } },
  read: vi.fn(),
  press: vi.fn(),
  thread: vi.fn(),
}));
vi.mock('@/app/contexts/call-context', async (importActual) => ({ ...(await importActual<typeof import('@/app/contexts/call-context')>()), useRoomCall: () => ({ conversationId: 'conv-1', lastConversationId: null }) }));
vi.mock('@/app/pages/chat/use-conversation', () => ({ useConversationMessages: () => h.conv.value }));
vi.mock('@/app/pages/chat/use-conversation-read', () => ({ useConversationRead: (_s: unknown, _c: unknown, visible: boolean) => h.read(visible) }));
vi.mock('@/app/pages/chat/mirror-state', async (importActual) => ({ ...(await importActual<typeof import('@/app/pages/chat/mirror-state')>()), useRestoreMirrorStatuses: () => undefined }));
vi.mock('@/app/pages/chat/ClarifyCountsScope', () => ({ ClarifyCountsScope: ({ children }: { children: ReactNode }) => <>{children}</> }));
vi.mock('@/app/pages/chat/use-message-actions', () => ({ useMessageActions: ({ onThread }: { onThread: unknown }) => ({ actions: { onThread }, dialogs: null }) }));
vi.mock('@/app/pages/chat/MessageList', () => ({
  MessageList: ({ conv, actions }: { conv: { messages: { id: string; threadRootId: string | null }[] }; actions: { onThread: (m: unknown) => void } }) => (
    <ul>{conv.messages.map((m) => <li key={m.id}><button type="button" data-testid={`open-${m.id}`} onClick={() => actions.onThread(m)}>{m.id}</button></li>)}</ul>
  ),
}));
vi.mock('@/app/pages/chat/ThreadPanel', () => ({ ThreadPanel: (p: { rootId: string }) => { h.thread(p); return <div data-testid="mirror-thread" data-root={p.rootId} />; } }));
vi.mock('@/app/pages/chat/use-clarify-availability', () => ({ useClarifyDraftAvailability: () => true, useClarifyAvailable: () => true }));
vi.mock('@/app/pages/chat/use-clarify-recording', () => ({ useClarifyRecording: () => ({ press: h.press, pending: false }) }));
vi.mock('@/app/contexts/room-capture-context', () => ({ useRoomCapture: () => ({ phase: 'capturing', roomId: 'room-1', conversationId: 'conv-1', eventId: null }) }));

import { MirrorTab } from '@/app/components/calls/room/MirrorTab';
import { useCallMirror, type CallMirror } from '@/app/components/calls/use-call-mirror';
import { useCallChat } from '@/app/components/calls/call-chat-panel-props';
import { ChatContext, type ChatContextValue } from '@/app/pages/chat/chat-state';
import { chatPath } from '@/app/pages/chat/chat-view-model';

const mirrorChat = { conversationId: 'mirror-1', kind: 'mirror', unreadCount: 0 } as unknown as ChatSummary;
const CHAT = chatPath('conv-1');
const wrap = (children: ReactNode) => (
  <ChatContext.Provider value={{ chats: [mirrorChat], userId: 'user-id-1', authors: {} } as unknown as ChatContextValue}><MemoryRouter initialEntries={[CHAT]}>{children}</MemoryRouter></ChatContext.Provider>
);
const ON = { on: true, starting: false, start: vi.fn() } as never;
const OFF = { on: false, starting: false, start: vi.fn() } as never;
const mirror = (over: Partial<CallMirror> = {}): CallMirror => ({ summary: mirrorChat, rootId: null, open: vi.fn(), back: vi.fn(), ...over });
const show = async (m: CallMirror, over: { transcribe?: never; visible?: boolean; trayHasClarify?: boolean } = {}) => {
  render(wrap(<MirrorTab mirror={m} transcribe={over.transcribe ?? ON} visible={over.visible ?? true} trayHasClarify={over.trayHasClarify ?? false} />));
  await act(async () => { await new Promise((r) => setTimeout(r, 30)); });
};

afterEach(cleanup);
beforeEach(() => { vi.clearAllMocks(); h.conv.value = { status: 'ready', server: [], messages: [{ id: 'old-1', threadRootId: null }, { id: 'reply-1', threadRootId: 'old-2' }] }; });

describe('D57: the tab', () => {
  it('no thread open: what Clarify does, above the list of every earlier one, with nothing to write in', async () => {
    await show(mirror());
    const intro = screen.getByTestId('mirror-intro');
    const list = screen.getByTestId('call-mirror-threads');
    expect(intro.compareDocumentPosition(list) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.queryByRole('textbox')).toBeNull();
    expect(screen.queryByTestId('mirror-thread')).toBeNull();
    expect(screen.queryByTestId('thread-back')).toBeNull();
  });
  it('a press opens that thread in this tab, also from a reply inside it', async () => {
    const m = mirror();
    await show(m);
    fireEvent.click(screen.getByTestId('open-old-1'));
    fireEvent.click(screen.getByTestId('open-reply-1'));
    expect(m.open).toHaveBeenNthCalledWith(1, 'old-1');
    expect(m.open).toHaveBeenNthCalledWith(2, 'old-2');
  });
  it('nobody transcribing: the list is there all the same, with the button that starts it', async () => {
    await show(mirror(), { transcribe: OFF });
    expect(screen.getByTestId('mirror-start-transcribing')).toHaveTextContent('Start AI transcription for everyone');
    expect(screen.getByTestId('call-mirror-threads')).toBeInTheDocument();
  });
  it('an open thread has one way back and draws no header of its own', async () => {
    const m = mirror({ rootId: 'old-1' });
    await show(m);
    expect(screen.getByTestId('mirror-thread').dataset.root).toBe('old-1');
    expect(h.thread.mock.calls[0]![0]).toMatchObject({ inCallPanel: { headless: true } });
    fireEvent.click(screen.getByTestId('thread-back'));
    expect(m.back).toHaveBeenCalledTimes(1);
  });
  it('"Only you see this" stands there once, on the list and on a thread', async () => {
    await show(mirror());
    expect(screen.getAllByText('Only you see this')).toHaveLength(1);
    cleanup();
    await show(mirror({ rootId: 'old-1' }));
    expect(screen.getAllByText('Only you see this')).toHaveLength(1);
  });
  it('one Clarify at a time: none here while the one above the tray is on screen, one otherwise', async () => {
    for (const rootId of [null, 'old-1']) {
      await show(mirror({ rootId }), { trayHasClarify: true });
      expect(screen.queryByTestId('mirror-clarify')).toBeNull();
      cleanup();
      await show(mirror({ rootId }));
      expect(screen.getAllByTestId('mirror-clarify')).toHaveLength(1);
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
