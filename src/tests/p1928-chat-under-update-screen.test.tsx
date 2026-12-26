/**
 * @file p1928-chat-under-update-screen.test.tsx
 * @description P1928 with P1930: a chat under the Android app's "Update the app" screen is not being read. Nothing in it is
 * marked read and the app is not told it is in view, so its notification stays. Once the screen is away it is read again.
 */
import { act, cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ChatSummary } from '@/app/data/chat-service';
import { StoreAppUpdateGate } from '@/app/components/pwa/store-app-update-gate';
import { useReportCallShown } from '@/app/contexts/call-presence';
import { ChatContext, type ChatContextValue } from '@/app/pages/chat/chat-state';
import { useConversationRead } from '@/app/pages/chat/use-conversation-read';
import { useThreadMentionsRead } from '@/app/pages/chat/use-thread-mentions-read';
import type { useConversationMessages } from '@/app/pages/chat/use-conversation';
import { __resetStoreAppForTests } from '@/lib/store-app';

const A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
type Conv = ReturnType<typeof useConversationMessages>;
type W = { Capacitor?: unknown };
const setChatInView = vi.fn(async (_o: { conversationId: string | null }) => undefined);
const markRead = vi.fn(async () => undefined);
const markThreadMentions = vi.fn(async () => undefined);
const chat = { markRead, setViewing: vi.fn(), markThreadMentions, goToChat: vi.fn() } as unknown as ChatContextValue;
const ready = { status: 'ready', server: [{ id: 'm1' }] } as unknown as Conv;
const loading = { status: 'loading', server: [] } as unknown as Conv;
const summary = {
  conversationId: A, kind: 'dm', other: { name: 'Alex' }, unreadCount: 2, manualUnread: false,
  unseenMentions: [{ messageId: 'm1', threadRootId: 'r1' }],
} as unknown as ChatSummary;

function Chat({ conv }: { conv: Conv }) { useConversationRead(summary, conv, true); return null; }
function Thread({ conv }: { conv: Conv }) { useThreadMentionsRead(summary, 'r1', conv); return null; }
/** A call shown is what puts the update screen away in the running app. */
function Call({ on }: { on: boolean }) { useReportCallShown(on); return null; }
const page = (version: Conv, call: boolean) => (
  <MemoryRouter initialEntries={['/chats']}>
    <ChatContext.Provider value={chat}><Chat conv={version} /><Thread conv={version} /></ChatContext.Provider>
    <Call on={call} /><StoreAppUpdateGate />
  </MemoryRouter>
);
const app = (version: string) => {
  (window as unknown as W).Capacitor = {
    isNativePlatform: () => true,
    Plugins: { StoreShell: { setChatInView, getInfo: async () => ({ version }), setReceiveCalls: async () => ({}) } },
  };
  __resetStoreAppForTests();
};
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });

beforeEach(() => { sessionStorage.clear(); vi.clearAllMocks(); });
afterEach(() => { cleanup(); delete (window as unknown as W).Capacitor; __resetStoreAppForTests(); });

describe('a chat under the update screen', () => {
  it('stays unread, with its notification, until the screen is away', async () => {
    app('0.5');
    const view = render(page(loading, false));
    expect(await screen.findByRole('dialog')).toBeInTheDocument();
    view.rerender(page(ready, false));
    await settle();
    expect(markRead).not.toHaveBeenCalled();
    expect(markThreadMentions).not.toHaveBeenCalled();
    expect(setChatInView.mock.calls.map((c) => c[0].conversationId)).not.toContain(A);

    view.rerender(page(ready, true));
    await settle();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(markRead).toHaveBeenCalled();
    expect(markThreadMentions).toHaveBeenCalled();
    expect(setChatInView.mock.calls.map((c) => c[0].conversationId)).toContain(A);
  });

  it('is read as before in an app that is new enough', async () => {
    app('99.0');
    render(page(ready, false));
    await settle();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(markRead).toHaveBeenCalled();
  });
});
