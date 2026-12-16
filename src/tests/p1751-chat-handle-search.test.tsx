/**
 * @file p1751-chat-handle-search.test.tsx
 * @description P1751 unit tests: main chat Search exact-handle lookup (including 1-char handles,
 * dedupe, error alert, hidden-tab guard, single-flight + search clear + composer focus),
 * NewMessageDialog handle start + error/retry, ProfileContactRow handle eligibility + rate-limit toast,
 * and contact-code-service handle helpers.
 */
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ChatSummary } from '@/app/data/chat-mappers';
import type { HandleMatch } from '@/app/data/contact-code-service';

const ME = vi.hoisted(() => ({ id: 'me', name: 'Mia Maker', slug: 'mia', isVerified: true, avatarColor: '#10b981', avatarUrl: undefined as string | undefined }));

const chatSvc = vi.hoisted(() => ({
  getMyChats: vi.fn(),
  listMessages: vi.fn(),
  listThread: vi.fn(),
  getMessage: vi.fn(),
  sendMessage: vi.fn(),
  editMessage: vi.fn(),
  deleteMessage: vi.fn(),
  forwardMessage: vi.fn(),
  markRead: vi.fn(),
  setChatState: vi.fn(),
  renameMirror: vi.fn(),
  blockUser: vi.fn(),
  unblockUser: vi.fn(),
  getMyBlocks: vi.fn(),
  searchPeople: vi.fn(),
  searchMessages: vi.fn(),
  startDm: vi.fn(),
  getUnseenMentions: vi.fn(async () => new Map()), subscribeToChat: vi.fn(),
  getThreadStats: vi.fn(),
}));

const codeSvc = vi.hoisted(() => ({
  findProfileByHandle: vi.fn(),
  startDmByHandle: vi.fn(),
  canMessageByHandle: vi.fn(),
  canMessageProfile: vi.fn(),
  getMyContactCode: vi.fn(async () => 'a'.repeat(32)),
  resetMyContactCode: vi.fn(async () => 'b'.repeat(32)),
}));

const toastFn = vi.hoisted(() => ({ error: vi.fn(), success: vi.fn() }));
const focusFn = vi.hoisted(() => ({ requestComposerFocus: vi.fn(), focusOpenComposer: vi.fn() }));
const authState = vi.hoisted(() => ({ session: { user: { id: 'me' } } as { user: { id: string } } | null }));

vi.mock('sonner', () => ({ toast: toastFn }));
vi.mock('@/auth', () => ({
  useAuth: () => ({ user: ME, session: authState.session, sessionChecked: true, isAuthenticated: !!authState.session, isLoading: false, refreshProfile: vi.fn() }),
}));
vi.mock('@/app/data/chat-service', async () => {
  const actual = await vi.importActual<typeof import('@/app/data/chat-service')>('@/app/data/chat-service');
  return { ...actual, ...chatSvc };
});
vi.mock('@/app/data/contact-code-service', async () => {
  const actual = await vi.importActual<typeof import('@/app/data/contact-code-service')>('@/app/data/contact-code-service');
  return { ...actual, ...codeSvc };
});
vi.mock('@/app/data/clarify-service', () => ({
  getClarifyAvailability: vi.fn(async () => false),
  getClarifyDraftCounts: vi.fn(async () => ({})),
}));
vi.mock('@/app/data/chat-points-service', () => ({ listChatPoints: vi.fn(async () => []) }));
vi.mock('@/app/pages/chat/chat-hooks', async () => {
  const actual = await vi.importActual<typeof import('@/app/pages/chat/chat-hooks')>('@/app/pages/chat/chat-hooks');
  return { ...actual, requestComposerFocus: focusFn.requestComposerFocus, focusOpenComposer: focusFn.focusOpenComposer };
});
vi.mock('@/app/pages/chat/use-clarify-chat', () => ({ useClarifyChat: () => vi.fn() }));
vi.mock('@/app/pages/chat/call/ChatListCallMark', () => ({ ChatListCallMark: () => null }));

import { ChatProvider } from '@/app/pages/chat/chat-provider';
import { ChatList } from '@/app/pages/chat/ChatList';
import { ProfileContactRow } from '@/app/components/profile/profile-contact-row';
import { ChatContext, type ChatContextValue } from '@/app/pages/chat/chat-state';

const dmChat = (id: string, otherId: string, name: string, slug: string): ChatSummary => ({
  conversationId: id,
  kind: 'dm',
  title: null,
  ownerFirstName: null,
  isPartner: false,
  archived: false,
  manualUnread: false,
  lastReadAt: null,
  unreadCount: 0,
  membersSince: null,
  canSend: true,
  blockedByMe: false,
  lastMessage: null,
  other: { id: otherId, name, slug, avatarUrl: null, avatarColor: '#2563eb' },
  org: null,
  event: null,
});

const karl: HandleMatch = {
  id: 'u-karl',
  name: 'Karl Deutsch',
  slug: 'karl-deutsch',
  avatarUrl: null,
  avatarColor: '#2563eb',
  canMessage: false,
};

function Loc() {
  const l = useLocation();
  return <div data-testid="loc">{l.pathname}</div>;
}

function renderList(initialChats: ChatSummary[] = []) {
  chatSvc.getMyChats.mockResolvedValue(initialChats);
  return render(
    <MemoryRouter initialEntries={['/chats']}>
      <ChatProvider>
        <Routes>
          <Route path="/chats" element={<ChatList activeId={null} />} />
          <Route path="/chats/c/:id" element={<ChatList activeId={null} />} />
        </Routes>
        <Loc />
      </ChatProvider>
    </MemoryRouter>,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  authState.session = { user: { id: 'me' } };
  chatSvc.searchPeople.mockResolvedValue([]);
  chatSvc.searchMessages.mockResolvedValue([]);
  chatSvc.subscribeToChat.mockReturnValue(() => undefined);
  codeSvc.findProfileByHandle.mockResolvedValue(null);
  Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' });
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('P1751: main chat Search exact-handle lookup & DM start', () => {
  it('finds a stranger by exact @handle, never shows empty state, starts DM via startDmByHandle, clears search and focuses composer', async () => {
    codeSvc.findProfileByHandle.mockResolvedValue(karl);
    codeSvc.startDmByHandle.mockResolvedValue('dm-karl');
    renderList([]);
    const input = await screen.findByPlaceholderText('Search, @handle');
    chatSvc.getMyChats.mockResolvedValue([dmChat('dm-karl', 'u-karl', 'Karl Deutsch', 'karl-deutsch')]);

    fireEvent.change(input, { target: { value: '@karl-deutsch' } });
    const row = await screen.findByTestId('chat-search-handle-result');
    expect(row).toHaveTextContent('Karl Deutsch');
    expect(row).toHaveTextContent('@karl-deutsch');
    expect(screen.queryByTestId('search-empty')).not.toBeInTheDocument();

    fireEvent.click(within(row).getByRole('button', { name: 'Message Karl Deutsch' }));
    await waitFor(() => expect(codeSvc.startDmByHandle).toHaveBeenCalledWith('karl-deutsch', 'u-karl'));
    await waitFor(() => expect(screen.getByTestId('loc')).toHaveTextContent('/chats/c/dm-karl'));
    expect(input).toHaveValue('');
    expect(focusFn.requestComposerFocus).toHaveBeenCalledWith('dm-karl');
  });

  it('supports bare 1-character handles in main chat Search without firing people/message search', async () => {
    const oneChar: HandleMatch = { id: 'u-d', name: 'Dee One', slug: 'd', avatarUrl: null, avatarColor: null, canMessage: false };
    codeSvc.findProfileByHandle.mockResolvedValue(oneChar);
    renderList([]);
    const input = await screen.findByPlaceholderText('Search, @handle');

    fireEvent.change(input, { target: { value: 'd' } });
    const row = await screen.findByTestId('chat-search-handle-result');
    expect(row).toHaveTextContent('Dee One');
    expect(row).toHaveTextContent('@d');
    expect(chatSvc.searchPeople).not.toHaveBeenCalled();
    expect(chatSvc.searchMessages).not.toHaveBeenCalled();
  });

  it('makes zero handle RPCs for multi-word message searches', async () => {
    renderList([]);
    const input = await screen.findByPlaceholderText('Search, @handle');
    fireEvent.change(input, { target: { value: 'meeting tomorrow' } });
    await waitFor(() => expect(chatSvc.searchMessages).toHaveBeenCalledWith('meeting tomorrow'));
    expect(codeSvc.findProfileByHandle).not.toHaveBeenCalled();
  });

  it('deduplicates exact-handle match when the person is already in People results, keeping @handle in subtitle', async () => {
    chatSvc.searchPeople.mockResolvedValue([
      { id: 'u-karl', name: 'Karl Deutsch', slug: 'karl-deutsch', avatarUrl: null, avatarColor: null, shared: 'Clarity Pledge', dmConversationId: null },
    ]);
    codeSvc.findProfileByHandle.mockResolvedValue(karl);
    renderList([]);
    const input = await screen.findByPlaceholderText('Search, @handle');
    fireEvent.change(input, { target: { value: 'karl-deutsch' } });

    const peopleList = await screen.findByRole('list', { name: 'People results' });
    expect(peopleList).toHaveTextContent('Clarity Pledge · @karl-deutsch');
    expect(screen.queryByTestId('chat-search-handle-result')).not.toBeInTheDocument();
  });

  it('shows search error alert with Retry and never false empty state when findProfileByHandle rejects', async () => {
    codeSvc.findProfileByHandle.mockRejectedValueOnce(new Error('network down'));
    renderList([]);
    const input = await screen.findByPlaceholderText('Search, @handle');
    fireEvent.change(input, { target: { value: '@karl-deutsch' } });

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('Search could not finish');
    expect(screen.queryByTestId('search-empty')).not.toBeInTheDocument();

    codeSvc.findProfileByHandle.mockResolvedValueOnce(karl);
    fireEvent.click(within(alert).getByRole('button', { name: 'Retry' }));
    expect(await screen.findByTestId('chat-search-handle-result')).toHaveTextContent('Karl Deutsch');
  });

  it('does not dispatch debounced search while tab is hidden, runs once visible again, and does not re-fetch on subsequent refocus', async () => {
    vi.useFakeTimers();
    codeSvc.findProfileByHandle.mockResolvedValue(karl);
    renderList([]);
    await act(async () => {
      await Promise.resolve();
    });
    const input = screen.getByPlaceholderText('Search, @handle');

    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' });
    fireEvent.change(input, { target: { value: '@karl-deutsch' } });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1000);
    });
    expect(codeSvc.findProfileByHandle).not.toHaveBeenCalled();

    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' });
    await act(async () => {
      document.dispatchEvent(new Event('visibilitychange'));
      await vi.advanceTimersByTimeAsync(300);
    });
    expect(codeSvc.findProfileByHandle).toHaveBeenCalledTimes(1);

    // Subsequent hide -> visible refocus must NOT re-dispatch a completed search.
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' });
    document.dispatchEvent(new Event('visibilitychange'));
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' });
    await act(async () => {
      document.dispatchEvent(new Event('visibilitychange'));
      await vi.advanceTimersByTimeAsync(500);
    });
    expect(codeSvc.findProfileByHandle).toHaveBeenCalledTimes(1);
  });
});

describe('P1751: New message dialog exact handle & error state', () => {
  it('shows @handle (never Ask them for their code) and starts DM via startDmByHandle', async () => {
    codeSvc.findProfileByHandle.mockResolvedValue(karl);
    codeSvc.startDmByHandle.mockResolvedValue('dm-karl');
    renderList([]);
    fireEvent.click(await screen.findByRole('button', { name: 'New message' }));
    const dialog = await screen.findByRole('dialog', { name: 'New message' });
    chatSvc.getMyChats.mockResolvedValue([dmChat('dm-karl', 'u-karl', 'Karl Deutsch', 'karl-deutsch')]);

    fireEvent.change(within(dialog).getByRole('searchbox', { name: 'Search people' }), { target: { value: '@karl-deutsch' } });
    const hit = await within(dialog).findByTestId('new-message-handle-result');
    expect(hit).toHaveTextContent('@karl-deutsch');
    expect(hit).not.toHaveTextContent('Ask them for their code');

    fireEvent.click(hit);
    await waitFor(() => expect(codeSvc.startDmByHandle).toHaveBeenCalledWith('karl-deutsch', 'u-karl'));
    await waitFor(() => expect(screen.getByTestId('loc')).toHaveTextContent('/chats/c/dm-karl'));
  });

  it('shows InlineError with Retry (never false No one matches) when handle lookup fails', async () => {
    codeSvc.findProfileByHandle.mockRejectedValueOnce(new Error('timeout'));
    renderList([]);
    fireEvent.click(await screen.findByRole('button', { name: 'New message' }));
    const dialog = await screen.findByRole('dialog', { name: 'New message' });

    fireEvent.change(within(dialog).getByRole('searchbox', { name: 'Search people' }), { target: { value: '@karl-deutsch' } });
    const retryBtn = await within(dialog).findByRole('button', { name: 'Retry' });
    expect(within(dialog).queryByTestId('new-message-empty')).not.toBeInTheDocument();

    codeSvc.findProfileByHandle.mockResolvedValue(karl);
    fireEvent.click(retryBtn);
    expect(await within(dialog).findByTestId('new-message-handle-result')).toHaveTextContent('Karl Deutsch');
  });

  it('calls startDm even for a cached dmConversationId so a fresh block fails closed', async () => {
    const existing = { id: 'u-ada', name: 'Ada Lovelace', slug: 'ada', avatarUrl: null, avatarColor: null, shared: 'Clarity Partner', dmConversationId: 'dm-existing' };
    chatSvc.searchPeople.mockResolvedValue([existing]);
    chatSvc.startDm.mockRejectedValueOnce(new Error('chat start_dm failed: chat: cannot start a conversation with this person'));
    renderList([dmChat('dm-existing', 'u-ada', 'Ada Lovelace', 'ada')]);
    fireEvent.click(await screen.findByRole('button', { name: 'New message' }));
    const dialog = await screen.findByRole('dialog', { name: 'New message' });

    fireEvent.click(await within(dialog).findByRole('button', { name: /Ada Lovelace/ }));
    await waitFor(() => expect(chatSvc.startDm).toHaveBeenCalledWith('u-ada'));
    await waitFor(() => expect(toastFn.error).toHaveBeenCalled());
    expect(screen.getByTestId('loc')).toHaveTextContent('/chats');
  });

  it('does not dispatch New message search while tab is hidden and runs once visible again', async () => {
    vi.useFakeTimers();
    renderList([]);
    await act(async () => {
      await Promise.resolve();
    });
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' });
    fireEvent.click(screen.getByRole('button', { name: 'New message' }));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1000);
    });
    expect(chatSvc.searchPeople).not.toHaveBeenCalled();

    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' });
    await act(async () => {
      document.dispatchEvent(new Event('visibilitychange'));
      await vi.advanceTimersByTimeAsync(300);
    });
    expect(chatSvc.searchPeople).toHaveBeenCalledTimes(1);

    // Subsequent hide -> visible refocus must NOT re-dispatch a completed picker search.
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' });
    document.dispatchEvent(new Event('visibilitychange'));
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' });
    await act(async () => {
      document.dispatchEvent(new Event('visibilitychange'));
      await vi.advanceTimersByTimeAsync(500);
    });
    expect(chatSvc.searchPeople).toHaveBeenCalledTimes(1);
  });
});

describe('P1803: ProfileContactRow puts a new chat in the list before opening it', () => {
  it('re-reads the chat list after starting the DM, then opens the chat', async () => {
    codeSvc.canMessageByHandle.mockResolvedValue(true);
    codeSvc.startDmByHandle.mockResolvedValue('dm-new');
    const order: string[] = [];
    const refresh = vi.fn(async () => {
      order.push('refresh');
      return [{ conversationId: 'dm-new' }];
    });
    const Track = () => {
      const loc = useLocation();
      if (loc.pathname.startsWith('/chats/')) order.push('open');
      return <Loc />;
    };
    render(
      <MemoryRouter initialEntries={['/p/karl-deutsch']}>
        <ChatContext.Provider value={{ chats: [], refresh } as unknown as ChatContextValue}>
          <Routes>
            <Route path="/p/:slug" element={<ProfileContactRow profileId="u-karl" slug="karl-deutsch" isOwner={false} />} />
            <Route path="/chats/c/:id" element={<Track />} />
          </Routes>
        </ChatContext.Provider>
      </MemoryRouter>,
    );
    fireEvent.click(await screen.findByTestId('profile-message'));
    await waitFor(() => expect(screen.getByTestId('loc')).toHaveTextContent('/chats/c/dm-new'));
    expect(order[0]).toBe('refresh');
  });

  it('stays on the profile with an error when the list cannot be read', async () => {
    codeSvc.canMessageByHandle.mockResolvedValue(true);
    codeSvc.startDmByHandle.mockResolvedValue('dm-new');
    render(
      <MemoryRouter initialEntries={['/p/karl-deutsch']}>
        <ChatContext.Provider value={{ chats: [], refresh: async () => null } as unknown as ChatContextValue}>
          <Routes>
            <Route path="/p/:slug" element={<ProfileContactRow profileId="u-karl" slug="karl-deutsch" isOwner={false} />} />
            <Route path="/chats/c/:id" element={<Loc />} />
          </Routes>
        </ChatContext.Provider>
      </MemoryRouter>,
    );
    fireEvent.click(await screen.findByTestId('profile-message'));
    await waitFor(() => expect(toastFn.error).toHaveBeenCalledWith('Could not open this chat. Try again.'));
    expect(screen.queryByTestId('loc')).not.toBeInTheDocument();
  });
});

describe('P1751: ProfileContactRow handle messaging & rate-limit error', () => {
  it('checks canMessageByHandle, starts DM via startDmByHandle, and surfaces rate-limit error text', async () => {
    codeSvc.canMessageByHandle.mockResolvedValue(true);
    codeSvc.startDmByHandle.mockRejectedValueOnce(new Error('chat start_dm_by_handle failed: chat: too many new conversations today'));

    render(
      <MemoryRouter initialEntries={['/p/karl-deutsch']}>
        <Routes>
          <Route path="/p/:slug" element={<ProfileContactRow profileId="u-karl" slug="karl-deutsch" isOwner={false} />} />
          <Route path="/chats/c/:id" element={<Loc />} />
        </Routes>
      </MemoryRouter>,
    );

    const btn = await screen.findByTestId('profile-message');
    expect(codeSvc.canMessageByHandle).toHaveBeenCalledWith('karl-deutsch', 'u-karl');

    fireEvent.click(btn);
    await waitFor(() => expect(toastFn.error).toHaveBeenCalledWith('You have started too many new conversations today. Try again tomorrow.'));

    codeSvc.startDmByHandle.mockResolvedValueOnce('dm-karl');
    fireEvent.click(btn);
    await waitFor(() => expect(screen.getByTestId('loc')).toHaveTextContent('/chats/c/dm-karl'));
    expect(focusFn.requestComposerFocus).toHaveBeenCalledWith('dm-karl');
  });

  it('falls back to canMessageProfile and startDm when slug is empty', async () => {
    codeSvc.canMessageProfile.mockResolvedValue(true);
    chatSvc.startDm.mockResolvedValue('dm-noslug');

    render(
      <MemoryRouter initialEntries={['/p/noslug']}>
        <Routes>
          <Route path="/p/:slug" element={<ProfileContactRow profileId="u-admin" slug="   " isOwner={false} />} />
          <Route path="/chats/c/:id" element={<Loc />} />
        </Routes>
      </MemoryRouter>,
    );

    const btn = await screen.findByTestId('profile-message');
    expect(codeSvc.canMessageProfile).toHaveBeenCalledWith('u-admin');
    fireEvent.click(btn);
    await waitFor(() => expect(chatSvc.startDm).toHaveBeenCalledWith('u-admin'));
    await waitFor(() => expect(screen.getByTestId('loc')).toHaveTextContent('/chats/c/dm-noslug'));
  });
});
