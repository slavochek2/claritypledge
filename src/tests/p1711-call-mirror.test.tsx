/**
 * P1711 (founder): "when in the call, I cannot chat to my mirror agent ... if I click on new point or clarify ... switch to
 * the chat with mirror agent and then I can close that one and have a chat with my meeting participants".
 * Clarify (the recording banner's, a message's) and New point open the Mirror by adding ?clarify= to the call's own chat
 * address. The path stays, so the call screen used to stay up over the Mirror it had just opened.
 * - desktop: the call's side panel opens on the Mirror's thread; the Mirror's × brings the call's chat back;
 * - phone: the chat sheet over the call opens on the Mirror tab, and the call stays up (P1857 D12);
 * - only a Clarify asked for while the screen is up acts (a screen opened over an address that names one does not
 *   open the Mirror itself), and only over the call's own chat with a Mirror to show it in.
 * The call context, the capture, the chat pane, the thread panel and the media query are stand-ins.
 */
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { useEffect } from 'react';
import { MemoryRouter, useLocation, useNavigate, type NavigateFunction } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ChatSummary } from '@/app/data/chat-service';
import type { CallContextValue } from '@/app/contexts/call-context';
import type { RoomCaptureContextValue } from '@/app/contexts/room-capture-context';

const h = vi.hoisted(() => ({
  ctx: { value: null as unknown },
  desktop: { value: true },
  nav: { current: null as NavigateFunction | null },
  throwThread: { value: false },
}));
vi.mock('@/app/contexts/call-context', async (importActual) => ({
  ...(await importActual<typeof import('@/app/contexts/call-context')>()),
  useRoomCall: () => h.ctx.value as CallContextValue | null,
}));
vi.mock('@/app/contexts/room-capture-context', async (importActual) => ({
  ...(await importActual<typeof import('@/app/contexts/room-capture-context')>()),
  useRoomCapture: () => ({ phase: 'idle', roomId: null, conversationId: null, eventId: null, barVisible: false, endMyCapture: vi.fn() }) as unknown as RoomCaptureContextValue,
}));
vi.mock('@/app/hooks/use-media-query', async (importActual) => ({
  ...(await importActual<typeof import('@/app/hooks/use-media-query')>()),
  useMediaQuery: () => h.desktop.value,
}));
vi.mock('sonner', () => ({ toast: Object.assign(vi.fn(), { error: vi.fn(), success: vi.fn() }) }));
vi.mock('@/app/pages/chat/ChatTranscribe', () => ({ ChatTranscribeAction: () => null }));
vi.mock('@/app/pages/chat/ConversationPane', () => ({
  ConversationPane: ({ conversationId }: { conversationId: string }) => <div data-testid="call-chat-pane">{conversationId}</div>,
}));
vi.mock('@/app/pages/chat/ThreadPanel', () => ({
  ThreadPanel: ({ summary, rootId, onClose }: { summary: ChatSummary; rootId: string; onClose: () => void }) => {
    if (h.throwThread.value) throw new Error('thread failed');
    return (
      <div data-testid="mirror-thread" data-kind={summary.kind} data-root={rootId}>
        <button type="button" onClick={onClose}>Close Mirror</button>
      </div>
    );
  },
}));
vi.mock('@/app/pages/chat/chat-hooks', async (importActual) => ({
  ...(await importActual<typeof import('@/app/pages/chat/chat-hooks')>()),
  useBack: () => () => {},
  useFinishLeave: () => {},
}));

import { CallScreen } from '@/app/components/calls/CallScreen';
import { askCallMirror } from '@/app/components/calls/use-call-mirror';
import { resetCallEndNotices } from '@/app/contexts/use-call-end-notices';
import { ChatContext, type ChatContextValue } from '@/app/pages/chat/chat-state';
import { chatPath } from '@/app/pages/chat/chat-view-model';
import { parseChatRoute } from '@/app/pages/chat/chat-route';
import { useSidePanels } from '@/app/pages/chat/use-chat-home';
import { CALL_SCREEN_COPY } from '@/app/pages/chat/call/call-screen-copy';
import { fakeCall, fakeCtx } from './helpers/p1711-call-fakes';

const dm = { conversationId: 'c1', kind: 'dm', other: { name: 'Alex' }, unreadCount: 0 } as unknown as ChatSummary;
const mirror = { conversationId: 'm1', kind: 'mirror', unreadCount: 0 } as unknown as ChatSummary;
const remote = { identity: 'o', name: 'Alex', isLocal: false, isSpeaking: false, micMuted: false, video: null };
const connected = () => fakeCtx({ conversationId: 'c1', screenOpen: true, call: fakeCall({ status: 'in-call', tiles: [remote] as never }) });
const CHAT = chatPath('c1');

function Nav() {
  const navigate = useNavigate();
  useEffect(() => { h.nav.current = navigate; }, [navigate]);
  return null;
}
function Where() {
  const { pathname, search } = useLocation();
  return <output data-testid="where">{`${pathname}${search}`}</output>;
}
const setup = (at: string = CHAT, chats: ChatSummary[] = [dm, mirror]) => render(
  <ChatContext.Provider value={{ chats, goToChat: vi.fn() } as unknown as ChatContextValue}>
    <MemoryRouter initialEntries={[at]}><Nav /><Where /><CallScreen /></MemoryRouter>
  </ChatContext.Provider>,
);
const go = async (to: string) => {
  await act(async () => { h.nav.current?.(to); });
};
const minimised = () => (h.ctx.value as CallContextValue).setScreenOpen as ReturnType<typeof vi.fn>;

beforeEach(() => {
  h.ctx.value = connected();
  h.desktop.value = true;
  h.throwThread.value = false;
  resetCallEndNotices();
});

describe('P1711 in-call Clarify and New point: the Mirror opens with the call up (founder)', () => {
  it('desktop: a Clarify over the call\'s chat opens the call\'s panel on the Mirror\'s thread; the call stays up', async () => {
    setup();
    expect(screen.queryByTestId('call-chat-panel')).toBeNull();
    await go(`${CHAT}?clarify=root1`);
    const thread = await screen.findByTestId('mirror-thread');
    expect(thread.dataset.kind).toBe('mirror');
    expect(thread.dataset.root).toBe('root1');
    expect(screen.getByTestId('call-screen')).toBeTruthy();
    expect(minimised()).not.toHaveBeenCalledWith(false);
  });

  it('desktop: the Mirror\'s × removes ?clarify= and the panel is the call\'s chat again', async () => {
    setup();
    await go(`${CHAT}?clarify=root1`);
    const close = await screen.findByRole('button', { name: 'Close Mirror' });
    await act(async () => { fireEvent.click(close); });
    expect(screen.getByTestId('where').textContent).toBe(CHAT);
    expect(await screen.findByTestId('call-chat-pane')).toBeTruthy();
    expect(screen.queryByTestId('mirror-thread')).toBeNull();
    expect(screen.getByTestId('call-chat-panel')).toBeTruthy();
  });

  // Test changed (review round 109, Gemini 1 and 5): the call screen now owns Escape while it is up, so the test asserts the
  // Mirror really closes, not only that the call stayed up.
  it('desktop: Escape while the panel shows the Mirror closes the Mirror and keeps the call up', async () => {
    setup();
    await go(`${CHAT}?clarify=root1`);
    await screen.findByTestId('mirror-thread');
    await act(async () => { fireEvent.keyDown(window, { key: 'Escape' }); });
    expect(screen.getByTestId('where').textContent).toBe(CHAT);
    expect(await screen.findByTestId('call-chat-pane')).toBeTruthy();
    expect(minimised()).not.toHaveBeenCalledWith(false);
  });

  // New (review round 109, Gemini 3): the focused × goes with the Mirror; focus must stay in the screen.
  it('desktop: closing the Mirror in the panel puts focus on the panel', async () => {
    setup();
    await go(`${CHAT}?clarify=root1`);
    const close = await screen.findByRole('button', { name: 'Close Mirror' });
    close.focus();
    await act(async () => { fireEvent.click(close); });
    await screen.findByTestId('call-chat-pane');
    expect(document.activeElement).toBe(screen.getByTestId('call-chat-panel'));
  });

  // New (review round 110, Gemini 2): the Mirror closed from outside the panel (Back) leaves focus where it was.
  it('control: the Mirror closed by Back while a call control has focus leaves focus on that control', async () => {
    setup();
    await go(`${CHAT}?clarify=root1`);
    await screen.findByTestId('mirror-thread');
    const control = screen.getByTestId('call-minimise');
    control.focus();
    await go(CHAT);
    await screen.findByTestId('call-chat-pane');
    expect(document.activeElement).toBe(control);
  });

  // New (review round 109, Gemini 5 and round 108, Gemini 6): a Mirror thread that failed must not leave the chat failed.
  it('desktop: a Mirror thread that failed to load, once closed, leaves the call\'s chat showing', async () => {
    h.throwThread.value = true;
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => {});
    setup();
    await go(`${CHAT}?clarify=root1`);
    await screen.findByText(CALL_SCREEN_COPY.chatNotLoaded);
    await act(async () => { fireEvent.keyDown(window, { key: 'Escape' }); });
    expect(await screen.findByTestId('call-chat-pane')).toBeTruthy();
    quiet.mockRestore();
  });

  it('control: Escape with the call\'s own chat in the panel minimises the call, as before', async () => {
    setup();
    fireEvent.click(await screen.findByTestId('call-chat'));
    await screen.findByTestId('call-chat-pane');
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(minimised()).toHaveBeenCalledWith(false);
  });

  // P1857 D12: opening chat or Clarify never leaves the call; on a phone the Mirror is the chat sheet's second tab.
  it('phone: a Clarify over the call\'s chat opens the Mirror in the chat sheet over the call; the call stays up', async () => {
    h.desktop.value = false;
    setup();
    await go(`${CHAT}?clarify=root1`);
    const sheet = await screen.findByTestId('call-mobile-drawer');
    const thread = await within(sheet).findByTestId('mirror-thread');
    expect(thread.dataset.root).toBe('root1');
    expect(within(sheet).getByTestId('call-tab-mirror').getAttribute('aria-selected')).toBe('true');
    expect(screen.getByTestId('call-screen')).toBeTruthy();
    expect(minimised()).not.toHaveBeenCalledWith(false);
  });

  it('control (phone): a screen opened over an address already naming a Clarify does not minimise itself', async () => {
    h.desktop.value = false;
    setup(`${CHAT}?clarify=root1`);
    await screen.findByTestId('call-screen');
    expect(minimised()).not.toHaveBeenCalled();
  });

  it('control (desktop): such a screen does not open its panel by itself; Chat opens it on the Mirror', async () => {
    setup(`${CHAT}?clarify=root1`);
    await screen.findByTestId('call-screen');
    expect(screen.queryByTestId('call-chat-panel')).toBeNull();
    fireEvent.click(screen.getByTestId('call-chat'));
    expect(await screen.findByTestId('mirror-thread')).toBeTruthy();
  });

  it('control: with no Mirror chat to show it in, a Clarify changes nothing on the call screen', async () => {
    h.desktop.value = false;
    setup(CHAT, [dm]);
    await go(`${CHAT}?clarify=root1`);
    expect(minimised()).not.toHaveBeenCalled();
  });

  // New (review round 108, Gemini 4): left in the address, Chat would reopen on the Mirror and the same Clarify would do nothing.
  // P1857 D57: the Mirror's open thread is kept when the panel closes, and the panel reopens on the tab it was left on.
  it('desktop: the call\'s Chat closing the panel over the Mirror removes ?clarify=; Chat then reopens on the Mirror, thread kept', async () => {
    setup();
    await go(`${CHAT}?clarify=root1`);
    await screen.findByTestId('mirror-thread');
    await act(async () => { fireEvent.click(screen.getByTestId('call-chat')); });
    expect(screen.getByTestId('where').textContent).toBe(CHAT);
    expect(screen.queryByTestId('call-chat-panel')).toBeNull();
    fireEvent.click(screen.getByTestId('call-chat'));
    const thread = await screen.findByTestId('mirror-thread');
    expect(thread.closest('.hidden')).toBeNull();
    expect(screen.getByTestId('where').textContent).toBe(CHAT);
    // The call's chat is behind the Mirror tab: mounted at most, never shown.
    const pane = screen.queryByTestId('call-chat-pane');
    expect(pane === null || pane.closest('.hidden') !== null).toBe(true);
  });

  it('desktop: after that, the same Clarify pressed again opens the Mirror again', async () => {
    setup();
    await go(`${CHAT}?clarify=root1`);
    await screen.findByTestId('mirror-thread');
    await act(async () => { fireEvent.click(screen.getByTestId('call-chat')); });
    await go(`${CHAT}?clarify=root1`);
    expect(await screen.findByTestId('mirror-thread')).toBeTruthy();
  });

  // P1857 D12: the panel goes below desktop width and becomes the phone's sheet; the Mirror stays in it and the call stays up.
  it('a window narrowed past desktop while the Mirror shows keeps the Mirror in the chat sheet and the call up', async () => {
    const view = setup();
    await go(`${CHAT}?clarify=root1`);
    await screen.findByTestId('mirror-thread');
    h.desktop.value = false;
    view.rerender(
      <ChatContext.Provider value={{ chats: [dm, mirror], goToChat: vi.fn() } as unknown as ChatContextValue}>
        <MemoryRouter initialEntries={[`${CHAT}?clarify=root1`]}><Nav /><Where /><CallScreen /></MemoryRouter>
      </ChatContext.Provider>,
    );
    const sheet = await screen.findByTestId('call-mobile-drawer');
    expect((await within(sheet).findByTestId('mirror-thread')).dataset.root).toBe('root1');
    expect(minimised()).not.toHaveBeenCalledWith(false);
  });

  // New (review round 109, Gemini 2): with the panel closed nothing in the call showed the Mirror, so nothing is hidden.
  it('control: narrowing past desktop with the panel closed does not minimise the call', async () => {
    const view = setup(`${CHAT}?clarify=root1`);
    await screen.findByTestId('call-screen');
    h.desktop.value = false;
    view.rerender(
      <ChatContext.Provider value={{ chats: [dm, mirror], goToChat: vi.fn() } as unknown as ChatContextValue}>
        <MemoryRouter initialEntries={[`${CHAT}?clarify=root1`]}><Nav /><Where /><CallScreen /></MemoryRouter>
      </ChatContext.Provider>,
    );
    await act(async () => {});
    expect(minimised()).not.toHaveBeenCalled();
  });

  // New (review round 108, Gemini 7): the chats list arriving after the screen opened is not a new Clarify.
  it('control (phone): a screen opened over a Clarify before the chats list loaded does not minimise when it arrives', async () => {
    h.desktop.value = false;
    const tree = (chats: ChatSummary[]) => (
      <ChatContext.Provider value={{ chats, goToChat: vi.fn() } as unknown as ChatContextValue}>
        <MemoryRouter initialEntries={[`${CHAT}?clarify=root1`]}><CallScreen /></MemoryRouter>
      </ChatContext.Provider>
    );
    const view = render(tree([]));
    await screen.findByTestId('call-screen');
    view.rerender(tree([dm, mirror]));
    await act(async () => {});
    expect(minimised()).not.toHaveBeenCalled();
  });

  // New (review round 111, Gemini 1): the first Clarify creates the Mirror chat, so it can be asked for before the Mirror is in
  // the chats list; it waits for it instead of being used up.
  const lateMirror = (chats: ChatSummary[]) => (
    <ChatContext.Provider value={{ chats, goToChat: vi.fn() } as unknown as ChatContextValue}>
      <MemoryRouter initialEntries={[CHAT]}><Nav /><Where /><CallScreen /></MemoryRouter>
    </ChatContext.Provider>
  );
  it('desktop: a Clarify asked for before the Mirror is in the chats list opens the panel on it once it arrives', async () => {
    const view = render(lateMirror([dm]));
    await screen.findByTestId('call-screen');
    await go(`${CHAT}?clarify=root1`);
    expect(screen.queryByTestId('mirror-thread')).toBeNull();
    view.rerender(lateMirror([dm, mirror]));
    expect((await screen.findByTestId('mirror-thread')).dataset.root).toBe('root1');
  });
  // New (review round 112, Gemini 2 and 4): closing the panel while the Clarify waits cancels it.
  it('desktop: the panel closed while a Clarify waits for its Mirror stays closed when the Mirror arrives, and ?clarify= goes', async () => {
    const view = render(lateMirror([dm]));
    await act(async () => { fireEvent.click(screen.getByTestId('call-chat')); });
    expect(screen.getByTestId('call-chat-panel')).toBeTruthy();
    await go(`${CHAT}?clarify=root1`);
    await act(async () => { fireEvent.click(screen.getByTestId('call-chat')); });
    expect(screen.queryByTestId('call-chat-panel')).toBeNull();
    expect(screen.getByTestId('where').textContent).toBe(CHAT);
    view.rerender(lateMirror([dm, mirror]));
    await act(async () => {});
    expect(screen.queryByTestId('call-chat-panel')).toBeNull();
    expect(screen.queryByTestId('mirror-thread')).toBeNull();
  });
  // P1857 D12: on a phone the late Mirror opens in the chat sheet over the call, which never minimises.
  it('phone: a Clarify asked for before the Mirror is in the chats list opens the chat sheet on it once it arrives', async () => {
    h.desktop.value = false;
    const view = render(lateMirror([dm]));
    await screen.findByTestId('call-screen');
    await go(`${CHAT}?clarify=root1`);
    expect(screen.queryByTestId('mirror-thread')).toBeNull();
    view.rerender(lateMirror([dm, mirror]));
    const sheet = await screen.findByTestId('call-mobile-drawer');
    expect((await within(sheet).findByTestId('mirror-thread')).dataset.root).toBe('root1');
    expect(minimised()).not.toHaveBeenCalled();
  });

  // New (founder UAT, 2026-11-28, two screenshots: "sometimes when I click on clarify in the top transcript banner ... I leave
  // the video call"). The banner's Clarify, pressed in the call screen on a wide window, keeps the page the screen is over.
  it('desktop: a screen over the chats list opens the Mirror in its panel when Clarify keeps that page; the call stays up', async () => {
    setup('/chats');
    await go('/chats?clarify=root1');
    expect((await screen.findByTestId('mirror-thread')).dataset.root).toBe('root1');
    expect(minimised()).not.toHaveBeenCalledWith(false);
  });

  it('desktop: the same recording Clarify pressed again, with the Mirror closed, opens it again (same address)', async () => {
    setup(`${CHAT}?clarify=root1`);
    expect(screen.queryByTestId('mirror-thread')).toBeNull();
    await act(async () => { askCallMirror(); });
    expect((await screen.findByTestId('mirror-thread')).dataset.root).toBe('root1');
    expect(minimised()).not.toHaveBeenCalledWith(false);
  });

  it('desktop: closing that Mirror keeps the call up and leaves the page as it was', async () => {
    setup('/chats');
    await go('/chats?clarify=root1');
    await act(async () => { fireEvent.click(await screen.findByRole('button', { name: 'Close Mirror' })); });
    expect(screen.getByTestId('where').textContent).toBe('/chats');
    expect(screen.getByTestId('call-screen')).toBeTruthy();
    expect(minimised()).not.toHaveBeenCalledWith(false);
  });

  it('control: a ?clarify= over another chat is not the call\'s; its path change minimises the call, as any navigation does', async () => {
    setup();
    await go(`${chatPath('c2')}?clarify=root1`);
    expect(minimised()).toHaveBeenCalledWith(false);
    expect(screen.queryByTestId('mirror-thread')).toBeNull();
  });
});

// New (review round 109, Gemini 1 and 5): the chat page's own Escape (closing its side panel) and the call screen's
// (minimising) are on document and window, so one press did both. Under the call screen only the screen's acts.
function SidePanels() {
  const { pathname, search } = useLocation();
  useSidePanels([dm, mirror], dm, parseChatRoute(pathname), search);
  return null;
}
const page = (withCall: boolean) => render(
  <ChatContext.Provider value={{ chats: [dm, mirror], goToChat: vi.fn() } as unknown as ChatContextValue}>
    <MemoryRouter initialEntries={[`${CHAT}?points=1`]}><Where /><SidePanels />{withCall && <CallScreen />}</MemoryRouter>
  </ChatContext.Provider>,
);

describe('P1711 one Escape, one action, with the chat page under the call screen (review round 109, Gemini 1)', () => {
  it('Escape with the chat page\'s points panel open under the call screen minimises the call and leaves the panel', async () => {
    page(true);
    await act(async () => { fireEvent.keyDown(document, { key: 'Escape' }); });
    expect(minimised()).toHaveBeenCalledWith(false);
    expect(screen.getByTestId('where').textContent).toBe(`${CHAT}?points=1`);
  });

  it('control: with no call screen up, the same Escape closes the points panel', async () => {
    page(false);
    await act(async () => { fireEvent.keyDown(document, { key: 'Escape' }); });
    expect(screen.getByTestId('where').textContent).toBe(CHAT);
  });
});
