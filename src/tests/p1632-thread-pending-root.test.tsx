/**
 * P1632 decision 26: a thread the owner just started is a Clarify thread before its root message has been read. Until then the thread panel must not offer
 * the plain "Reply in thread" box: a fast typist's answer went out as an ordinary chat message (rpc send_chat_message), never reached clarify_message, so no
 * story was drafted and the guess run (not cancelled by a plain message) landed after it. Found by the typed-answer e2e (the trace showed send_chat_message).
 * Controls: the same panel for a thread nobody registered keeps its plain box.
 */
import { act, cleanup, render, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ReactNode } from 'react';
import type { ChatMessage, ChatSummary } from '@/app/data/chat-mappers';
import type { CanvasDraft } from '@/app/data/canvas-draft-service';

const ME = 'user-id-me';
const CONV = 'conv-mirror-1';
const ROOT = 'root-1';

const state = vi.hoisted(() => ({ draft: null as CanvasDraft | null, available: true, messages: [] as ChatMessage[] }));
const svc = vi.hoisted(() => ({
  getCanvasDraftAvailability: vi.fn(),
  getCanvasDraftByThread: vi.fn(),
  getLatestCanvasRun: vi.fn(),
  listCanvasMaterial: vi.fn(),
  getCanvasVersionCard: vi.fn(),
  countDoneCanvasDraftRuns: vi.fn(),
  getLastDoneCanvasDraftRunAt: vi.fn(),
  getCanvasDraftViewPath: vi.fn(),
}));

vi.mock('@/auth', () => ({ useAuth: () => ({ user: { id: 'user-id-1', name: 'Ada', email: 'ada@example.com' }, sessionChecked: true }) }));   // P1604: the pane now holds ChatTranscribe, which reads the signed-in person
vi.mock('@/app/data/chat-live-transcription', () => ({ getChatLiveTranscription: async () => null, hasTranscribedInChat: async () => false }));
vi.mock('@/app/data/room-transcription-state', () => ({ getChatTranscriptionProcessing: async () => [], getMyRoomStates: async () => new Map() }));
vi.mock('@/lib/supabase', () => ({ supabase: {} }));
vi.mock('sonner', () => ({ toast: vi.fn() }));
vi.mock('@/app/data/canvas-draft-service', async () => ({ ...(await vi.importActual<object>('@/app/data/canvas-draft-service')), ...svc }));
vi.mock('@/app/pages/chat/use-message-actions', () => ({ useMessageActions: () => ({ actions: {}, dialogs: null }) }));
vi.mock('@/app/pages/chat/use-conversation', () => ({
  isLocal: () => false,
  useConversationMessages: () => ({
    server: state.messages, messages: state.messages, status: 'ready', send: vi.fn(), stats: new Map(), hasMore: false, loadingEarlier: false,
    loadEarlier: vi.fn(), ensureLoaded: vi.fn(), lookup: vi.fn(), getLoaded: vi.fn(), syncVersion: 0, retrySend: vi.fn(), discard: vi.fn(), edit: vi.fn(), reload: vi.fn(),
  }),
}));
vi.mock('@/app/pages/chat/MessageRow', () => ({ MessageRow: ({ msg }: { msg: ChatMessage }) => <li data-msg={msg.id}>{msg.body ?? 'card'}</li> }));

import { ThreadPanel } from '@/app/pages/chat/ThreadPanel';
import { registerClarifyThread, resetClarifyRuns } from '@/app/pages/chat/clarify-run';
import { resetCanvasAvailability } from '@/app/pages/chat/use-canvas-availability';
import { resetCanvasThreads } from '@/app/pages/chat/canvas-thread-registry';
import { ChatContext, type ChatContextValue } from '@/app/pages/chat/chat-state';

const summary = (over: Partial<ChatSummary>): ChatSummary => ({
  conversationId: CONV, kind: 'mirror', title: 'Mira', other: null, org: null, event: null, ownerFirstName: 'Test',
  lastMessage: null, unreadCount: 0, manualUnread: false, archived: false, lastReadAt: null, isPartner: false,
  membersSince: null, canSend: true, blockedByMe: false, ...over,
});
const MIRROR = summary({});

function chatValue(chats: ChatSummary[]): ChatContextValue {
  return {
    userId: ME, status: 'ready', error: null, chats, unreadCount: 0, refresh: vi.fn(async () => chats), setArchived: vi.fn(), setManualUnread: vi.fn(),
    markRead: vi.fn(), subscribe: () => () => undefined, setViewing: vi.fn(), revision: 0,
    authors: { [ME]: { id: ME, name: 'Test Owner', slug: 'test-user', avatarUrl: null, avatarColor: null, hasPledged: false } },
    missingAuthors: new Set(), ensureAuthors: vi.fn(), outbox: [], sendMessage: vi.fn(), retrySend: vi.fn(), discardSend: vi.fn(), block: vi.fn(), unblock: vi.fn(), goToChat: vi.fn(), resync: vi.fn(),
  } as ChatContextValue;
}

async function mount(ui: ReactNode, chats: ChatSummary[], path: string) {
  const view = render(
    <MemoryRouter initialEntries={[path]}>
      <ChatContext.Provider value={chatValue(chats)}>{ui}</ChatContext.Provider>
    </MemoryRouter>,
  );
  await act(async () => {});
  return { container: view.container, composer: within(view.container).queryByTestId('composer') };
}

beforeEach(() => {
  cleanup();
  vi.clearAllMocks();
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} unobserve() {} });
  resetCanvasAvailability();
  resetCanvasThreads();
  resetClarifyRuns();
  state.messages = []; // the thread's root has not been read yet
  state.draft = null;
  state.available = true;
  svc.getCanvasDraftAvailability.mockImplementation(async () => state.available);
  svc.getCanvasDraftByThread.mockImplementation(async () => state.draft);
  svc.getLatestCanvasRun.mockResolvedValue(null);
  svc.listCanvasMaterial.mockResolvedValue([]);
  svc.countDoneCanvasDraftRuns.mockResolvedValue(0);
  svc.getLastDoneCanvasDraftRunAt.mockResolvedValue(null);
  svc.getCanvasDraftViewPath.mockResolvedValue(null);
});


const panel = () => mount(<ThreadPanel summary={MIRROR} rootId={ROOT} highlightId={null} />, [MIRROR], `/chats/c/${CONV}/t/${ROOT}`);

describe('a started Clarify thread whose root is not read yet', () => {
  it('CONTROL: a thread nobody registered as Clarify keeps its plain reply box', async () => {
    state.available = false;
    const { container } = await panel();
    expect(container.querySelector('[data-testid="composer"]')).not.toBeNull();
  });

  it('offers no plain reply box (nothing typed there can go out as a chat message)', async () => {
    state.available = false;
    registerClarifyThread(ROOT);
    const { container } = await panel();
    expect(container.querySelector('[data-testid="composer"]')).toBeNull();
    expect(container.querySelector('textarea, [contenteditable="true"], input[type="text"]')).toBeNull();
  });
});
