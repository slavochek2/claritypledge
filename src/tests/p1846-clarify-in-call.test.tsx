/**
 * @file p1846-clarify-in-call.test.tsx
 * @description P1846: every Clarify press in a call shows the Mirror or shows a message. The server made the draft each time, but:
 * 1. under 1024 px a second press on the same recording opened nothing (same thread, same address, the press was not counted);
 * 2. after New meeting the call screen had opened over the page before the meeting's own chat, so it ignored every Clarify;
 * 3. a press while a draft was being made only said so (now it opens that draft);
 * and a press whose answer came after the page moved, or the button went, said nothing.
 * The real hook, the real call screen and the real Mirror wiring run; the call, the capture and the server's answers are stand-ins.
 */
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useEffect, useState } from 'react';
import { MemoryRouter, useLocation, useNavigate, type Location, type NavigateFunction } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ChatSummary } from '@/app/data/chat-service';
import type { CallContextValue } from '@/app/contexts/call-context';
import type { RoomCaptureContextValue } from '@/app/contexts/room-capture-context';

const h = vi.hoisted(() => ({
  ctx: { value: null as unknown },
  desktop: { value: true },
  nav: { current: null as NavigateFunction | null },
  start: vi.fn(),
  startChat: vi.fn(),
  startMessage: vi.fn(),
  active: vi.fn(),
  invoke: vi.fn(async () => ({ ok: true })),
  toast: Object.assign(vi.fn(), { error: vi.fn(), success: vi.fn() }),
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
vi.mock('sonner', () => ({ toast: h.toast }));
vi.mock('@/app/data/clarify-service', async (importActual) => ({
  ...(await importActual<typeof import('@/app/data/clarify-service')>()),
  startRecordingClarify: h.start,
  startClarifyChat: h.startChat,
  startClarify: h.startMessage,
  getActiveClarifyThread: h.active,
  invokeClarifyDraft: h.invoke,
}));
// The call's chat tabs and its Clarify button read the draft availability too (P1857 D12, D16).
vi.mock('@/app/pages/chat/use-clarify-availability', () => ({ useClarifyAvailable: () => true, useClarifyDraftAvailability: () => true }));
vi.mock('@/app/pages/chat/ChatTranscribe', () => ({ ChatTranscribeAction: () => null }));
vi.mock('@/app/pages/chat/ConversationPane', () => ({ ConversationPane: () => <div data-testid="call-chat-pane" /> }));
vi.mock('@/app/pages/chat/ThreadPanel', () => ({ ThreadPanel: ({ rootId }: { rootId: string }) => <div data-testid="mirror-thread" data-root={rootId} /> }));
vi.mock('@/app/pages/chat/chat-hooks', async (importActual) => ({
  ...(await importActual<typeof import('@/app/pages/chat/chat-hooks')>()),
  useBack: () => () => {},
  useFinishLeave: () => {},
}));

import { CallScreen } from '@/app/components/calls/CallScreen';
import { resetCallEndNotices } from '@/app/contexts/use-call-end-notices';
import { clearCallPanelMemory } from '@/app/components/calls/call-panel-memory';
import { useClarifyChat } from '@/app/pages/chat/use-clarify-chat';
import { useMessageActions } from '@/app/pages/chat/use-message-actions';
import { useClarifyRecording } from '@/app/pages/chat/use-clarify-recording';
import { pressClarify } from '@/app/pages/chat/clarify-press';
import { resetClarifyRuns } from '@/app/pages/chat/clarify-run';
import { CLARIFY_BUSY_TOAST, CLARIFY_FAILED_TOAST } from '@/app/pages/chat/clarify-copy';
import { ChatContext, type ChatContextValue } from '@/app/pages/chat/chat-state';
import { chatPath } from '@/app/pages/chat/chat-view-model';
import { fakeCall, fakeCtx } from './helpers/p1711-call-fakes';

const dm = { conversationId: 'c1', kind: 'dm', other: { name: 'Alex' }, unreadCount: 0 } as unknown as ChatSummary;
const mirror = { conversationId: 'm1', kind: 'mirror', unreadCount: 0 } as unknown as ChatSummary;
const remote = { identity: 'o', name: 'Alex', isLocal: false, isSpeaking: false, micMuted: false, video: null };
const CHAT = chatPath('c1');
const started = (root = 'root1') => ({ status: 'started', draftId: `d-${root}`, threadRootId: root, mirrorConversationId: 'm1' });

let setOpen: (open: boolean) => void = () => {};

/** The call screen really opens and closes; the buttons live as long as the page. */
function App({ openAtFirst }: { openAtFirst: boolean }) {
  const [open, setScreen] = useState(openAtFirst);
  setOpen = setScreen;
  h.ctx.value = fakeCtx({
    conversationId: 'c1', lastConversationId: 'c1', screenOpen: open, setScreenOpen: setScreen,
    call: fakeCall({ status: 'in-call', tiles: [remote] as never }),
  });
  const { press } = useClarifyRecording('room1', 'c1');
  const clarifyChat = useClarifyChat();
  const { actions } = useMessageActions({ summary: dm, conv: { remove: vi.fn() } as never, onReply: vi.fn() });
  const navigate = useNavigate();
  const { pathname, search } = useLocation();
  useEffect(() => { h.nav.current = navigate; }, [navigate]);
  return (
    <>
      <button type="button" data-testid="press" onClick={press} />
      <button type="button" data-testid="press-chat" onClick={() => clarifyChat('c1')} />
      <button type="button" data-testid="press-message" onClick={() => actions.onClarify?.({ id: 'msg1' } as never)} />
      <output data-testid="where">{pathname + search}</output>
      <output data-testid="open">{String(open)}</output>
      <CallScreen />
    </>
  );
}
const setup = (at: string, { openAtFirst = true } = {}) => render(
  <ChatContext.Provider value={{ chats: [dm, mirror], authors: {}, setManualUnread: vi.fn(), refresh: vi.fn(), goToChat: vi.fn() } as unknown as ChatContextValue}>
    <MemoryRouter initialEntries={[at]}><App openAtFirst={openAtFirst} /></MemoryRouter>
  </ChatContext.Provider>,
);
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 20)); });
const press = async (id = 'press') => {
  await act(async () => { fireEvent.click(screen.getByTestId(id)); });
  await settle();
};
/** The chat sheet's first tab: the Mirror is hidden while ?clarify= stays in the address (P1857 D12). */
const showMeetingChat = () => act(async () => { fireEvent.click(screen.getByTestId('call-tab-chat')); });
const callOpen = () => screen.getByTestId('open').textContent === 'true';
const where = () => screen.getByTestId('where').textContent;
// P1857 D57: behind the other tab the Mirror stays mounted but hidden, so "shown" means mounted and not under a .hidden ancestor.
const mirrorRoot = () => {
  const el = screen.queryByTestId('mirror-thread');
  return el && !el.closest('.hidden') ? el.dataset.root ?? null : null;
};
/** New meeting: the call screen opens over the page the person is on, then the meeting's own chat arrives under it (P1820). */
const newMeeting = async () => {
  setup('/chats', { openAtFirst: false });
  await act(async () => setOpen(true));
  await act(async () => { h.nav.current?.(CHAT); });
  expect(callOpen()).toBe(true);
};

beforeEach(() => {
  cleanup();
  vi.clearAllMocks();
  resetCallEndNotices();
  clearCallPanelMemory();
  resetClarifyRuns();
  h.desktop.value = true;
  h.start.mockImplementation(async () => started());
  h.startChat.mockImplementation(async () => started());
  h.startMessage.mockImplementation(async () => started());
  h.active.mockResolvedValue(null);
});

describe('P1846 case 1: pressing again after returning to the call', () => {
  // P1857 D12: on a phone the Mirror is the chat sheet's second tab over the call, so the call never shrinks for it.
  it('narrow: the second press shows the Mirror again, in the sheet over the call', async () => {
    h.desktop.value = false;
    setup(CHAT);
    await press();
    expect(where()).toBe(`${CHAT}?clarify=root1`);
    expect(mirrorRoot()).toBe('root1');
    expect(callOpen()).toBe(true);
    await showMeetingChat(); // ?clarify= is still in the address, so a second press changes nothing there
    expect(mirrorRoot()).toBeNull();
    await press();
    expect(mirrorRoot()).toBe('root1');
    expect(callOpen()).toBe(true);
  });

  it('narrow: the same from Clarify on the whole chat', async () => {
    h.desktop.value = false;
    setup(CHAT);
    await press('press-chat');
    expect(mirrorRoot()).toBe('root1');
    await showMeetingChat();
    expect(mirrorRoot()).toBeNull();
    await press('press-chat');
    expect(mirrorRoot()).toBe('root1');
    expect(callOpen()).toBe(true);
  });

  it('control (wide): the same steps show the Mirror in the side panel with the call up', async () => {
    setup(CHAT);
    await press();
    expect(mirrorRoot()).toBe('root1');
    await act(async () => setOpen(false));
    await act(async () => setOpen(true));
    await press();
    expect(mirrorRoot()).toBe('root1');
    expect(callOpen()).toBe(true);
  });

  it('control (narrow): returning to the call without pressing keeps it open', async () => {
    h.desktop.value = false;
    setup(CHAT);
    await press();
    await act(async () => setOpen(true));
    await settle();
    expect(callOpen()).toBe(true);
  });
});

describe('P1846: Clarify on a message in the call', () => {
  it('narrow: pressed again after the meeting chat tab was shown, it shows the Mirror again', async () => {
    h.desktop.value = false;
    setup(CHAT);
    await press('press-message');
    expect(where()).toBe(`${CHAT}?clarify=root1`);
    expect(mirrorRoot()).toBe('root1');
    await showMeetingChat();
    expect(mirrorRoot()).toBeNull();
    await press('press-message');
    expect(mirrorRoot()).toBe('root1');
    expect(callOpen()).toBe(true);
  });

  // P1857 D12: the page under the call stays at every width, and the chat sheet shows the Mirror.
  it('narrow, over a page that cannot show the Mirror: the page stays and the sheet over the call shows it', async () => {
    h.desktop.value = false;
    setup('/events');
    await press('press-message');
    expect(where()).toBe('/events?clarify=root1');
    expect(mirrorRoot()).toBe('root1');
    expect(callOpen()).toBe(true);
  });

  it('control (wide): the page under the call stays and the side panel shows the Mirror', async () => {
    setup('/events');
    await press('press-message');
    expect(where()).toBe('/events?clarify=root1');
    expect(mirrorRoot()).toBe('root1');
    expect(callOpen()).toBe(true);
  });
});

describe('P1846: a wide call opened over another page', () => {
  // P1857 D12: a Clarify pressed while the call is up never leaves it, over any page.
  it('the recording Clarify keeps the page and the call, and the Mirror shows in the call\'s chat', async () => {
    setup('/events');
    await press();
    expect(where()).toBe('/events?clarify=root1');
    expect(mirrorRoot()).toBe('root1');
    expect(callOpen()).toBe(true);
  });

  it('going back to a chat page that still names a Clarify shrinks the call and opens no Mirror over it', async () => {
    setup('/events');
    await act(async () => { h.nav.current?.(`${CHAT}?clarify=old`); });
    await settle();
    expect(callOpen()).toBe(false);
    expect(mirrorRoot()).toBeNull();
  });
});

describe('P1846 case 2: a call started by New meeting', () => {
  it('wide: Clarify shows the Mirror in the side panel, and the call stays up', async () => {
    await newMeeting();
    await press();
    expect(mirrorRoot()).toBe('root1');
    expect(callOpen()).toBe(true);
  });

  it('narrow: Clarify shows the Mirror in the sheet over the call; pressed again after returning, it does so again', async () => {
    h.desktop.value = false;
    await newMeeting();
    await press();
    expect(where()).toBe(`${CHAT}?clarify=root1`);
    expect(mirrorRoot()).toBe('root1');
    expect(callOpen()).toBe(true);
    await showMeetingChat();
    expect(mirrorRoot()).toBeNull();
    await press();
    expect(mirrorRoot()).toBe('root1');
    expect(callOpen()).toBe(true);
  });
});

describe('P1846 case 3: pressing while a draft is being made opens that draft', () => {
  beforeEach(() => {
    h.start.mockResolvedValue({ status: 'busy' });
    h.startChat.mockResolvedValue({ status: 'busy' });
    h.startMessage.mockResolvedValue({ status: 'busy' });
    h.active.mockResolvedValue('root-busy');
  });

  it.each(['press', 'press-message'])('wide (%s): the side panel shows the draft being made, and no second run starts', async (id) => {
    setup(CHAT);
    await press(id);
    expect(mirrorRoot()).toBe('root-busy');
    expect(h.toast).not.toHaveBeenCalled();
    expect(h.invoke).not.toHaveBeenCalled();
  });

  it.each(['press', 'press-chat', 'press-message'])('narrow (%s): the sheet over the call shows the draft being made, and the call stays up', async (id) => {
    h.desktop.value = false;
    setup(CHAT);
    await press(id);
    expect(where()).toBe(`${CHAT}?clarify=root-busy`);
    expect(mirrorRoot()).toBe('root-busy');
    expect(callOpen()).toBe(true);
  });

  it.each([
    ['it has just finished', () => h.active.mockResolvedValue(null)],
    ['it cannot be read', () => h.active.mockRejectedValue(new Error('offline'))],
  ])('when %s, the press says a draft is being made', async (_name, arrange) => {
    arrange();
    setup(CHAT);
    await press();
    expect(h.toast).toHaveBeenCalledWith(CLARIFY_BUSY_TOAST);
    expect(where()).toBe(CHAT);
  });
});

describe('P1846: a press that can no longer show the Mirror says so', () => {
  const answer = async (over: { alive?: boolean; at?: string; run?: boolean; status?: 'started' | 'busy' }) => {
    const navigate = vi.fn();
    h.active.mockResolvedValue('root-busy');
    pressClarify({
      start: async () => (over.status === 'busy' ? { status: 'busy' } : { ...started(), status: 'started', ...(over.run === false ? { draftId: null } : {}) }),
      navigate: navigate as unknown as NavigateFunction,
      here: () => ({ pathname: over.at ?? '/chats', search: '', state: null }) as Location,
      alive: () => over.alive ?? true,
      startedAt: '/chats', openOn: '/chats', run: over.run ?? true,
    });
    await settle();
    return navigate;
  };

  it.each([
    ['the page moved', { at: '/events' }],
    ['the button unmounted', { alive: false }],
    ['the page moved while another draft was being made', { at: '/events', status: 'busy' as const }],
  ])('%s: the person is told a draft is being made', async (_name, over) => {
    const navigate = await answer(over);
    expect(navigate).not.toHaveBeenCalled();
    expect(h.toast).toHaveBeenCalledWith(CLARIFY_BUSY_TOAST);
  });

  it('New point (no draft is made): the person is told it did not open', async () => {
    const navigate = await answer({ at: '/events', run: false });
    expect(navigate).not.toHaveBeenCalled();
    expect(h.toast.error).toHaveBeenCalledWith(CLARIFY_FAILED_TOAST);
  });

  it('the draft still runs when the page moved', async () => {
    await answer({ at: '/events' });
    expect(h.invoke).toHaveBeenCalled();
  });

  it('control: a press that shows the Mirror shows no message', async () => {
    const navigate = await answer({});
    expect(navigate).toHaveBeenCalled();
    expect(h.toast).not.toHaveBeenCalled();
    expect(h.toast.error).not.toHaveBeenCalled();
  });
});
