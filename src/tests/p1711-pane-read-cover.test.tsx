/**
 * P1711 D24: while the call screen is open, the chat page under it is covered, so it must not mark messages read; the call
 * screen's own embedded copy is the one that reads. Everything the pane renders is a stand-in except the pane's own wiring to
 * `useConversationRead` (its third argument is "this pane is being looked at"). Control: with the screen closed it reads.
 */
import { render } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ReactNode } from 'react';
import type { ChatSummary } from '@/app/data/chat-service';

// Review of this file (Gemini 3, GLM 2): the read stand-in also records which conversation it was handed.
const h = vi.hoisted(() => ({ screenOpen: false, reads: [] as boolean[], readIds: [] as (string | undefined)[] }));
const summary = { conversationId: 'c1', kind: 'dm', other: { id: 'o', name: 'Alex' }, canSend: true, blockedByMe: false, archived: false } as unknown as ChatSummary;
const chatState = vi.hoisted(() => ({ chats: [] as unknown[], status: 'ready', userId: 'u1', authors: {}, setArchived: vi.fn(), unblock: vi.fn(), refresh: vi.fn() }));

vi.mock('@/app/contexts/call-context', () => ({ useRoomCall: () => ({ screenOpen: h.screenOpen }) }));
vi.mock('@/app/pages/chat/use-conversation-read', () => ({ useConversationRead: (s: { conversationId?: string } | null, _c: unknown, visible: boolean) => { h.reads.push(visible); h.readIds.push(s?.conversationId); } }));
vi.mock('@/app/pages/chat/chat-state', () => ({ useChat: () => chatState }));
vi.mock('@/app/pages/chat/use-conversation', () => ({ useConversationMessages: () => ({ server: [], send: vi.fn() }) }));
vi.mock('@/app/pages/chat/use-message-actions', () => ({ useMessageActions: () => ({ actions: { onMarkUnread: vi.fn() }, dialogs: null }) }));
vi.mock('@/app/pages/chat/use-conversation-dialogs', () => ({ useConversationDialogs: () => ({}) }));
vi.mock('@/app/pages/chat/use-clarify-availability', () => ({ useClarifyAvailable: () => false }));
vi.mock('@/app/pages/chat/mirror-state', () => ({ useMirror: () => null, useRestoreMirrorStatuses: () => {} }));
vi.mock('@/app/pages/chat/use-mirror-asks', () => ({ useMirrorAsks: () => null }));
vi.mock('@/app/pages/chat/use-open-hit-thread', () => ({ useOpenHitThread: () => {} }));
vi.mock('@/app/pages/chat/use-voice-sender', () => ({ useVoiceSender: () => vi.fn() }));
vi.mock('@/app/pages/chat/chat-hooks', () => ({
  takeComposerFocus: () => false, useBack: () => vi.fn(), useChatNavigate: () => vi.fn(), useLeaveChat: () => vi.fn(),
}));
vi.mock('@/app/pages/chat/ClarifyCountsScope', () => ({ ClarifyCountsScope: ({ children }: { children: ReactNode }) => <>{children}</> }));
vi.mock('@/app/pages/chat/ConversationDialogs', () => ({ ConversationDialogs: () => null }));
vi.mock('@/app/pages/chat/ComposerBlocked', () => ({ ComposerBlocked: () => null }));
vi.mock('@/app/pages/chat/Composer', () => ({ Composer: () => null }));
// Review round 5 (Gemini 9): the stand-in records whether the list was told this is a direct chat whose lines call back.
const list = vi.hoisted(() => ({ direct: [] as (boolean | undefined)[] }));
vi.mock('@/app/pages/chat/MessageList', () => ({ MessageList: ({ direct }: { direct?: boolean }) => { list.direct.push(direct); return null; } }));
vi.mock('@/app/pages/chat/PendingQuote', () => ({ PendingQuote: () => null }));
vi.mock('@/app/pages/chat/CanvasPlusMenu', () => ({ CanvasPlusMenu: () => null }));
vi.mock('@/app/pages/chat/NewPointMenu', () => ({ NewPointMenu: () => null }));
const top = vi.hoisted(() => ({ paneVisible: [] as boolean[] }));
vi.mock('@/app/pages/chat/MyRounds', () => ({ ConversationTop: ({ paneVisible }: { paneVisible: boolean }) => { top.paneVisible.push(paneVisible); return null; } }));
vi.mock('react-router-dom', async (importActual) => ({ ...(await importActual<typeof import('react-router-dom')>()), useLocation: () => ({ state: null, pathname: '/chats/c/c1' }) }));

import { ConversationPane } from '@/app/pages/chat/ConversationPane';

beforeEach(() => {
  h.screenOpen = false;
  h.reads.length = 0;
  h.readIds.length = 0;
  top.paneVisible.length = 0;
  list.direct.length = 0;
  chatState.chats = [summary];
});

describe('P1711 the chat under the call screen does not mark read', () => {
  it('control: the screen is closed and the pane is visible, so it reads', () => {
    render(<ConversationPane conversationId="c1" highlightId={null} paneVisible />);
    expect(h.reads.at(-1)).toBe(true);
    expect(top.paneVisible.at(-1)).toBe(true);
    // Review of this file (Gemini 3, GLM 2): it reads this chat, not another one.
    expect(h.readIds.at(-1)).toBe('c1');
  });
  it('the screen is open: the non-embedded pane does not read, and its header sees a hidden pane', () => {
    h.screenOpen = true;
    render(<ConversationPane conversationId="c1" highlightId={null} paneVisible />);
    // Review of this file (Gemini 2): no render reads while covered, not only the last one (a read is not undone).
    expect(h.reads.length).toBeGreaterThan(0);
    expect(h.reads).not.toContain(true);
    expect(top.paneVisible.at(-1)).toBe(false);
  });
  it('the screen opens over a chat already showing: it stops reading (review of this file, Gemini 4, GLM 1)', () => {
    const { rerender } = render(<ConversationPane conversationId="c1" highlightId={null} paneVisible />);
    expect(h.reads.at(-1)).toBe(true);
    h.screenOpen = true;
    rerender(<ConversationPane conversationId="c1" highlightId={null} paneVisible />);
    expect(h.reads.at(-1)).toBe(false);
    expect(top.paneVisible.at(-1)).toBe(false); // re-review (Gemini 2): the header follows too
    // and reads again once the screen closes
    h.screenOpen = false;
    rerender(<ConversationPane conversationId="c1" highlightId={null} paneVisible />);
    expect(h.reads.at(-1)).toBe(true);
    expect(top.paneVisible.at(-1)).toBe(true);
  });
  it('the screen is open: the embedded copy inside it is the one that reads', () => {
    h.screenOpen = true;
    render(<ConversationPane conversationId="c1" highlightId={null} paneVisible embedded />);
    expect(h.reads.at(-1)).toBe(true);
    expect(h.readIds.at(-1)).toBe('c1'); // re-review (GLM 2): the embedded copy reads this chat
    expect(top.paneVisible).toEqual([]); // embedded: no header of its own
  });
  it('a pane hidden by a thread never reads, screen or not', () => {
    const { rerender } = render(<ConversationPane conversationId="c1" highlightId={null} paneVisible={false} />);
    // Review of this file (GLM 3, Gemini 5): the title promised the screen-open case too. Re-review (Gemini 1, GLM 3):
    // the same pane is re-rendered (no second mount), and the renders are counted so the check cannot pass on none.
    h.screenOpen = true;
    rerender(<ConversationPane conversationId="c1" highlightId={null} paneVisible={false} />);
    expect(h.reads.length).toBeGreaterThanOrEqual(2);
    expect(h.reads).not.toContain(true);
  });
});

describe('P1711 review round 5 (Gemini 9): call lines call back only outside the call screen', () => {
  it('the call screen\'s embedded chat: its call lines do not call back (the call is already on)', () => {
    h.screenOpen = true;
    render(<ConversationPane conversationId="c1" highlightId={null} paneVisible embedded />);
    expect(list.direct.at(-1)).toBe(false);
  });
  it('control: the direct chat itself: its call lines call back', () => {
    render(<ConversationPane conversationId="c1" highlightId={null} paneVisible />);
    expect(list.direct.at(-1)).toBe(true);
  });
  it('a group chat: its call lines do not call back (groups do not ring; re-review, Gemini 3)', () => {
    chatState.chats = [{ ...summary, kind: 'group' } as unknown as ChatSummary];
    render(<ConversationPane conversationId="c1" highlightId={null} paneVisible />);
    expect(list.direct.at(-1)).toBe(false);
  });
});
