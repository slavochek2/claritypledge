/**
 * @file p1803-reproduce.test.tsx
 * @description P1803 canary: a chat the person belongs to but that is not yet in the loaded (ready) list —
 * a DM just created from a profile, or any deep link — must show a loading state and re-read the list,
 * never "This chat isn't available" straight away. A chat still missing after that re-read stays unavailable.
 */
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ChatContext, type ChatContextValue } from '@/app/pages/chat/chat-state';
import { ConversationPane } from '@/app/pages/chat/ConversationPane';

afterEach(cleanup);

function ctx(refresh: ChatContextValue['refresh']): ChatContextValue {
  // Only the fields ConversationPane reads before it finds a summary matter here.
  return {
    userId: 'user-id-1234',
    status: 'ready',
    error: null,
    chats: [],
    unreadCount: 0,
    refresh,
  } as unknown as ChatContextValue;
}

function renderPane(value: ChatContextValue) {
  return render(
    <MemoryRouter initialEntries={['/chats/c/new-dm']}>
      <ChatContext.Provider value={value}>
        <ConversationPane conversationId="new-dm" highlightId={null} paneVisible />
      </ChatContext.Provider>
    </MemoryRouter>,
  );
}

describe('P1803: a chat missing from a ready list', () => {
  it('shows loading and re-reads the list instead of "not available"', async () => {
    let resolve: (v: null) => void = () => undefined;
    const refresh = vi.fn(() => new Promise<null>((r) => { resolve = r; }));
    renderPane(ctx(refresh));
    expect(screen.queryByTestId('chat-unavailable')).not.toBeInTheDocument();
    expect(screen.getByRole('status', { name: 'Loading messages' })).toBeInTheDocument();
    await waitFor(() => expect(refresh).toHaveBeenCalledTimes(1));
    await act(async () => resolve(null));
  });

  it('keeps loading, never "not available", when the re-read found the chat but the list has not passed it down yet', async () => {
    const refresh = vi.fn(async () => [{ conversationId: 'new-dm' }]);
    renderPane(ctx(refresh as unknown as ChatContextValue['refresh']));
    await waitFor(() => expect(refresh).toHaveBeenCalledTimes(1));
    await act(async () => undefined);
    expect(screen.queryByTestId('chat-unavailable')).not.toBeInTheDocument();
    expect(screen.getByRole('status', { name: 'Loading messages' })).toBeInTheDocument();
  });

  it('says "not available" only after the re-read still lacks the chat', async () => {
    const refresh = vi.fn(async () => []);
    renderPane(ctx(refresh));
    expect(await screen.findByTestId('chat-unavailable')).toHaveTextContent("This chat isn't available");
    expect(refresh).toHaveBeenCalledTimes(1);
  });
});

describe('P1803: the re-read itself fails', () => {
  it('shows an error with Retry, and Retry re-reads, then says "not available" if the chat is still missing', async () => {
    const refresh = vi.fn<() => Promise<null | never[]>>().mockResolvedValueOnce(null).mockResolvedValueOnce([]);
    renderPane(ctx(refresh as unknown as ChatContextValue['refresh']));
    const retry = await screen.findByRole('button', { name: /retry/i });
    expect(screen.queryByTestId('chat-unavailable')).not.toBeInTheDocument();
    fireEvent.click(retry);
    expect(await screen.findByTestId('chat-unavailable')).toBeInTheDocument();
    expect(refresh).toHaveBeenCalledTimes(2);
  });
});

describe('P1803: ensureChatListed (the entry points\' shared step before opening a chat)', () => {
  it('re-reads only when the chat is missing, and reports what the re-read found', async () => {
    const { ensureChatListed } = await import('@/app/pages/chat/ensure-chat-listed');
    const listed = [{ conversationId: 'a' }];
    const noRead = vi.fn();
    expect(await ensureChatListed({ chats: listed, refresh: noRead }, 'a')).toBe('listed');
    expect(noRead).not.toHaveBeenCalled();
    expect(await ensureChatListed({ chats: [], refresh: async () => listed }, 'a')).toBe('listed');
    expect(await ensureChatListed({ chats: [], refresh: async () => [] }, 'a')).toBe('missing');
    expect(await ensureChatListed({ chats: [], refresh: async () => null }, 'a')).toBe('failed');
    expect(await ensureChatListed(null, 'a')).toBe('listed');
    expect(await ensureChatListed({ chats: [], refresh: async () => { throw new Error('x'); } }, 'a')).toBe('failed');
  });
});
